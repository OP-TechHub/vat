-- Export consumption page (TIEP › Exports Register › Export consumption): per-invoice packing headings and the
-- lines taken to the MUD form.
--
-- pov maps a sales line ("<item no.>|<description>", normalised as lib/tiep/invoices.ts lineKey) to the Annexure
-- P01 specification number of the packing heading to claim it under on this invoice only ("" = no packing). Lines
-- not in pov use the packing heading of their system item (tiep_skumap.pack). Like tov (TIEP item for this
-- invoice), the item master is not changed.
--
-- cons_x lists what is left out of the MUD form: "rm:<claim label>" for a raw material of table 2, and
-- "pk:<line key>#<material no.>" for a packing material of a sales line in table 3. Empty = everything is taken.
-- Both are part of the invoice's TIEP details, covered by the same permissions and change log.
-- Run once in the Supabase SQL Editor.
set search_path = vat_claims, public;

alter table tiep_invoice_ext add column if not exists pov jsonb;
alter table tiep_invoice_ext add column if not exists cons_x jsonb;

notify pgrst, 'reload schema';
