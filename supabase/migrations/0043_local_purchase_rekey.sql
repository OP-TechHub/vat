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
  v_old_pre text;
  v_new_pre text;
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
  -- Split fish feed parts are keyed "<key>~M" / "<key>~H": the quoted key without its closing quote, then "~".
  v_old_pre := left(v_old_js, -1) || '~';
  v_new_pre := left(v_new_js, -1) || '~';

  update local_purchases set invoice_no = v_new, updated_at = now(), updated_by = auth.uid() where id = r.id;

  -- TIEP Import Register choices: moved unless the new key already has its own row.
  update tiep_import_ext x set invoice_no = v_new, updated_at = now(), updated_by = auth.uid()
   where x.company_id = r.company_id and x.cusdec_no = r.entry_no and x.invoice_no = r.invoice_no and x.item_no = r.item_no
     and not exists (select 1 from tiep_import_ext y where y.company_id = r.company_id and y.cusdec_no = r.entry_no
                       and y.invoice_no = v_new and y.item_no = r.item_no);

  update tiep_cancellations c set invoice_no = v_new, updated_at = now(), updated_by = auth.uid()
   where c.company_id = r.company_id and c.cusdec_no = r.entry_no and c.invoice_no = r.invoice_no and c.item_no = r.item_no;

  -- Only the key strings change: allowed on cancelled MUDs too (see the lock in 0044).
  perform set_config('vat_claims.rekey', 'on', true);
  update tiep_muds m set
      prop_alloc = case when m.prop_alloc is null then null else replace(replace(m.prop_alloc::text, v_old_js, v_new_js), v_old_pre, v_new_pre)::jsonb end,
      mud = case when m.mud is null then null else replace(replace(m.mud::text, v_old_js, v_new_js), v_old_pre, v_new_pre)::jsonb end,
      writeoff = case when m.writeoff is null then null else replace(replace(m.writeoff::text, v_old_js, v_new_js), v_old_pre, v_new_pre)::jsonb end
   where m.company_id = r.company_id
     and (strpos(coalesce(m.prop_alloc::text, '') || coalesce(m.mud::text, '') || coalesce(m.writeoff::text, ''), v_old_js) > 0
          or strpos(coalesce(m.prop_alloc::text, '') || coalesce(m.mud::text, '') || coalesce(m.writeoff::text, ''), v_old_pre) > 0);

  update tiep_cusdocs d set
      reg_keys = array(select case when k = v_old_key then v_new_key
                                   when left(k, length(v_old_key) + 1) = v_old_key || '~' then v_new_key || substr(k, length(v_old_key) + 1)
                                   else k end
                         from unnest(d.reg_keys) with ordinality as u(k, o) order by o),
      lines = replace(replace(d.lines::text, v_old_js, v_new_js), v_old_pre, v_new_pre)::jsonb
   where d.company_id = r.company_id
     and (exists (select 1 from unnest(d.reg_keys) k where k = v_old_key or left(k, length(v_old_key) + 1) = v_old_key || '~')
          or strpos(d.lines::text, v_old_js) > 0 or strpos(d.lines::text, v_old_pre) > 0);
  perform set_config('vat_claims.rekey', 'off', true);
end $$;

revoke all on function rekey_local_purchase(uuid, text) from public;
grant execute on function rekey_local_purchase(uuid, text) to authenticated;

notify pgrst, 'reload schema';
