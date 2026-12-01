-- TIEP item chosen for one invoice instead of the item mapping (MUD dialog).
--
-- tov maps a sales line ("<item no.>|<description>", normalised as lib/tiep/invoices.ts lineKey) to the TIEP item
-- to claim it as on this invoice only. The item master (tiep_skumap) is not changed. Like yov (yield for this
-- invoice), it is part of the invoice's TIEP details and covered by the same permissions and change log.
-- Run once in the Supabase SQL Editor.
set search_path = vat_claims, public;

alter table tiep_invoice_ext add column if not exists tov jsonb;

notify pgrst, 'reload schema';
