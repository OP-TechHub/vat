-- Registers › Local Purchase Register: filling in the invoice no. of a held line from its H-series CusDec PDF.
--
-- A TIEP import line is keyed by entry no | invoice no | item no. Lines uploaded from the listing without an
-- invoice no. are keyed "H 4069||1"; when the CusDec PDF later gives the invoice, the line is re-keyed together with
-- everything in TIEP that points at it, so saved MUDs, cancellations and TIEP Import Register choices stay with it:
--   tiep_import_ext, tiep_cancellations (columns), tiep_muds (prop_alloc, mud, writeoff: alloc "key"),
--   tiep_cusdocs (reg_keys, lines[].regKey).
-- Needs Local Purchase Register upload or edit permission. Run once in the Supabase SQL Editor.
set search_path = vat_claims, public;

create or replace function rekey_local_purchase(p_id uuid, p_invoice text) returns void
language plpgsql security definer set search_path = vat_claims, public as $$
declare
  r local_purchases;
  v_new text := btrim(coalesce(p_invoice, ''));
  v_old_key text;
  v_new_key text;
  v_old_js text;
  v_new_js text;
begin
  select * into r from local_purchases where id = p_id;
  if not found then raise exception 'Local purchase line not found.'; end if;
  if not (has_perm(r.company_id, 'reg_local_purchases', 'upload') or has_perm(r.company_id, 'reg_local_purchases', 'edit')) then
    raise exception 'You need upload or edit permission on the Local Purchase Register.';
  end if;
  if r.invoice_no = v_new then return; end if;
  if exists (select 1 from local_purchases x where x.company_id = r.company_id and x.entry_no = r.entry_no
               and x.invoice_no = v_new and x.item_no = r.item_no and x.id <> r.id) then
    raise exception '% invoice % item % is already held.', r.entry_no, v_new, r.item_no;
  end if;

  v_old_key := r.entry_no || '|' || r.invoice_no || '|' || r.item_no;
  v_new_key := r.entry_no || '|' || v_new || '|' || r.item_no;
  v_old_js := to_jsonb(v_old_key)::text;   -- the key as a quoted JSON string
  v_new_js := to_jsonb(v_new_key)::text;

  update local_purchases set invoice_no = v_new, updated_at = now(), updated_by = auth.uid() where id = r.id;

  -- TIEP Import Register choices: moved unless the new key already has its own row.
  update tiep_import_ext x set invoice_no = v_new, updated_at = now(), updated_by = auth.uid()
   where x.company_id = r.company_id and x.cusdec_no = r.entry_no and x.invoice_no = r.invoice_no and x.item_no = r.item_no
     and not exists (select 1 from tiep_import_ext y where y.company_id = r.company_id and y.cusdec_no = r.entry_no
                       and y.invoice_no = v_new and y.item_no = r.item_no);

  update tiep_cancellations c set invoice_no = v_new, updated_at = now(), updated_by = auth.uid()
   where c.company_id = r.company_id and c.cusdec_no = r.entry_no and c.invoice_no = r.invoice_no and c.item_no = r.item_no;

  update tiep_muds m set
      prop_alloc = case when m.prop_alloc is null then null else replace(m.prop_alloc::text, v_old_js, v_new_js)::jsonb end,
      mud = case when m.mud is null then null else replace(m.mud::text, v_old_js, v_new_js)::jsonb end,
      writeoff = case when m.writeoff is null then null else replace(m.writeoff::text, v_old_js, v_new_js)::jsonb end
   where m.company_id = r.company_id
     and (coalesce(m.prop_alloc::text, '') || coalesce(m.mud::text, '') || coalesce(m.writeoff::text, '')) like '%' || v_old_js || '%';

  update tiep_cusdocs d set
      reg_keys = array_replace(d.reg_keys, v_old_key, v_new_key),
      lines = replace(d.lines::text, v_old_js, v_new_js)::jsonb
   where d.company_id = r.company_id and (v_old_key = any (d.reg_keys) or d.lines::text like '%' || v_old_js || '%');
end $$;

revoke all on function rekey_local_purchase(uuid, text) from public;
grant execute on function rekey_local_purchase(uuid, text) to authenticated;

notify pgrst, 'reload schema';
