-- User ID on ledger invoices: the Business Central user who posted the invoice. The ledger invoice list upload
-- requires a User ID column with a value on every row (checked in the browser, lib/parse.ts parseLedger); invoices
-- uploaded before this migration have none until their month is uploaded again.
set search_path = vat_claims, public;

alter table ledger_invoices add column if not exists user_id text;

-- As in 0017, also storing the user ID of each row.
create or replace function replace_ledger_month(p_company uuid, p_month date, p_rows jsonb) returns int
language plpgsql security invoker set search_path = vat_claims, public as $$
declare n int;
begin
  create temp table _keep on commit drop as
    select invoice_no, original_invoice, manual_claim_month, manual_not_claimed, doc_path, doc_name, doc_uploaded_at
    from ledger_invoices
    where company_id = p_company and date_trunc('month', posting_date) = date_trunc('month', p_month);
  delete from ledger_invoices
    where company_id = p_company and date_trunc('month', posting_date) = date_trunc('month', p_month);
  insert into ledger_invoices (company_id, invoice_no, posting_date, user_id, vendor_name, external_doc_no, description,
                               amount_lcy, source_amount, original_invoice, manual_claim_month, manual_not_claimed,
                               doc_path, doc_name, doc_uploaded_at, updated_by)
  select p_company, r.invoice_no, r.posting_date, nullif(btrim(r.user_id), ''), r.vendor_name, r.external_doc_no, r.description,
         r.amount_lcy, r.source_amount, k.original_invoice, k.manual_claim_month, coalesce(k.manual_not_claimed, false),
         k.doc_path, k.doc_name, k.doc_uploaded_at, auth.uid()
  from jsonb_to_recordset(p_rows) as r(invoice_no text, posting_date date, user_id text, vendor_name text, external_doc_no text,
                                       description text, amount_lcy numeric, source_amount numeric)
  left join _keep k using (invoice_no);
  get diagnostics n = row_count;
  return n;
end $$;
revoke execute on function replace_ledger_month(uuid, date, jsonb) from public, anon, authenticated;

-- The view's column list was fixed when it was made, so it is rebuilt to show the new column (as in 0017).
drop view if exists invoice_claim_status;
create view invoice_claim_status with (security_invoker = false) as
select i.*,
       a.auto_claim_month,
       case when i.manual_not_claimed then null
            else coalesce(i.manual_claim_month, a.auto_claim_month) end as claim_month,
       case when i.manual_not_claimed then 'Not Claimed'
            when coalesce(i.manual_claim_month, a.auto_claim_month) is not null then 'Claimed'
            else 'Not Claimed' end as claim_status
from ledger_invoices i
left join lateral (
  select min(s.return_month) as auto_claim_month
  from schedule_lines s
  where s.company_id = i.company_id
    and norm_doc_no(s.tax_invoice_no) = norm_doc_no(i.external_doc_no)
) a on true
where has_perm(i.company_id, 'invoices', 'view');
revoke all on invoice_claim_status from anon;
grant select on invoice_claim_status to authenticated, service_role;
