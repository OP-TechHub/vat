-- Supplier commercial invoices read in the Import Registers (10 Dec 2026):
--   * Registers › Import Register reads a fish feed commercial invoice as it is uploaded, and the TIEP Import
--     Register reads one as it is attached; the lines (product, quantity, value) are kept under the CusDec in
--     tiep_cusdocs, and items not yet on the fish feed item map are added to tiep_feedmap with the sub group chosen.
--   * So members who may edit (or upload to) either Import Register may now write those two tables, as well as
--     those with Settings › Fish feed item mapping; Registers › Import Register members may read them.
--   * Invoice lines carry a value (lines[].value, jsonb: no column change), for reference; a split fish feed line
--     still shares its duty by quantity (app side).
-- Run once in the Supabase SQL Editor, after 0033.
set search_path = vat_claims, public;

create or replace function feed_invoice_can(c uuid, p_tabs text[], p_action text) returns boolean
language sql stable security definer set search_path = vat_claims, public as $$
  select tiep_can_any(c, p_tabs || array['tiep_register', 'reg_imports'], p_action)
      or tiep_can_any(c, array['reg_imports'], 'upload')
$$;
grant execute on function feed_invoice_can(uuid, text[], text) to authenticated;

do $$ declare t record; begin
  for t in select * from (values
    ('tiep_cusdocs', array['tiep_register']),
    ('tiep_feedmap', array['tiep_settings_feedmap'])
  ) as v(tbl, tabs) loop
    execute format('drop policy if exists %I on %I', t.tbl || '_read', t.tbl);
    execute format('drop policy if exists %I on %I', t.tbl || '_insert', t.tbl);
    execute format('drop policy if exists %I on %I', t.tbl || '_update', t.tbl);
    execute format('create policy %I on %I for select using (tiep_view(company_id) or (has_module(company_id, ''tiep'') and coalesce(has_perm(company_id, ''reg_imports'', ''view''), false)))',
                   t.tbl || '_read', t.tbl);
    execute format('create policy %I on %I for insert with check (feed_invoice_can(company_id, %L, ''edit''))', t.tbl || '_insert', t.tbl, t.tabs);
    execute format('create policy %I on %I for update using (feed_invoice_can(company_id, %L, ''edit'')) with check (feed_invoice_can(company_id, %L, ''edit''))',
                   t.tbl || '_update', t.tbl, t.tabs, t.tabs);
  end loop;
end $$;

notify pgrst, 'reload schema';
