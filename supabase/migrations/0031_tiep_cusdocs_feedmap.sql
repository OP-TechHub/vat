-- TIEP changes of 26 Nov – 8 Dec 2026 (TIEP_changes_since_2026-11-26.md):
--   * Hatchery Feed is renamed Hatchery and Nursery Feed (the old value is still accepted and read as the new one).
--   * Local purchases (H-series): own expiry date (due date), Line ID "Local", balance and liability per the listing.
--   * Conversion standards carry Annexure P01 packing.
--   * tiep_cusdocs: the supplier invoice(s) under each CusDec, with their lines and a sub group per fish feed line.
--   * tiep_feedmap: fish feed item (per supplier) -> sub group. New Settings sub-tab "Fish feed item mapping"
--     (permission tiep_settings_feedmap; members with Conversion standards get the same access).
--   * Files of invoices under CusDecs: <company>/tiep/cusdocs/..., written from the Import Register.
-- Run once in the Supabase SQL Editor, after 0030.
set search_path = vat_claims, public;

-- ---- Import lines -----------------------------------------------------------------------------------------
alter table tiep_import_ext drop constraint if exists tiep_import_ext_ftype_check;
alter table tiep_import_ext add constraint tiep_import_ext_ftype_check
  check (ftype in ('Marine Fish Feed', 'Hatchery and Nursery Feed', 'Hatchery Feed'));
alter table tiep_import_ext add column if not exists line_id text;            -- "Local" for local purchases
alter table tiep_import_ext add column if not exists ex_date date;            -- expiry per the listing: the due date
alter table tiep_import_ext add column if not exists list_bal_qty numeric(18,4);
alter table tiep_import_ext add column if not exists list_liability numeric(18,2);
alter table tiep_import_ext add column if not exists src text;                -- e.g. "local purchase"

-- ---- Standards: Annexure P01 packing ------------------------------------------------------------------------
-- packing: [{spec, ffItem, product, name, outputKg, items: [{material, size, uom, conversion, hs, annualQty, unitPrice, value}]}]
alter table tiep_standards add column if not exists packing jsonb not null default '[]'::jsonb;
alter table tiep_standards add column if not exists packing_totals jsonb;
alter table tiep_standards add column if not exists packing_source text;

-- ---- Invoices under each CusDec -----------------------------------------------------------------------------
create table if not exists tiep_cusdocs (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies (id) on delete cascade,
  cusdec text not null,
  year int,
  reg_keys text[] not null default '{}',          -- import lines it covers: "cusdec|invoice|item"
  supplier text,
  inv_no text,
  inv_date date,
  imp_ref text,
  hs text,
  lines jsonb not null default '[]'::jsonb,       -- [{product, qty, unit, note, sg?, regKey?}]
  total_kg numeric(18,4),
  total_unit text,
  status text check (status in ('match', 'check', 'missing')),
  "check" text,
  files jsonb not null default '[]'::jsonb,       -- [{path, name, size, at, src}]
  src text,
  added_from text,
  legacy_id text,                                 -- CD-S7983-2024 in the TIEP app
  created_at timestamptz not null default now(),
  created_by uuid references auth.users (id),
  updated_at timestamptz,
  updated_by uuid references auth.users (id),
  unique (company_id, cusdec, year)
);

-- ---- Fish feed item -> sub group ----------------------------------------------------------------------------
create table if not exists tiep_feedmap (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies (id) on delete cascade,
  key text not null,                              -- FM-<supplier>-<item> slug (fmKey)
  item text not null,
  supplier text not null default '',
  sg text not null default '' check (sg in ('', 'Marine Fish Feed', 'Hatchery and Nursery Feed', 'Hatchery Feed')),
  src text,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users (id),
  updated_at timestamptz,
  updated_by uuid references auth.users (id),
  unique (company_id, key)
);

-- ---- Permission key for the new Settings sub-tab -------------------------------------------------------------
create or replace function tab_allows(p_tab text, p_action text) returns boolean
language sql immutable as $$
  select case
    when p_tab in ('summary', 'tiep_summary', 'tiep_status_entries', 'tiep_status_cancels', 'tiep_status_logbook') then false
    when p_tab = 'filing' then p_action in ('upload', 'delete')
    when p_tab = 'tiep_ledger' then p_action in ('edit', 'delete')
    when p_tab in ('tiep_status_post', 'tiep_settings_confirm', 'tiep_settings_general', 'tiep_settings_feedmap') then p_action = 'edit'
    when p_tab in ('tiep_status_local', 'tiep_settings_standards', 'tiep_settings_items', 'tiep_settings_tiep_items',
                   'tiep_settings_mapmud') then p_action in ('edit', 'delete')
    else p_action in ('upload', 'edit', 'delete')
  end
$$;

alter table company_member_permissions drop constraint if exists company_member_permissions_tab_check;
alter table company_member_permissions add constraint company_member_permissions_tab_check
  check (tab in (
    'summary','invoices','schedule','exports','imports','returns','filing','ird_status','submissions',
    'reg_imports','reg_exports','reg_local','reg_local_purchases',  -- reg_local_purchases: 0033, if run first
    'tiep_summary','tiep_register','tiep_exports','tiep_local','tiep_ledger',
    'tiep_status_entries','tiep_status_cancels','tiep_status_post','tiep_status_local','tiep_status_logbook',
    'tiep_settings_standards','tiep_settings_items','tiep_settings_tiep_items','tiep_settings_confirm',
    'tiep_settings_mapmud','tiep_settings_general','tiep_settings_documents','tiep_settings_feedmap'));

insert into company_member_permissions (company_id, user_id, tab, can_upload, can_edit, can_delete)
select company_id, user_id, 'tiep_settings_feedmap', false, can_edit, false
from company_member_permissions where tab = 'tiep_settings_standards'
on conflict do nothing;

create or replace function tiep_view(c uuid) returns boolean
language sql stable security definer set search_path = vat_claims, public as $$
  select has_module(c, 'tiep') and exists (
    select 1 from unnest(array[
      'tiep_summary','tiep_register','tiep_exports','tiep_local','tiep_ledger',
      'tiep_status_entries','tiep_status_cancels','tiep_status_post','tiep_status_local','tiep_status_logbook',
      'tiep_settings_standards','tiep_settings_items','tiep_settings_tiep_items','tiep_settings_confirm',
      'tiep_settings_mapmud','tiep_settings_general','tiep_settings_documents','tiep_settings_feedmap']) t(tab)
    where coalesce(has_perm(c, t.tab, 'view'), false))
$$;

-- ---- Row level security ------------------------------------------------------------------------------------
alter table tiep_cusdocs enable row level security;
alter table tiep_feedmap enable row level security;
do $$ declare t record; begin
  for t in select * from (values
    ('tiep_cusdocs', array['tiep_register']),
    ('tiep_feedmap', array['tiep_settings_feedmap'])
  ) as v(tbl, tabs) loop
    execute format('drop policy if exists %I on %I', t.tbl || '_read', t.tbl);
    execute format('drop policy if exists %I on %I', t.tbl || '_insert', t.tbl);
    execute format('drop policy if exists %I on %I', t.tbl || '_update', t.tbl);
    execute format('drop policy if exists %I on %I', t.tbl || '_delete', t.tbl);
    execute format('create policy %I on %I for select using (tiep_view(company_id))', t.tbl || '_read', t.tbl);
    execute format('create policy %I on %I for insert with check (tiep_can_any(company_id, %L, ''edit''))', t.tbl || '_insert', t.tbl, t.tabs);
    execute format('create policy %I on %I for update using (tiep_can_any(company_id, %L, ''edit'')) with check (tiep_can_any(company_id, %L, ''edit''))',
                   t.tbl || '_update', t.tbl, t.tabs, t.tabs);
    execute format('create policy %I on %I for delete using (tiep_can_any(company_id, %L, ''delete''))', t.tbl || '_delete', t.tbl, t.tabs);
  end loop;
end $$;
grant select, insert, update, delete on tiep_cusdocs, tiep_feedmap to authenticated;
grant all on tiep_cusdocs, tiep_feedmap to service_role;

-- ---- Files: <company>/tiep/cusdocs/ belong to the Import Register ---------------------------------------------
create or replace function storage_perm(p_name text, p_action text) returns boolean
language sql stable set search_path = vat_claims, public as $$
  select case
    when doc_company(p_name) is null then false
    when (storage.foldername(p_name))[2] = 'tiep' then
      case when p_action = 'view' then tiep_view(doc_company(p_name))
           when (storage.foldername(p_name))[3] = 'documents' then tiep_can(doc_company(p_name), 'tiep_settings_documents', p_action)
           when (storage.foldername(p_name))[3] = 'cusdocs' then tiep_can(doc_company(p_name), 'tiep_register',
                                                                         case when p_action = 'upload' then 'edit' else p_action end)
           else tiep_inv_can(doc_company(p_name), p_action) end
    when (storage.foldername(p_name))[2] = 'customs'
      then customs_perm(doc_company(p_name), (storage.foldername(p_name))[3], p_action)
    when (storage.foldername(p_name))[2] = 'invoices'
      then has_perm(doc_company(p_name), 'invoices', p_action)
    else doc_perm(doc_company(p_name), (storage.foldername(p_name))[3], p_action)
  end
$$;

-- ---- Post cancellation keeps the line text the app sends --------------------------------------------------
-- A posting on a split fish feed line is attributed to the part its text names (hatch / marine), so the
-- posting stores the part's description sent in p_allocs[].item, else the customs entry's description.
-- Patched from the live definition so the Post cancellation permission check of 0027 is kept.
do $$
declare v_def text;
begin
  select pg_get_functiondef(p.oid) into v_def
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'vat_claims' and p.proname = 'tiep_post_cancellation';
  if v_def is null then
    raise exception 'Function tiep_post_cancellation not found';
  end if;
  if position('item text, qty numeric' in v_def) = 0 then
    v_def := replace(v_def, 'as r(cusdec_no text, invoice_no text, item_no int, qty numeric)',
                            'as r(cusdec_no text, invoice_no text, item_no int, item text, qty numeric)');
    v_def := replace(v_def, 'round(a.qty, 4), ce.description,', 'round(a.qty, 4), coalesce(nullif(a.item, ''''), ce.description),');
    if position('coalesce(nullif(a.item' in v_def) = 0 then
      raise exception 'tiep_post_cancellation: could not patch the item text';
    end if;
    execute v_def;
  end if;
end $$;

notify pgrst, 'reload schema';
