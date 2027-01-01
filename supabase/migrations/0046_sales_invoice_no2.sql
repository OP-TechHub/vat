-- 0046: invoice number 2 on sales invoices (Registers › Export / Local Sales Register).
-- Accsoft's working carries two invoice numbers: "Invoice No" (Accsoft's own, 1688/EXP/OP) and "Invoice No."
-- (the invoice number, IE77). The register keeps the invoice number and now also the other one as invoice
-- number 2, in its own column. The upload fills it; re-upload the file to fill it for invoices already held.
-- Run in the Supabase SQL Editor.

set search_path = vat_claims, public;

alter table sales_invoices add column if not exists invoice_no2 text;

-- Upload sales invoices: as in 0024, plus invoice_no2 (kept when the file leaves it blank).
create or replace function upload_sales_invoices(p_company uuid, p_type text, p_file_name text, p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = vat_claims, public as $$
declare
  r jsonb;
  v_id uuid;
  v_ids uuid[] := '{}';
  v_added int := 0;
  v_lines int := 0;
  v_existed boolean;
  v_max int;
  v_sync int := 0;
begin
  if sales_tab(p_type) is null then
    raise exception 'type must be Export or Local' using errcode = '22023';
  end if;
  perform require_upload(p_company, sales_tab(p_type), exists (
    select 1 from sales_invoices i
    join jsonb_array_elements(p_rows) as x(j) on i.invoice_no = trim(x.j->>'invoice_no')
    where i.company_id = p_company and i.type = p_type));
  perform change_label('Uploaded ' || jsonb_array_length(p_rows) || ' ' || lower(p_type) || ' sales invoice(s)', 'upload');

  for r in select * from jsonb_array_elements(p_rows) loop
    if coalesce(trim(r->>'invoice_no'), '') = '' then
      continue;
    end if;
    v_existed := exists (select 1 from sales_invoices
                         where company_id = p_company and type = p_type and invoice_no = trim(r->>'invoice_no'));
    insert into sales_invoices as i (company_id, type, invoice_no, invoice_date, customer, currency, ex_rate, order_no,
                                     invoice_no2, export_cusdec, source, file_name, created_by)
    values (p_company, p_type, trim(r->>'invoice_no'), nullif(r->>'invoice_date', '')::date, nullif(trim(r->>'customer'), ''),
            nullif(upper(trim(r->>'currency')), ''), nullif(r->>'ex_rate', '')::numeric, nullif(trim(r->>'order_no'), ''),
            nullif(trim(r->>'invoice_no2'), ''), nullif(trim(r->>'export_cusdec'), ''), nullif(trim(r->>'source'), ''), p_file_name, auth.uid())
    on conflict (company_id, type, invoice_no) do update set
      invoice_date = coalesce(excluded.invoice_date, i.invoice_date),
      customer = coalesce(excluded.customer, i.customer),
      currency = coalesce(excluded.currency, i.currency),
      ex_rate = coalesce(excluded.ex_rate, i.ex_rate),
      order_no = coalesce(excluded.order_no, i.order_no),
      invoice_no2 = coalesce(excluded.invoice_no2, i.invoice_no2),
      export_cusdec = coalesce(excluded.export_cusdec, i.export_cusdec),
      source = coalesce(excluded.source, i.source),
      file_name = excluded.file_name,
      updated_at = now(), updated_by = auth.uid()
    returning id into v_id;
    if not v_existed then
      v_added := v_added + 1;
    end if;
    v_ids := v_ids || v_id;

    -- Lines by line number: unchanged lines stay as they are (and out of the log), extra old lines go.
    insert into sales_invoice_lines as l (invoice_id, company_id, type, line_no, line_date, item_code, description, qty, uom,
                                          qty_in, uom_in, boxes, gross, unit_price, amount_fc, amount_lkr, is_charge, created_by)
    select v_id, p_company, p_type, x.line_no, x.line_date, nullif(trim(x.item_code), ''), nullif(trim(x.description), ''),
           x.qty, nullif(trim(x.uom), ''), x.qty_in, nullif(trim(x.uom_in), ''), x.boxes, x.gross, x.unit_price,
           coalesce(x.amount_fc, 0), coalesce(x.amount_lkr, 0), coalesce(x.is_charge, false), auth.uid()
    from jsonb_to_recordset(coalesce(r->'lines', '[]'::jsonb)) as x(
      line_no int, line_date date, item_code text, description text, qty numeric, uom text, qty_in numeric, uom_in text,
      boxes numeric, gross numeric, unit_price numeric, amount_fc numeric, amount_lkr numeric, is_charge boolean)
    on conflict (invoice_id, line_no) do update set
      line_date = excluded.line_date, item_code = excluded.item_code, description = excluded.description,
      qty = excluded.qty, uom = excluded.uom, qty_in = excluded.qty_in, uom_in = excluded.uom_in,
      boxes = excluded.boxes, gross = excluded.gross, unit_price = excluded.unit_price,
      amount_fc = excluded.amount_fc, amount_lkr = excluded.amount_lkr,
      -- A charge flag set by hand is kept when the file says nothing new about the line.
      is_charge = excluded.is_charge or l.is_charge,
      updated_at = now(), updated_by = auth.uid();
    v_max := jsonb_array_length(coalesce(r->'lines', '[]'::jsonb));
    v_lines := v_lines + v_max;
    delete from sales_invoice_lines where invoice_id = v_id and line_no > v_max;
  end loop;

  perform sales_invoice_totals(v_ids);
  if p_type = 'Export' then
    v_sync := sync_export_sales(p_company, v_ids);
  end if;
  return jsonb_build_object('invoices', cardinality(v_ids), 'added', v_added, 'updated', cardinality(v_ids) - v_added,
                            'lines', v_lines, 'reconciliation', v_sync);
end $$;

revoke execute on function upload_sales_invoices(uuid, text, text, jsonb) from public, anon;
grant execute on function upload_sales_invoices(uuid, text, text, jsonb) to authenticated;
