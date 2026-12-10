-- Registers › Local Purchase Register: duty-suspended goods bought locally from another TIEP holder (the
-- H-series entries, "H 4069"), uploaded from the local purchase listing (Excel / CSV) or entered by hand.
--
-- The TIEP Import Register reads every row as an import line with Line ID "Local": it counts as TIEP, falls due
-- on its own expiry date (ex_date), and is claimed FIFO like any other line of its material group. Fields set
-- in the TIEP Import Register (group, sub group, cancel?, remarks …) stay in tiep_import_ext under the same key
-- (entry no | invoice no | item no), as for customs entries. The rows are kept apart from customs_entries so
-- the VAT import register and its reconciliations are not affected.
-- New permission tab reg_local_purchases (upload / edit / delete), granted as Registers › Import Register is.
-- Run once in the Supabase SQL Editor, after 0033's predecessors (0031, 0032).
set search_path = vat_claims, public;

create table if not exists local_purchases (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies (id) on delete cascade,
  entry_no text not null,                         -- H-series entry, e.g. "H 4069"
  entry_date date,
  invoice_no text not null default '',
  item_no int not null default 1,
  supplier text,                                  -- the TIEP holder sold from
  hs_code text,
  description text,
  grp text,                                       -- material group (Fish Feed, Artemia …), optional
  sub_group text,                                 -- e.g. Marine Fish Feed / Hatchery and Nursery Feed
  uom text,
  quantity numeric(18,4),
  value_lkr numeric(18,2),
  duty_suspended numeric(18,2),                   -- duty suspended on the purchase (TIEP liability at entry)
  ex_date date,                                   -- expiry per the listing: the line's due date
  list_bal_qty numeric(18,4),                     -- balance quantity per the listing
  list_liability numeric(18,2),                   -- liability per the listing
  remarks text,
  file_name text,
  src text,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users (id),
  updated_at timestamptz,
  updated_by uuid references auth.users (id),
  unique (company_id, entry_no, invoice_no, item_no)
);
create index if not exists local_purchases_company_date on local_purchases (company_id, entry_date);

-- ---- Permission tab ------------------------------------------------------------------------------------------
alter table company_member_permissions drop constraint if exists company_member_permissions_tab_check;
alter table company_member_permissions add constraint company_member_permissions_tab_check
  check (tab in (
    'summary','invoices','schedule','exports','imports','returns','filing','ird_status','submissions',
    'reg_imports','reg_exports','reg_local','reg_local_purchases',
    'tiep_summary','tiep_register','tiep_exports','tiep_local','tiep_ledger',
    'tiep_status_entries','tiep_status_cancels','tiep_status_post','tiep_status_local','tiep_status_logbook',
    'tiep_settings_standards','tiep_settings_items','tiep_settings_tiep_items','tiep_settings_confirm',
    'tiep_settings_mapmud','tiep_settings_general','tiep_settings_documents','tiep_settings_feedmap'));

insert into company_member_permissions (company_id, user_id, tab, can_upload, can_edit, can_delete)
select company_id, user_id, 'reg_local_purchases', can_upload, can_edit, can_delete
from company_member_permissions where tab = 'reg_imports'
on conflict do nothing;

-- ---- Row level security: the Registers tab, and read for anyone who may view TIEP -------------------------------
alter table local_purchases enable row level security;
drop policy if exists local_purchases_read on local_purchases;
drop policy if exists local_purchases_insert on local_purchases;
drop policy if exists local_purchases_update on local_purchases;
drop policy if exists local_purchases_delete on local_purchases;
create policy local_purchases_read on local_purchases for select
  using (coalesce(has_perm(company_id, 'reg_local_purchases', 'view'), false) or tiep_view(company_id));
create policy local_purchases_insert on local_purchases for insert
  with check (has_perm(company_id, 'reg_local_purchases', 'upload') or has_perm(company_id, 'reg_local_purchases', 'edit'));
create policy local_purchases_update on local_purchases for update
  using (has_perm(company_id, 'reg_local_purchases', 'upload') or has_perm(company_id, 'reg_local_purchases', 'edit'))
  with check (has_perm(company_id, 'reg_local_purchases', 'upload') or has_perm(company_id, 'reg_local_purchases', 'edit'));
create policy local_purchases_delete on local_purchases for delete
  using (has_perm(company_id, 'reg_local_purchases', 'delete'));
grant select, insert, update, delete on local_purchases to authenticated;
grant all on local_purchases to service_role;

notify pgrst, 'reload schema';
