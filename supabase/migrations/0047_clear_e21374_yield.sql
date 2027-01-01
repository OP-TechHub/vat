-- 0047: E21374 uses the standard's yields.
-- The old TIEP app kept yields typed on this invoice (Skinless Fillets 0.46, Skin on CC Portions 170-190 0.40),
-- copied from MUD 1595 where the two lines' yields look swapped. The migration brought them over as the invoice's
-- yield override (tiep_invoice_ext.yov), so Export consumption showed 46% instead of the standard's 41%.
-- This clears them; every line then takes its yield from the conversion standard chosen for the invoice.
-- Run once in the Supabase SQL Editor.

set search_path = vat_claims, public;

update tiep_invoice_ext e
set yov = null
from sales_invoices si
where si.id = e.sales_invoice_id
  and si.type = 'Export'
  and si.invoice_no = 'E21374'
  and e.yov is not null;
