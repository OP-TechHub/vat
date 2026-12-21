-- Schedule submissions:
--  1. Return availability follows the return file. Attaching a period's return (Return filing's return slot,
--     return_documents kind 'return', or a "Return availability" file in the IRD status period pop-up,
--     period_documents item 'ret') sets it to Available; removing the last one sets Available back to Not
--     Available. A monthly period not yet listed is added. It can still be changed by hand, and an upload of
--     the workbook cannot mark a period whose return file is held as not available.
--  2. Cusdecs availability can be set by hand (cusdecs_availability); null = worked out by the app.
--  3. The upload takes the new column.
set search_path = vat_claims, public;

alter table schedule_submissions add column if not exists cusdecs_availability text
  check (cusdecs_availability is null or cusdecs_availability in ('Full', 'Partial', 'No CusDecs', 'No Sch 6 Exports'));

-- First month of an IRD period code YYQM (M = 0: the quarter).
create or replace function period_code_start(p_code text) returns date
language sql immutable as $$
  select make_date(2000 + substr(p_code, 1, 2)::int,
                   (substr(p_code, 3, 1)::int - 1) * 3 + greatest(substr(p_code, 4, 1)::int, 1), 1)
$$;

-- Monthly period code of a month.
create or replace function month_period_code(p_month date) returns text
language sql immutable as $$
  select lpad((extract(year from p_month)::int % 100)::text, 2, '0')
      || ceil(extract(month from p_month) / 3.0)::int
      || (extract(month from p_month)::int - 3 * (ceil(extract(month from p_month) / 3.0)::int - 1))
$$;

-- Whether a return file of the month is held.
create or replace function return_file_held(p_company uuid, p_month date) returns boolean
language sql stable security definer set search_path = vat_claims, public as $$
  select exists (select 1 from return_documents
                 where company_id = p_company and kind = 'return' and return_month = date_trunc('month', p_month)::date)
      or exists (select 1 from period_documents
                 where company_id = p_company and item = 'ret' and period = to_char(p_month, 'YYYY-MM'))
$$;
revoke execute on function return_file_held(uuid, date) from public, anon, authenticated;

-- Sets Return availability of the month's period(s) from whether a return file is held.
create or replace function sync_return_availability(p_company uuid, p_month date) returns void
language plpgsql security definer set search_path = vat_claims, public as $$
declare
  v_month date := date_trunc('month', p_month)::date;
  v_held boolean := return_file_held(p_company, v_month);
  v_code text := month_period_code(v_month);
  v_codes text[] := array[v_code];
begin
  -- A quarterly code (YYQ0) starts in the quarter's first month.
  if extract(month from v_month)::int in (1, 4, 7, 10) then
    v_codes := v_codes || (substr(v_code, 1, 3) || '0');
  end if;
  if v_held then
    update schedule_submissions
    set return_availability = 'Available', updated_at = now(), updated_by = auth.uid()
    where company_id = p_company and period_code = any(v_codes)
      and return_availability is distinct from 'Available';
    -- Monthly periods (from Jan 2020) not yet listed are added, unless their quarter is listed.
    if v_month >= date '2020-01-01' and not exists (
      select 1 from schedule_submissions where company_id = p_company and period_code = any(v_codes)) then
      insert into schedule_submissions (company_id, period_code, return_availability, updated_by)
      values (p_company, v_code, 'Available', auth.uid())
      on conflict do nothing;
    end if;
  else
    update schedule_submissions
    set return_availability = 'Not Available', updated_at = now(), updated_by = auth.uid()
    where company_id = p_company and period_code = any(v_codes)
      and return_availability = 'Available';
  end if;
end $$;
revoke execute on function sync_return_availability(uuid, date) from public, anon, authenticated;

create or replace function return_docs_sync() returns trigger
language plpgsql security definer set search_path = vat_claims, public as $$
begin
  -- An undo from the change log restores the schedule submission rows itself.
  if nullif(current_setting('vat_claims.undo_of', true), '') is not null then return null; end if;
  if tg_op <> 'INSERT' and old.kind = 'return' then perform sync_return_availability(old.company_id, old.return_month); end if;
  if tg_op <> 'DELETE' and new.kind = 'return' then perform sync_return_availability(new.company_id, new.return_month); end if;
  return null;
end $$;
drop trigger if exists return_docs_sync on return_documents;
create trigger return_docs_sync after insert or update or delete on return_documents
  for each row execute function return_docs_sync();

create or replace function period_docs_sync() returns trigger
language plpgsql security definer set search_path = vat_claims, public as $$
begin
  if nullif(current_setting('vat_claims.undo_of', true), '') is not null then return null; end if;
  if tg_op <> 'INSERT' and old.item = 'ret' then perform sync_return_availability(old.company_id, (old.period || '-01')::date); end if;
  if tg_op <> 'DELETE' and new.item = 'ret' then perform sync_return_availability(new.company_id, (new.period || '-01')::date); end if;
  return null;
end $$;
drop trigger if exists period_docs_sync on period_documents;
create trigger period_docs_sync after insert or update or delete on period_documents
  for each row execute function period_docs_sync();

-- As in 0020, with cusdecs_availability; then periods whose return file is held stay Available.
create or replace function upload_schedule_submissions(p_company uuid, p_rows jsonb) returns int
language plpgsql security definer set search_path = vat_claims, public as $$
declare n int;
begin
  perform require_upload(p_company, 'submissions', exists (
    select 1 from schedule_submissions s
    join jsonb_to_recordset(p_rows) as r(period_code text) on r.period_code = s.period_code
    where s.company_id = p_company));
  perform change_label('Uploaded the schedule submission status for '
    || (select count(*) from jsonb_array_elements(p_rows)) || ' periods', 'upload');
  insert into schedule_submissions (company_id, period_code, selected, deferred_input_vat, sch1, sch2_input_vat, sch2_note,
                                    sch3, sch4, sch6, sch7, svat06, rmi, return_availability, sch6_cusdecs,
                                    cusdecs_in_register, cusdecs_availability, remarks, updated_at, updated_by)
  select p_company, r.period_code, coalesce(r.selected, false), r.deferred_input_vat, r.sch1, r.sch2_input_vat, r.sch2_note,
         r.sch3, r.sch4, r.sch6, r.sch7, r.svat06, r.rmi,
         case when return_file_held(p_company, period_code_start(r.period_code)) then 'Available' else r.return_availability end,
         r.sch6_cusdecs, r.cusdecs_in_register,
         case when r.cusdecs_availability in ('Full', 'Partial', 'No CusDecs', 'No Sch 6 Exports') then r.cusdecs_availability end,
         r.remarks, now(), auth.uid()
  from jsonb_to_recordset(p_rows) as r(period_code text, selected boolean, deferred_input_vat numeric, sch1 text,
                                       sch2_input_vat numeric, sch2_note text, sch3 text, sch4 text, sch6 text, sch7 text,
                                       svat06 text, rmi text, return_availability text, sch6_cusdecs int,
                                       cusdecs_in_register int, cusdecs_availability text, remarks text)
  on conflict (company_id, period_code) do update set
    selected = excluded.selected, deferred_input_vat = excluded.deferred_input_vat, sch1 = excluded.sch1,
    sch2_input_vat = excluded.sch2_input_vat, sch2_note = excluded.sch2_note, sch3 = excluded.sch3, sch4 = excluded.sch4,
    sch6 = excluded.sch6, sch7 = excluded.sch7, svat06 = excluded.svat06, rmi = excluded.rmi,
    return_availability = excluded.return_availability, sch6_cusdecs = excluded.sch6_cusdecs,
    cusdecs_in_register = excluded.cusdecs_in_register, cusdecs_availability = excluded.cusdecs_availability,
    remarks = excluded.remarks, updated_at = now(), updated_by = auth.uid();
  get diagnostics n = row_count;
  return n;
end $$;
revoke execute on function upload_schedule_submissions(uuid, jsonb) from public, anon;
grant execute on function upload_schedule_submissions(uuid, jsonb) to authenticated;

-- Return files already held: their periods become Available now.
do $$
declare r record;
begin
  for r in
    select distinct company_id, return_month as m from return_documents where kind = 'return'
    union
    select distinct company_id, (period || '-01')::date from period_documents where item = 'ret'
  loop
    perform sync_return_availability(r.company_id, r.m);
  end loop;
end $$;

notify pgrst, 'reload schema';
