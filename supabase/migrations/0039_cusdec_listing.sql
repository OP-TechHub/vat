-- CusDecs tab: the Sri Lanka Customs "Import/Export Report" listings of the company's import and export CusDecs
-- (the "Import CUSDECs" and "Export CUSDECs" workbooks), with whether each CusDec is available (held).
-- One row per CusDec: office, series, number and date. Import rows carry CIF value, duty and VAT figures; export
-- rows FOB and quantity. Kept up to date by editing in place (availability, remarks, any field, rows added or
-- deleted) or by uploading the report again (upload_cusdec_listing), under the new "cusdecs" tab permission.
set search_path = vat_claims, public;

create table if not exists cusdec_listing (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  direction text not null check (direction in ('import', 'export')),
  office text not null default '',               -- e.g. KTEX1, CBBD1
  series text not null default '',               -- E, T (export); I, S (import)
  cusdec_no text not null,
  cusdec_date date not null,
  party text,                                    -- exporter / importer TIN as in the report
  value numeric(18,2),                           -- FOB (export) or CIF value (import), LKR
  quantity numeric(18,3),                        -- export
  duty numeric(18,2),                            -- import
  vat numeric(18,2),
  vat_exempted numeric(18,2),
  vat_paid numeric(18,2),
  vat_deferred numeric(18,2),
  verified_date date,                            -- export
  released_date date,
  available boolean not null default false,      -- CusDec held: Available, else Missing / Not Available
  remarks text,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id)
);
-- A CusDec number repeats across offices and years, so the key is office, series, number and date.
alter table cusdec_listing drop constraint if exists cusdec_listing_key;
alter table cusdec_listing add constraint cusdec_listing_key unique (company_id, direction, office, series, cusdec_no, cusdec_date);
create index if not exists cusdec_listing_dir on cusdec_listing (company_id, direction, cusdec_date);

alter table cusdec_listing enable row level security;
drop policy if exists cusdec_listing_read on cusdec_listing;
drop policy if exists cusdec_listing_insert on cusdec_listing;
drop policy if exists cusdec_listing_update on cusdec_listing;
drop policy if exists cusdec_listing_delete on cusdec_listing;
create policy cusdec_listing_read on cusdec_listing for select using (has_perm(company_id, 'cusdecs', 'view'));
create policy cusdec_listing_insert on cusdec_listing for insert with check (has_perm(company_id, 'cusdecs', 'edit'));
create policy cusdec_listing_update on cusdec_listing for update
  using (has_perm(company_id, 'cusdecs', 'edit')) with check (has_perm(company_id, 'cusdecs', 'edit'));
create policy cusdec_listing_delete on cusdec_listing for delete using (has_perm(company_id, 'cusdecs', 'delete'));
grant all on cusdec_listing to authenticated, service_role;

-- The new tab in the per-tab permissions (as in 0033, with 'cusdecs'). Members get the access they have on
-- Schedule submissions, its nearest tab.
alter table company_member_permissions drop constraint if exists company_member_permissions_tab_check;
alter table company_member_permissions add constraint company_member_permissions_tab_check
  check (tab in (
    'summary','invoices','schedule','exports','imports','returns','filing','ird_status','submissions','cusdecs',
    'reg_imports','reg_exports','reg_local','reg_local_purchases',
    'tiep_summary','tiep_register','tiep_exports','tiep_local','tiep_ledger',
    'tiep_status_entries','tiep_status_cancels','tiep_status_post','tiep_status_local','tiep_status_logbook',
    'tiep_settings_standards','tiep_settings_items','tiep_settings_tiep_items','tiep_settings_confirm',
    'tiep_settings_mapmud','tiep_settings_general','tiep_settings_documents','tiep_settings_feedmap'));
insert into company_member_permissions (company_id, user_id, tab, can_upload, can_edit, can_delete)
select company_id, user_id, 'cusdecs', can_upload, can_edit, can_delete
from company_member_permissions where tab = 'submissions'
on conflict do nothing;

-- Log the listing under its tab (patched into the live log_change, keeping the rest of it).
do $$
declare v_def text;
begin
  select pg_get_functiondef(p.oid) into v_def
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'vat_claims' and p.proname = 'log_change';
  if v_def is null then
    raise exception 'Function log_change not found: run 0015_change_log.sql first';
  end if;
  if position('''cusdec_listing''' in v_def) = 0 then
    v_def := replace(v_def, 'when ''schedule_submissions'' then ''submissions''',
                            'when ''schedule_submissions'' then ''submissions''' || chr(10) || '    when ''cusdec_listing'' then ''cusdecs''');
    if position('''cusdec_listing''' in v_def) = 0 then
      raise exception 'log_change: could not add cusdec_listing';
    end if;
    execute v_def;
  end if;
end $$;

drop trigger if exists log_change on cusdec_listing;
create trigger log_change after insert or update or delete on cusdec_listing
  for each row execute function log_change('id');

-- Upload a report: every CusDec in p_rows is added, or has its figures replaced when already held (same office,
-- series, number and date); CusDecs not in the file are kept. Availability and remarks are taken from the file
-- where it gives them, else kept. Replacing CusDecs already held needs delete permission as well as upload.
create or replace function upload_cusdec_listing(p_company uuid, p_direction text, p_rows jsonb) returns int
language plpgsql security definer set search_path = vat_claims, public as $$
declare n int;
begin
  if p_direction not in ('import', 'export') then
    raise exception 'Direction must be import or export' using errcode = '22023';
  end if;
  -- One row per CusDec (the last one in the file wins); rows without a number or date are left out.
  create temp table _rows on commit drop as
    select distinct on (coalesce(r.office, ''), coalesce(r.series, ''), btrim(r.cusdec_no), r.cusdec_date)
           coalesce(r.office, '') as office, coalesce(r.series, '') as series, btrim(r.cusdec_no) as cusdec_no, r.cusdec_date,
           r.party, r.value, r.quantity, r.duty, r.vat, r.vat_exempted, r.vat_paid, r.vat_deferred,
           r.verified_date, r.released_date, r.available, r.remarks
    from jsonb_to_recordset(p_rows) as r(office text, series text, cusdec_no text, cusdec_date date, party text,
                                         value numeric, quantity numeric, duty numeric, vat numeric, vat_exempted numeric,
                                         vat_paid numeric, vat_deferred numeric, verified_date date, released_date date,
                                         available boolean, remarks text, ord int)
    where nullif(btrim(r.cusdec_no), '') is not null and r.cusdec_date is not null
    order by coalesce(r.office, ''), coalesce(r.series, ''), btrim(r.cusdec_no), r.cusdec_date, r.ord desc;
  perform require_upload(p_company, 'cusdecs', exists (
    select 1 from cusdec_listing c join _rows r
      on c.office = r.office and c.series = r.series and c.cusdec_no = r.cusdec_no
     and c.cusdec_date = r.cusdec_date
    where c.company_id = p_company and c.direction = p_direction));
  perform change_label('Uploaded the ' || p_direction || ' CusDec listing ('
    || (select count(*) from _rows) || ' CusDecs)', 'upload');
  insert into cusdec_listing (company_id, direction, office, series, cusdec_no, cusdec_date, party, value, quantity, duty,
                              vat, vat_exempted, vat_paid, vat_deferred, verified_date, released_date, available, remarks,
                              updated_at, updated_by)
  select p_company, p_direction, r.office, r.series, r.cusdec_no, r.cusdec_date, r.party, r.value, r.quantity, r.duty,
         r.vat, r.vat_exempted, r.vat_paid, r.vat_deferred, r.verified_date, r.released_date, coalesce(r.available, false),
         r.remarks, now(), auth.uid()
  from _rows r
  on conflict on constraint cusdec_listing_key do update set
    party = excluded.party, value = excluded.value, quantity = excluded.quantity, duty = excluded.duty,
    vat = excluded.vat, vat_exempted = excluded.vat_exempted, vat_paid = excluded.vat_paid,
    vat_deferred = excluded.vat_deferred, verified_date = excluded.verified_date, released_date = excluded.released_date,
    available = case when (select r.available from _rows r
                           where r.office = excluded.office and r.series = excluded.series and r.cusdec_no = excluded.cusdec_no
                             and r.cusdec_date = excluded.cusdec_date limit 1) is null
                     then cusdec_listing.available else excluded.available end,
    remarks = coalesce(excluded.remarks, cusdec_listing.remarks),
    updated_at = now(), updated_by = auth.uid();
  get diagnostics n = row_count;
  return n;
end $$;
revoke execute on function upload_cusdec_listing(uuid, text, jsonb) from public, anon;
grant execute on function upload_cusdec_listing(uuid, text, jsonb) to authenticated;

notify pgrst, 'reload schema';
