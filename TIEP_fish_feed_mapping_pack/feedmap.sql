-- TIEP fish feed item mapping (28 rows, as of 09 Dec 2026)
create table if not exists feedmap (
  id text primary key,            -- 'FM-' || slug(supplier || '-' || item), see normItem/fmKey
  item text not null,
  supplier text not null,
  sg text not null default '' check (sg in ('', 'Marine Fish Feed', 'Hatchery and Nursery Feed')),
  updated_at timestamptz not null default now(),
  updated_by text not null default '',
  src text
);

insert into feedmap (id, item, supplier, sg, src) values
  ('FM-adm-archer-daniels-midland-vn-nutrilis-marine-1-2-mm-25-kg-bag', 'Nutrilis Marine 1 - 2 mm (25 kg bag)', 'ADM (Archer Daniels Midland VN)', 'Hatchery and Nursery Feed', 'TIEP_Fish_Feed_Entries_and_Items.xlsx (Items sheet, 08 Dec 2026)'),
  ('FM-adm-archer-daniels-midland-vn-nutrilis-marine-1-5-mm-25-kg-bag', 'Nutrilis Marine 1 - 5 mm (25 kg bag)', 'ADM (Archer Daniels Midland VN)', 'Marine Fish Feed', 'TIEP_Fish_Feed_Entries_and_Items.xlsx (Items sheet, 08 Dec 2026)'),
  ('FM-adm-archer-daniels-midland-vn-nutrilis-marine-2-10-mm-25-kg-bag', 'Nutrilis Marine 2 - 10 mm (25 kg bag)', 'ADM (Archer Daniels Midland VN)', 'Marine Fish Feed', 'TIEP_Fish_Feed_Entries_and_Items.xlsx (Items sheet, 08 Dec 2026)'),
  ('FM-adm-archer-daniels-midland-vn-nutrilis-marine-3-13-mm-25-kg-bag', 'Nutrilis Marine 3 - 13 mm (25 kg bag)', 'ADM (Archer Daniels Midland VN)', 'Marine Fish Feed', 'TIEP_Fish_Feed_Entries_and_Items.xlsx (Items sheet, 08 Dec 2026)'),
  ('FM-adm-archer-daniels-midland-vn-nutrilis-marine-3-7-mm-25-kg-bag', 'Nutrilis Marine 3 - 7 mm (25 kg bag)', 'ADM (Archer Daniels Midland VN)', 'Marine Fish Feed', 'TIEP_Fish_Feed_Entries_and_Items.xlsx (Items sheet, 08 Dec 2026)'),
  ('FM-growel-feeds-india-nutrila-sinking-pellet-43-20-10-0-mm-20-kg-bag', 'Nutrila sinking pellet 43/20, 10.0 mm (20 kg bag)', 'Growel Feeds (India)', 'Marine Fish Feed', 'TIEP_Fish_Feed_Entries_and_Items.xlsx (Items sheet, 08 Dec 2026)'),
  ('FM-growel-feeds-india-nutrila-sinking-pellet-43-20-8-0-mm-20-kg-bag', 'Nutrila sinking pellet 43/20, 8.0 mm (20 kg bag)', 'Growel Feeds (India)', 'Marine Fish Feed', 'TIEP_Fish_Feed_Entries_and_Items.xlsx (Items sheet, 08 Dec 2026)'),
  ('FM-growel-feeds-india-nutrila-sinking-pellet-45-14-10-0-mm-20-kg-bag', 'Nutrila sinking pellet 45/14, 10.0 mm (20 kg bag)', 'Growel Feeds (India)', 'Marine Fish Feed', 'TIEP_Fish_Feed_Entries_and_Items.xlsx (Items sheet, 08 Dec 2026)'),
  ('FM-growel-feeds-india-nutrila-sinking-pellet-45-14-8-0-mm-20-kg-bag', 'Nutrila sinking pellet 45/14, 8.0 mm (20 kg bag)', 'Growel Feeds (India)', 'Marine Fish Feed', 'TIEP_Fish_Feed_Entries_and_Items.xlsx (Items sheet, 08 Dec 2026)'),
  ('FM-growel-feeds-india-nutrila-sinking-pellet-46-14-3-0-mm-20-kg-bag', 'Nutrila sinking pellet 46/14, 3.0 mm (20 kg bag)', 'Growel Feeds (India)', 'Hatchery and Nursery Feed', 'TIEP_Fish_Feed_Entries_and_Items.xlsx (Items sheet, 08 Dec 2026)'),
  ('FM-growel-feeds-india-nutrila-sinking-pellet-46-14-6-0-mm-20-kg-bag', 'Nutrila sinking pellet 46/14, 6.0 mm (20 kg bag)', 'Growel Feeds (India)', 'Marine Fish Feed', 'TIEP_Fish_Feed_Entries_and_Items.xlsx (Items sheet, 08 Dec 2026)'),
  ('FM-growel-feeds-india-nutrila-sinking-pellet-50-14-1-6-mm-20-kg-bag', 'Nutrila sinking pellet 50/14, 1.6 mm (20 kg bag)', 'Growel Feeds (India)', 'Hatchery and Nursery Feed', 'TIEP_Fish_Feed_Entries_and_Items.xlsx (Items sheet, 08 Dec 2026)'),
  ('FM-growel-feeds-india-nutrila-sinking-pellet-50-14-1-8-mm-20-kg-bag', 'Nutrila sinking pellet 50/14, 1.8 mm (20 kg bag)', 'Growel Feeds (India)', 'Hatchery and Nursery Feed', 'TIEP_Fish_Feed_Entries_and_Items.xlsx (Items sheet, 08 Dec 2026)'),
  ('FM-growel-feeds-india-nutrila-sinking-pellet-50-16-1-6-mm-20-kg-bag', 'Nutrila sinking pellet 50/16, 1.6 mm (20 kg bag)', 'Growel Feeds (India)', 'Hatchery and Nursery Feed', 'TIEP_Fish_Feed_Entries_and_Items.xlsx (Items sheet, 08 Dec 2026)'),
  ('FM-growel-feeds-india-nutrila-sinking-pellet-50-16-1-8-mm-20-kg-bag', 'Nutrila sinking pellet 50/16, 1.8 mm (20 kg bag)', 'Growel Feeds (India)', 'Hatchery and Nursery Feed', 'TIEP_Fish_Feed_Entries_and_Items.xlsx (Items sheet, 08 Dec 2026)'),
  ('FM-pacific-trading-co-japan-otohime-a1', 'Otohime A1', 'Pacific Trading Co. (Japan)', 'Hatchery and Nursery Feed', 'TIEP_Fish_Feed_Entries_and_Items.xlsx (Items sheet, 08 Dec 2026)'),
  ('FM-pacific-trading-co-japan-otohime-b1', 'Otohime B1', 'Pacific Trading Co. (Japan)', 'Hatchery and Nursery Feed', 'TIEP_Fish_Feed_Entries_and_Items.xlsx (Items sheet, 08 Dec 2026)'),
  ('FM-pacific-trading-co-japan-otohime-b2', 'Otohime B2', 'Pacific Trading Co. (Japan)', 'Hatchery and Nursery Feed', 'TIEP_Fish_Feed_Entries_and_Items.xlsx (Items sheet, 08 Dec 2026)'),
  ('FM-pacific-trading-co-japan-otohime-c1', 'Otohime C1', 'Pacific Trading Co. (Japan)', 'Hatchery and Nursery Feed', 'TIEP_Fish_Feed_Entries_and_Items.xlsx (Items sheet, 08 Dec 2026)'),
  ('FM-reed-mariculture-usa-otohime-a1', 'Otohime A1', 'Reed Mariculture (USA)', 'Hatchery and Nursery Feed', 'TIEP_Fish_Feed_Entries_and_Items.xlsx (Items sheet, 08 Dec 2026)'),
  ('FM-reed-mariculture-usa-otohime-b1', 'Otohime B1', 'Reed Mariculture (USA)', 'Hatchery and Nursery Feed', 'TIEP_Fish_Feed_Entries_and_Items.xlsx (Items sheet, 08 Dec 2026)'),
  ('FM-skretting-france-ori-one-1-5-kg', 'Ori One 1.5 kg', 'Skretting France', 'Hatchery and Nursery Feed', 'TIEP_Fish_Feed_Entries_and_Items.xlsx (Items sheet, 08 Dec 2026)'),
  ('FM-skretting-nutreco-vietnam-stella-b10', 'Stella B10', 'Skretting (Nutreco Vietnam)', 'Marine Fish Feed', 'TIEP_Fish_Feed_Entries_and_Items.xlsx (Items sheet, 08 Dec 2026)'),
  ('FM-skretting-nutreco-vietnam-stella-b2', 'Stella B2', 'Skretting (Nutreco Vietnam)', 'Hatchery and Nursery Feed', 'TIEP_Fish_Feed_Entries_and_Items.xlsx (Items sheet, 08 Dec 2026)'),
  ('FM-skretting-nutreco-vietnam-stella-b2-1', 'Stella B2-1', 'Skretting (Nutreco Vietnam)', 'Hatchery and Nursery Feed', 'TIEP_Fish_Feed_Entries_and_Items.xlsx (Items sheet, 08 Dec 2026)'),
  ('FM-skretting-nutreco-vietnam-stella-b3', 'Stella B3', 'Skretting (Nutreco Vietnam)', 'Hatchery and Nursery Feed', 'TIEP_Fish_Feed_Entries_and_Items.xlsx (Items sheet, 08 Dec 2026)'),
  ('FM-skretting-nutreco-vietnam-stella-b5', 'Stella B5', 'Skretting (Nutreco Vietnam)', 'Marine Fish Feed', 'TIEP_Fish_Feed_Entries_and_Items.xlsx (Items sheet, 08 Dec 2026)'),
  ('FM-skretting-nutreco-vietnam-stella-b7', 'Stella B7', 'Skretting (Nutreco Vietnam)', 'Marine Fish Feed', 'TIEP_Fish_Feed_Entries_and_Items.xlsx (Items sheet, 08 Dec 2026)')
on conflict (id) do update set item = excluded.item, supplier = excluded.supplier, sg = excluded.sg, src = excluded.src, updated_at = now();
