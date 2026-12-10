-- Fish feed item mapping: the 28 items of TIEP_fish_feed_mapping_pack (09 Dec 2026), with their sub group as per
-- the Conversion Standards (Hatchery and Nursery Feed: hatchery stage feeds up to 3.0 mm and Otohime/Ori One;
-- Marine Fish Feed: grow-out pellets). Loaded for every company with the TIEP module switched on.
-- A row already mapped in the app keeps its sub group; a row with no sub group yet takes the one below.
-- Run once in the Supabase SQL Editor, after 0031.
set search_path = vat_claims, public;

insert into tiep_feedmap (company_id, key, item, supplier, sg, src, updated_at)
select cm.company_id, v.key, v.item, v.supplier, v.sg,
       'TIEP_Fish_Feed_Entries_and_Items.xlsx (Items sheet, 08 Dec 2026)', now()
from company_modules cm
cross join (values
    ('FM-adm-archer-daniels-midland-vn-nutrilis-marine-1-2-mm-25-kg-bag', 'Nutrilis Marine 1 - 2 mm (25 kg bag)', 'ADM (Archer Daniels Midland VN)', 'Hatchery and Nursery Feed'),
    ('FM-adm-archer-daniels-midland-vn-nutrilis-marine-1-5-mm-25-kg-bag', 'Nutrilis Marine 1 - 5 mm (25 kg bag)', 'ADM (Archer Daniels Midland VN)', 'Marine Fish Feed'),
    ('FM-adm-archer-daniels-midland-vn-nutrilis-marine-2-10-mm-25-kg-bag', 'Nutrilis Marine 2 - 10 mm (25 kg bag)', 'ADM (Archer Daniels Midland VN)', 'Marine Fish Feed'),
    ('FM-adm-archer-daniels-midland-vn-nutrilis-marine-3-13-mm-25-kg-bag', 'Nutrilis Marine 3 - 13 mm (25 kg bag)', 'ADM (Archer Daniels Midland VN)', 'Marine Fish Feed'),
    ('FM-adm-archer-daniels-midland-vn-nutrilis-marine-3-7-mm-25-kg-bag', 'Nutrilis Marine 3 - 7 mm (25 kg bag)', 'ADM (Archer Daniels Midland VN)', 'Marine Fish Feed'),
    ('FM-growel-feeds-india-nutrila-sinking-pellet-43-20-10-0-mm-20-kg-bag', 'Nutrila sinking pellet 43/20, 10.0 mm (20 kg bag)', 'Growel Feeds (India)', 'Marine Fish Feed'),
    ('FM-growel-feeds-india-nutrila-sinking-pellet-43-20-8-0-mm-20-kg-bag', 'Nutrila sinking pellet 43/20, 8.0 mm (20 kg bag)', 'Growel Feeds (India)', 'Marine Fish Feed'),
    ('FM-growel-feeds-india-nutrila-sinking-pellet-45-14-10-0-mm-20-kg-bag', 'Nutrila sinking pellet 45/14, 10.0 mm (20 kg bag)', 'Growel Feeds (India)', 'Marine Fish Feed'),
    ('FM-growel-feeds-india-nutrila-sinking-pellet-45-14-8-0-mm-20-kg-bag', 'Nutrila sinking pellet 45/14, 8.0 mm (20 kg bag)', 'Growel Feeds (India)', 'Marine Fish Feed'),
    ('FM-growel-feeds-india-nutrila-sinking-pellet-46-14-3-0-mm-20-kg-bag', 'Nutrila sinking pellet 46/14, 3.0 mm (20 kg bag)', 'Growel Feeds (India)', 'Hatchery and Nursery Feed'),
    ('FM-growel-feeds-india-nutrila-sinking-pellet-46-14-6-0-mm-20-kg-bag', 'Nutrila sinking pellet 46/14, 6.0 mm (20 kg bag)', 'Growel Feeds (India)', 'Marine Fish Feed'),
    ('FM-growel-feeds-india-nutrila-sinking-pellet-50-14-1-6-mm-20-kg-bag', 'Nutrila sinking pellet 50/14, 1.6 mm (20 kg bag)', 'Growel Feeds (India)', 'Hatchery and Nursery Feed'),
    ('FM-growel-feeds-india-nutrila-sinking-pellet-50-14-1-8-mm-20-kg-bag', 'Nutrila sinking pellet 50/14, 1.8 mm (20 kg bag)', 'Growel Feeds (India)', 'Hatchery and Nursery Feed'),
    ('FM-growel-feeds-india-nutrila-sinking-pellet-50-16-1-6-mm-20-kg-bag', 'Nutrila sinking pellet 50/16, 1.6 mm (20 kg bag)', 'Growel Feeds (India)', 'Hatchery and Nursery Feed'),
    ('FM-growel-feeds-india-nutrila-sinking-pellet-50-16-1-8-mm-20-kg-bag', 'Nutrila sinking pellet 50/16, 1.8 mm (20 kg bag)', 'Growel Feeds (India)', 'Hatchery and Nursery Feed'),
    ('FM-pacific-trading-co-japan-otohime-a1', 'Otohime A1', 'Pacific Trading Co. (Japan)', 'Hatchery and Nursery Feed'),
    ('FM-pacific-trading-co-japan-otohime-b1', 'Otohime B1', 'Pacific Trading Co. (Japan)', 'Hatchery and Nursery Feed'),
    ('FM-pacific-trading-co-japan-otohime-b2', 'Otohime B2', 'Pacific Trading Co. (Japan)', 'Hatchery and Nursery Feed'),
    ('FM-pacific-trading-co-japan-otohime-c1', 'Otohime C1', 'Pacific Trading Co. (Japan)', 'Hatchery and Nursery Feed'),
    ('FM-reed-mariculture-usa-otohime-a1', 'Otohime A1', 'Reed Mariculture (USA)', 'Hatchery and Nursery Feed'),
    ('FM-reed-mariculture-usa-otohime-b1', 'Otohime B1', 'Reed Mariculture (USA)', 'Hatchery and Nursery Feed'),
    ('FM-skretting-france-ori-one-1-5-kg', 'Ori One 1.5 kg', 'Skretting France', 'Hatchery and Nursery Feed'),
    ('FM-skretting-nutreco-vietnam-stella-b10', 'Stella B10', 'Skretting (Nutreco Vietnam)', 'Marine Fish Feed'),
    ('FM-skretting-nutreco-vietnam-stella-b2', 'Stella B2', 'Skretting (Nutreco Vietnam)', 'Hatchery and Nursery Feed'),
    ('FM-skretting-nutreco-vietnam-stella-b2-1', 'Stella B2-1', 'Skretting (Nutreco Vietnam)', 'Hatchery and Nursery Feed'),
    ('FM-skretting-nutreco-vietnam-stella-b3', 'Stella B3', 'Skretting (Nutreco Vietnam)', 'Hatchery and Nursery Feed'),
    ('FM-skretting-nutreco-vietnam-stella-b5', 'Stella B5', 'Skretting (Nutreco Vietnam)', 'Marine Fish Feed'),
    ('FM-skretting-nutreco-vietnam-stella-b7', 'Stella B7', 'Skretting (Nutreco Vietnam)', 'Marine Fish Feed')
) as v(key, item, supplier, sg)
where cm.module = 'tiep'
on conflict (company_id, key) do update
  set sg = excluded.sg, src = excluded.src, updated_at = now()
  where tiep_feedmap.sg = '';
