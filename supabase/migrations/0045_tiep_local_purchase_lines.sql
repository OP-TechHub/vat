-- TIEP: local purchases (Registers › Local Purchase Register, H-series entries such as "H 4567") as import lines
-- in the database checks too.
--
-- The app has listed local purchases as TIEP import lines (Line ID "Local") since 0033, and FIFO proposes them,
-- but the posting functions looked up import lines in customs_entries only, so saving a MUD that uses one failed
-- with "Import line H 4567 item 1 is not in the Import Register". Now:
--   * tiep_import_entry: the import line from customs_entries, else from local_purchases (as a customs entry row
--     with no id), as the app does (a customs entry with the same key wins).
--   * tiep_line_free: a local purchase's quantity is its balance before postings.
--   * tiep_write_mud_rows (Save MUD, Confirm cancellation) and tiep_post_cancellation (manual postings) use them;
--     a local purchase with no TIEP Import Register row requires cancellation (as its Line ID "Local" shows).
-- Run once in the Supabase SQL Editor (after 0033).
set search_path = vat_claims, public;

create or replace function tiep_import_entry(p_company uuid, p_cusdec text, p_invoice text, p_item int) returns customs_entries
language plpgsql stable security definer set search_path = vat_claims, public as $$
declare ce customs_entries; lp local_purchases;
begin
  select * into ce from customs_entries
  where company_id = p_company and direction = 'import' and cusdec_no = p_cusdec
    and invoice_no = coalesce(p_invoice, '') and item_no = coalesce(p_item, 1);
  if found then return ce; end if;
  select * into lp from local_purchases
  where company_id = p_company and entry_no = p_cusdec and invoice_no = coalesce(p_invoice, '') and item_no = coalesce(p_item, 1);
  if not found then return null; end if;
  ce.company_id := lp.company_id;
  ce.direction := 'import';
  ce.cusdec_no := lp.entry_no;
  ce.cusdec_date := lp.entry_date;
  ce.invoice_no := lp.invoice_no;
  ce.item_no := lp.item_no;
  ce.hs_code := lp.hs_code;
  ce.description := lp.description;
  ce.uom := lp.uom;
  ce.quantity := lp.quantity;
  return ce;
end $$;
revoke execute on function tiep_import_entry(uuid, text, text, int) from public, anon, authenticated;

create or replace function tiep_line_free(p_company uuid, p_cusdec text, p_invoice text, p_item int) returns numeric
language sql stable security definer set search_path = vat_claims, public as $$
  select coalesce((select sum(quantity) from customs_entries
                   where company_id = p_company and direction = 'import'
                     and cusdec_no = p_cusdec and invoice_no = p_invoice and item_no = p_item),
                  (select sum(quantity) from local_purchases
                   where company_id = p_company and entry_no = p_cusdec and invoice_no = p_invoice and item_no = p_item),
                  0)
       - coalesce((select sum(qty) from tiep_cancellations
                   where company_id = p_company and cusdec_no = p_cusdec and invoice_no = p_invoice and item_no = p_item), 0)
$$;

-- As in 0026, with the import line from tiep_import_entry.
create or replace function tiep_write_mud_rows(p_company uuid, p_mud uuid, p_status text, p_head jsonb, p_allocs jsonb) returns int
language plpgsql security definer set search_path = vat_claims, public as $$
declare a record; ce customs_entries; x tiep_import_ext; v_free numeric; v_n int := 0;
begin
  perform pg_advisory_xact_lock(hashtext('tiep_post:' || p_company::text));
  delete from tiep_cancellations where company_id = p_company and mud_id = p_mud;
  for a in select * from jsonb_to_recordset(coalesce(p_allocs, '[]'::jsonb)) as r(cusdec_no text, invoice_no text, item_no int,
             qty numeric, liab numeric, label text, hs text, ratio numeric, ratio_text text) loop
    if coalesce(a.qty, 0) <= 0 then continue; end if;
    ce := tiep_import_entry(p_company, a.cusdec_no, a.invoice_no, a.item_no);
    if ce.cusdec_no is null then
      raise exception 'Import line % item % is not in the Import Register', a.cusdec_no, a.item_no using errcode = 'P0002';
    end if;
    select * into x from tiep_import_ext
    where company_id = p_company and cusdec_no = ce.cusdec_no and invoice_no = ce.invoice_no and item_no = ce.item_no;
    if ce.id is null and x.grp is null then   -- a local purchase: its group from the Local Purchase Register
      select lp.grp into x.grp from local_purchases lp
      where lp.company_id = p_company and lp.entry_no = ce.cusdec_no and lp.invoice_no = ce.invoice_no and lp.item_no = ce.item_no;
    end if;
    v_free := tiep_line_free(p_company, ce.cusdec_no, ce.invoice_no, ce.item_no);
    if a.qty > v_free + 0.00005 then
      raise exception 'More than the balance on import line % item % (free %, asked %).', ce.cusdec_no, ce.item_no,
        round(v_free, 4), a.qty using errcode = '22023';
    end if;
    v_n := v_n + 1;
    insert into tiep_cancellations (company_id, ref, seq, type, status, posting_date, exp_inv, exp_cusdec, product, exp_qty,
                                    ratio, ratio_text, remarks, mode, cusdec_no, invoice_no, item_no, grp, uom, qty, item,
                                    cancel_cusdec, cancel_date, hs, duty, source, sales_invoice_id, mud_id, posted_by, created_by)
    values (p_company, p_head->>'ref', v_n, case when p_head->>'type' = 'Local' then 'local' else 'export' end, p_status,
            nullif(p_head->>'posting_date', '')::date, nullif(p_head->>'exp_inv', ''), nullif(p_head->>'exp_cusdec', ''),
            nullif(p_head->>'product', ''), nullif(p_head->>'exp_qty', '')::numeric, a.ratio, a.ratio_text,
            nullif(p_head->>'remarks', ''), 'mud', ce.cusdec_no, ce.invoice_no, ce.item_no, x.grp, ce.uom, round(a.qty, 4),
            coalesce(a.label, ce.description), nullif(p_head->>'cancel_cusdec', ''), nullif(p_head->>'cancel_date', '')::date,
            coalesce(a.hs, ce.hs_code), round(coalesce(a.liab, 0), 2), 'mud', nullif(p_head->>'sales_invoice_id', '')::uuid,
            p_mud, auth.uid(), auth.uid());
  end loop;
  return v_n;
end $$;

-- As in 0025, with the import line from tiep_import_entry.
create or replace function tiep_post_cancellation(p_company uuid, p_head jsonb, p_allocs jsonb) returns text
language plpgsql security definer set search_path = vat_claims, public as $$
declare
  v_type text := p_head->>'type';
  v_status text := coalesce(nullif(p_head->>'status', ''), 'Completed');
  v_batch tiep_batches;
  v_ref text;
  v_seq int;
  a record;
  ce customs_entries;
  x tiep_import_ext;
  v_free numeric;
  v_n int := 0;
begin
  if not tiep_can(p_company, 'tiep_status', 'edit') then
    raise exception 'You do not have edit permission on TIEP Status.' using errcode = '42501';
  end if;
  if v_type not in ('export', 'local') or v_status not in ('Completed', 'Planned') then
    raise exception 'Unknown cancellation type or status' using errcode = '22023';
  end if;
  if jsonb_array_length(coalesce(p_allocs, '[]'::jsonb)) = 0 then
    raise exception 'Nothing to post' using errcode = '22023';
  end if;
  -- One posting at a time per company, so balances and references are checked against settled data.
  perform pg_advisory_xact_lock(hashtext('tiep_post:' || p_company::text));

  if nullif(p_head->>'batch_id', '') is not null then
    select * into v_batch from tiep_batches where id = (p_head->>'batch_id')::uuid and company_id = p_company;
    if not found then
      raise exception 'Local-sales batch not found' using errcode = 'P0002';
    end if;
    v_ref := v_batch.ref;
  else
    select (case when v_type = 'local' then 'LS' else 'CN' end) || '-' ||
           lpad((coalesce(max(substring(ref from '^(?:CN|LS)-(\d+)$')::int), 0) + 1)::text, 4, '0')
      into v_ref
    from tiep_cancellations
    where company_id = p_company and ref ~ ('^' || case when v_type = 'local' then 'LS' else 'CN' end || '-\d+$');
  end if;
  select coalesce(max(seq), 0) into v_seq from tiep_cancellations where company_id = p_company and ref = v_ref;
  perform change_label('Posted ' || v_ref || ' (' || v_type || ' cancellation)', 'add');

  for a in select * from jsonb_to_recordset(p_allocs) as r(cusdec_no text, invoice_no text, item_no int, qty numeric) loop
    if coalesce(a.qty, 0) <= 0 then
      raise exception 'Quantities must be above zero' using errcode = '22023';
    end if;
    ce := tiep_import_entry(p_company, a.cusdec_no, a.invoice_no, a.item_no);
    if ce.cusdec_no is null then
      raise exception 'Import line % / % item % is not in the Import Register', a.cusdec_no, a.invoice_no, a.item_no
        using errcode = 'P0002';
    end if;
    select * into x from tiep_import_ext
    where company_id = p_company and cusdec_no = ce.cusdec_no and invoice_no = ce.invoice_no and item_no = ce.item_no;
    if ce.id is null and x.grp is null then   -- a local purchase: its group from the Local Purchase Register
      select lp.grp into x.grp from local_purchases lp
      where lp.company_id = p_company and lp.entry_no = ce.cusdec_no and lp.invoice_no = ce.invoice_no and lp.item_no = ce.item_no;
    end if;
    if coalesce(x.req, case when upper(trim(ce.cusdec_no)) like 'S%' or ce.id is null then 'Yes' else 'No' end) <> 'Yes' then
      raise exception 'Import line % item % does not require cancellation', ce.cusdec_no, ce.item_no using errcode = '22023';
    end if;
    if coalesce(x.pending, false) then
      raise exception 'Import line % item % is waiting for its import details', ce.cusdec_no, ce.item_no using errcode = '22023';
    end if;
    v_free := tiep_line_free(p_company, ce.cusdec_no, ce.invoice_no, ce.item_no);
    if a.qty > v_free + 0.00005 then
      raise exception 'Only % is free on import line % item % (asked %). Refresh and preview again.',
        round(v_free, 4), ce.cusdec_no, ce.item_no, a.qty using errcode = '22023';
    end if;
    v_n := v_n + 1;
    insert into tiep_cancellations (company_id, ref, seq, type, status, posting_date, exp_inv, exp_cusdec, product, exp_qty,
                                    ratio, remarks, mode, cusdec_no, invoice_no, item_no, grp, uom, qty, item, batch_id,
                                    cancel_cusdec, cancel_date, hs, source, posted_by, created_by)
    values (p_company, v_ref, v_seq + v_n, v_type, v_status, nullif(p_head->>'posting_date', '')::date,
            nullif(trim(p_head->>'exp_inv'), ''), nullif(trim(p_head->>'exp_cusdec'), ''), nullif(trim(p_head->>'product'), ''),
            nullif(p_head->>'exp_qty', '')::numeric, nullif(p_head->>'ratio', '')::numeric, nullif(trim(p_head->>'remarks'), ''),
            nullif(p_head->>'mode', ''), ce.cusdec_no, ce.invoice_no, ce.item_no, x.grp, ce.uom, round(a.qty, 4), ce.description,
            v_batch.id,
            coalesce(v_batch.cancel_cusdec, nullif(trim(p_head->>'cancel_cusdec'), '')),
            coalesce(v_batch.cancel_date, nullif(p_head->>'cancel_date', '')::date),
            ce.hs_code, 'manual', auth.uid(), auth.uid());
  end loop;
  return v_ref;
end $$;

notify pgrst, 'reload schema';
