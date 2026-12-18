-- Period documents and schedule ticks (VAT register changes of 17–18 Dec 2026, change 6).
--
-- Each taxable period (an IRD status row) now holds:
--   * period_documents: files attached to the period from the IRD status pop-up: import CusDecs (kind 'imp'),
--     export CusDecs ('exp'), general documents ('gen') and other documents (kind null), the last also holding
--     the files attached to an item of the Submissions view (item = deferred, sch1 … cus).
--   * ird_status.done: the item ticks of the Submissions view, e.g. {"sch3": true, "cus": false}.
-- Filed returns and acknowledgements stay in return_documents (Return filing).
--
-- Files live in the vat-claims bucket under <company>/<YYYY-MM>/period/<imp|exp|gen|other>/<timestamp>_<name>.
-- Access follows the IRD status tab: view reads and downloads, upload attaches, delete removes, edit ticks.
-- A removed file is archived like the other documents (migration 0015): the change log can undo the removal
-- for 30 days, after which housekeeping deletes it from storage.
-- Adding or removing a document, or changing a tick, sets the period's Last updated on IRD status.
set search_path = vat_claims, public;

-- ---- Item ticks ----------------------------------------------------------------------------------------------
alter table ird_status add column if not exists done jsonb not null default '{}'::jsonb;

-- ---- Period documents ----------------------------------------------------------------------------------------
create table if not exists period_documents (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  period text not null check (period ~ '^\d{4}-(0[1-9]|1[0-2])$'),          -- YYYY-MM of the IRD status row
  kind text check (kind in ('imp', 'exp', 'gen')),                           -- null = schedules and other documents
  item text check (item in ('deferred', 'sch1', 'sch2', 'sch3', 'sch4', 'sch6', 'sch7', 'svat', 'rmi', 'ret', 'cus')),
  file_name text not null,
  storage_path text not null unique,
  mime_type text,
  size_bytes bigint check (size_bytes is null or size_bytes <= 33554432),   -- 32 MB
  uploaded_at timestamptz not null default now(),
  uploaded_by uuid references auth.users(id) default auth.uid(),
  check (item is null or kind is null)                                        -- item files are "other" documents
);
create index if not exists period_documents_period on period_documents (company_id, period, uploaded_at);

alter table period_documents enable row level security;
drop policy if exists period_documents_read on period_documents;
drop policy if exists period_documents_insert on period_documents;
drop policy if exists period_documents_delete on period_documents;
create policy period_documents_read on period_documents for select
  using (has_perm(company_id, 'ird_status', 'view'));
create policy period_documents_insert on period_documents for insert
  with check (has_perm(company_id, 'ird_status', 'upload')
              and storage_path like company_id::text || '/' || period || '/period/%');
create policy period_documents_delete on period_documents for delete
  using (has_perm(company_id, 'ird_status', 'delete'));
grant select, insert, delete on period_documents to authenticated;
grant all on period_documents to service_role;

-- Who attached it and when, whatever the client sends (an undo from the change log restores the row as it was).
create or replace function period_document_stamp() returns trigger
language plpgsql security definer set search_path = vat_claims, public as $$
begin
  if nullif(current_setting('vat_claims.undo_of', true), '') is not null then return new; end if;
  if auth.uid() is not null then new.uploaded_by := auth.uid(); end if;
  new.uploaded_at := now();
  return new;
end $$;
drop trigger if exists period_document_stamp on period_documents;
create trigger period_document_stamp before insert on period_documents
  for each row execute function period_document_stamp();

-- Adding or removing a document sets the period's Last updated on IRD status.
create or replace function period_document_touch() returns trigger
language plpgsql security definer set search_path = vat_claims, public as $$
declare r period_documents := coalesce(new, old);
begin
  insert into ird_status (company_id, return_month, updated_at, updated_by)
  values (r.company_id, (r.period || '-01')::date, now(), auth.uid())
  on conflict (company_id, return_month) do update
    set updated_at = excluded.updated_at, updated_by = excluded.updated_by;
  return null;
end $$;
drop trigger if exists period_document_touch on period_documents;
create trigger period_document_touch after insert or delete on period_documents
  for each row execute function period_document_touch();

-- A removed document's file is archived (kept 30 days for undo, then purged by housekeeping).
create or replace function period_document_archive() returns trigger
language plpgsql security definer set search_path = vat_claims, public as $$
begin
  insert into archived_files (path, company_id) values (old.storage_path, old.company_id)
  on conflict (path) do update set archived_at = now() where archived_files.purged_at is null;
  return null;
end $$;
drop trigger if exists period_document_archive on period_documents;
create trigger period_document_archive after delete on period_documents
  for each row execute function period_document_archive();

-- As in 0017, with period documents: a file still referenced is never purged.
create or replace function doc_referenced(p_path text) returns boolean
language sql stable set search_path = vat_claims, public as $$
  select exists (select 1 from return_documents where path = p_path)
      or exists (select 1 from customs_entries where p_path in (doc_path, invoice_doc_path, other_doc_path, all_doc_path))
      or exists (select 1 from ledger_invoices where doc_path = p_path)
      or exists (select 1 from period_documents where storage_path = p_path)
$$;

-- ---- Storage: <company>/<YYYY-MM>/period/... belongs to the IRD status tab -------------------------------------
-- storage_perm sends <company>/<YYYY-MM>/<kind>/... to doc_perm with the third folder as the kind.
-- As in 0014, with 'period' added.
create or replace function doc_perm(c uuid, p_kind text, p_action text) returns boolean
language sql stable set search_path = vat_claims, public as $$
  select case
    when p_kind in ('credit_voucher', 'period') then has_perm(c, 'ird_status', p_action)
    when p_kind in ('return', 'acknowledgement') then has_perm(c, 'returns', p_action) or has_perm(c, 'filing', p_action)
    else false
  end
$$;

-- ---- Change log ------------------------------------------------------------------------------------------------
-- Log period documents under the IRD status tab (patched into the live log_change, keeping the rest of it).
do $$
declare v_def text;
begin
  select pg_get_functiondef(p.oid) into v_def
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'vat_claims' and p.proname = 'log_change';
  if v_def is null then
    raise exception 'Function log_change not found: run 0015_change_log.sql first';
  end if;
  if position('''period_documents''' in v_def) = 0 then
    v_def := replace(v_def, 'when ''ird_status'' then ''ird_status''',
                            'when ''ird_status'' then ''ird_status''' || chr(10) || '    when ''period_documents'' then ''ird_status''');
    if position('''period_documents''' in v_def) = 0 then
      raise exception 'log_change: could not add period_documents';
    end if;
    execute v_def;
  end if;
end $$;

drop trigger if exists log_change on period_documents;
create trigger log_change after insert or update or delete on period_documents
  for each row execute function log_change('id');

notify pgrst, 'reload schema';
