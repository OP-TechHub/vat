-- Annexure P01 packing for the TIEP 2024/25 conversion standard: 9 packing specifications, 21 packing materials,
-- from custom/annexure_P01_2024-25.tsv (page 4 of the TIEP Approval 2024/25 PDF), converted with lib/tiep/model.ts pkParse
-- (the same result as pasting the file into Settings › Conversion Standards › Edit › section 3).
-- Without it the 2024/25 standard has no packing, so MUDs for sales up to 31 Aug 2025 claim no packing materials.
-- Items 1, 3, 8 and 9 have no P01 line: per the approval they are exported with locally purchased packing.
--
-- Loaded into the standard "TIEP Approval 2024/25" (legacy id STD-TIEP2425, or name / short name containing 2024/25)
-- of every company with the TIEP module switched on. A standard that already has packing entered in the app is left
-- as it is; packing loaded by an earlier run of this file is refreshed. Saved MUDs are not changed; open or new MUDs
-- pick the packing claims up. Specification names follow the P01 sheet ("Butterfly Cut (180g/250g)"); the app shows
-- each under the item number of its sales product in section 1.
-- Run once in the Supabase SQL Editor, after 0033_tiep_p01_packing_2025_26.
set search_path = vat_claims, public;

do $mig$
declare
  p01 jsonb := $p01$
[
  {"spec":"02. Gilled and Gutted","ffItem":"","product":"Gilled and Gutted","name":"02. Gilled and Gutted","outputKg":38232,"items":[{"material":"Main Laminated Box - 5Kg","size":"45x30x11","uom":"CM","conversion":"5kg:1","hs":"4819 1000","annualQty":7646,"unitPrice":265.52,"value":2030165.92}]},
  {"spec":"04. Boat Cut (300g/400g)","ffItem":"","product":"Boat Cut 400-500g","name":"04. Boat Cut (300g/400g)","outputKg":74340,"items":[{"material":"Main Corrugated box - 5Kg","size":"39x20x21","uom":"CM","conversion":"5kg:1","hs":"4819 1000","annualQty":14868,"unitPrice":230.5,"value":3427074},{"material":"Master Bag","size":"60x50x70","uom":"CM","conversion":"5kg:1","hs":"3923 2190","annualQty":14868,"unitPrice":89.85,"value":1335889.8},{"material":"Blue Bag","size":"6x16","uom":"Inch","conversion":"5kg:15","hs":"3923 2190","annualQty":223020,"unitPrice":10.2,"value":2274804}]},
  {"spec":"05. Butterfly Cut (180g/250g)","ffItem":"","product":"Butterfly Cut","name":"05. Butterfly Cut (180g/250g)","outputKg":63720,"items":[{"material":"Main Corrugated box - 5Kg","size":"39x20x21","uom":"CM","conversion":"5kg:1","hs":"4819 1000","annualQty":12744,"unitPrice":230.5,"value":2937492},{"material":"Blue Bag","size":"6x16","uom":"Inch","conversion":"5kg:20","hs":"3923 2190","annualQty":254880,"unitPrice":10.2,"value":2599776}]},
  {"spec":"06. Skin On Fillets 200g+/-","ffItem":"","product":"Skin On Fillets","name":"06. Skin On Fillets 200g+/-","outputKg":24426,"items":[{"material":"Main Corrugated box: Top - 3Kg","size":"35.5x21x12","uom":"CM","conversion":"3kg:1","hs":"4819 1000","annualQty":8142,"unitPrice":156,"value":1270152},{"material":"Main Corrugated box: Bottom - 3Kg","size":"37.5x22.4x12.2","uom":"CM","conversion":"3kg:1","hs":"4819 1000","annualQty":8142,"unitPrice":165,"value":1343430},{"material":"Blue Bag","size":"250x350","uom":"MM","conversion":"3kg:15","hs":"3923 2190","annualQty":122130,"unitPrice":10.2,"value":1245726}]},
  {"spec":"07. SOFF fillet (200g/300g)","ffItem":"","product":"Skinless Fillets 200/300","name":"07. SOFF fillet (200g/300g)","outputKg":16992,"items":[{"material":"Main Laminated Box - 5Kg","size":"45x30x11","uom":"CM","conversion":"5kg:1","hs":"4819 1000","annualQty":3398,"unitPrice":425.5,"value":1445849},{"material":"Vacuum Bag","size":"160x360","uom":"MM","conversion":"5kg:25","hs":"3923 2190","annualQty":84960,"unitPrice":22.26,"value":1891209.6}]},
  {"spec":"10. SOFF fillet (100g/200g)","ffItem":"","product":"Skinless Fillets 100/200","name":"10. SOFF fillet (100g/200g)","outputKg":207090,"items":[{"material":"Main Laminated Box - 5Kg","size":"45x30x11","uom":"CM","conversion":"5kg:1","hs":"4819 1000","annualQty":41418,"unitPrice":425.5,"value":17623359},{"material":"Vacuum Bag","size":"160x360","uom":"MM","conversion":"5kg:35","hs":"3923 2190","annualQty":1449630,"unitPrice":15.9,"value":23049117}]},
  {"spec":"11. Tail Pieces (80g/120g)","ffItem":"","product":"CC + Portion Bags","name":"11. Tail Pieces (80g/120g)","outputKg":24214,"items":[{"material":"Main Corrugated box - 6Kg","size":"35.6x26.3x21.3","uom":"CM","conversion":"6kg:1","hs":"4819 1000","annualQty":4036,"unitPrice":303,"value":1222908},{"material":"Vacuum Bag","size":"170x200","uom":"MM","conversion":"6kg:60","hs":"3923 2190","annualQty":242136,"unitPrice":1.35,"value":326883.6},{"material":"Printed guzet bag","size":"300x200x100","uom":"MM","conversion":"6kg:6","hs":"3923 2190","annualQty":24214,"unitPrice":67.34,"value":1630570.76}]},
  {"spec":"12. Center Cut (170g/190g)","ffItem":"","product":"Skin on CC Portions 170-190","name":"12. Center Cut (170g/190g)","outputKg":271872,"items":[{"material":"Main Laminated Box - 5Kg","size":"45x30x11","uom":"CM","conversion":"5kg:1","hs":"4819 1000","annualQty":54374,"unitPrice":425.5,"value":23136137},{"material":"Vacuum Bag","size":"200x380","uom":"MM","conversion":"5kg:25","hs":"3923 2190","annualQty":1359360,"unitPrice":22.39,"value":30436070.4}]},
  {"spec":"13. Skin On CC Portions 8oz (225g) +/-","ffItem":"","product":"Skin On CC Portions 8oz","name":"13. Skin On CC Portions 8oz (225g) +/-","outputKg":33984,"items":[{"material":"Main Corrugated box - 5Kg","size":"45x30x11","uom":"CM","conversion":"5kg:1","hs":"4819 1000","annualQty":6797,"unitPrice":266,"value":1808002},{"material":"Master Bag","size":"60x50x70","uom":"CM","conversion":"5kg:1","hs":"3923 2190","annualQty":6797,"unitPrice":89.85,"value":610710.45},{"material":"Blue Sheet","size":"29x44","uom":"CM","conversion":"5kg:5","hs":"3923 2190","annualQty":33984,"unitPrice":5,"value":169920}]}
]$p01$::jsonb;
  n int;
  missing text;
begin
  -- Every packing product must be a sales product (yield line) of the standard, or the MUD never claims it.
  select string_agg(distinct sp->>'product', ', ') into missing
  from tiep_standards s
  join company_modules cm on cm.company_id = s.company_id and cm.module = 'tiep'
  cross join jsonb_array_elements(p01) sp
  where (s.legacy_id = 'STD-TIEP2425' or s.name ilike '%2024/25%' or s.short ilike '%2024/25%')
    and not exists (
      select 1 from jsonb_array_elements(s.yields) y
      where btrim(lower(regexp_replace(y->>'product', '[^a-zA-Z0-9]+', ' ', 'g')))
          = btrim(lower(regexp_replace(sp->>'product', '[^a-zA-Z0-9]+', ' ', 'g')))
    );
  if missing is not null then
    raise warning 'P01 products not among the sales products of the 2024/25 standard (they will claim no packing): %', missing;
  end if;

  update tiep_standards s
     set packing = p01,
         packing_totals = null,
         packing_source = 'Annexure P01, TIEP Approval 2024/25 (annexure_P01_2024-25.tsv)',
         updated_at = now()
   from company_modules cm
  where cm.company_id = s.company_id and cm.module = 'tiep'
    and (s.legacy_id = 'STD-TIEP2425' or s.name ilike '%2024/25%' or s.short ilike '%2024/25%')
    and (coalesce(jsonb_array_length(s.packing), 0) = 0
         or s.packing_source = 'Annexure P01, TIEP Approval 2024/25 (annexure_P01_2024-25.tsv)');
  get diagnostics n = row_count;

  if n = 0 then
    raise notice 'No 2024/25 standard without packing (or with this P01) found: nothing loaded (already loaded, or the standard is named differently).';
  else
    raise notice 'Annexure P01 packing loaded into % standard(s).', n;
  end if;
end
$mig$;
