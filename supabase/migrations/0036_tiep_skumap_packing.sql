-- Packing heading per system item and standard, for Settings › System items & mapping (laid out like the
-- "Item Master" sheet of TIEP_Item_Master_with_Conversion_and_Packing_Tables.xlsx).
--
-- pack: {standard id: Annexure P01 specification number}, e.g. {"<2025/26 id>": "20"} for
-- "20 | Ocean raised BAP certified frozen Barramundi portions: 3-4Oz (Item 08) | 5kg". Empty = no heading chosen
-- (items packed with locally purchased packing). The item used under each standard stays in alt, and the
-- confirmation in confirmed (a confirmed item's dropdowns are locked in the app until someone presses Edit).
-- Changes are logged by the existing tiep_skumap change-log trigger. Run once in the Supabase SQL Editor.
set search_path = vat_claims, public;

alter table tiep_skumap add column if not exists pack jsonb not null default '{}'::jsonb;

comment on column tiep_skumap.pack is
  '{standard id: Annexure P01 specification number}: packing heading the system item is exported under, per standard.';
