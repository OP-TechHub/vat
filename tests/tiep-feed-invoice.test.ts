import { describe, expect, it } from "vitest";
import { readFeedInvoice } from "@/lib/tiep/feedInvoice";
import type { TextItem } from "@/lib/pdfText";

const KNOWN = [
  { item: "Stella B2", supplier: "Skretting (Nutreco Vietnam)" },
  { item: "Stella B2-1", supplier: "Skretting (Nutreco Vietnam)" },
  { item: "Stella B5", supplier: "Skretting (Nutreco Vietnam)" },
  { item: "Nutrila sinking pellet 46/14, 6.0 mm (20 kg bag)", supplier: "Growel Feeds (India)" },
  { item: "Nutrila sinking pellet 50/14, 1.6 mm (20 kg bag)", supplier: "Growel Feeds (India)" },
  { item: "Otohime A1", supplier: "Pacific Trading Co. (Japan)" },
  { item: "Otohime A1", supplier: "Reed Mariculture (USA)" },
];

/** One text run per cell: rows top-down, cells at the given x. */
function page(rows: [number, string][][], p = 1): TextItem[] {
  return rows.flatMap((r, i) => r.map(([x, s]) => ({ page: p, x, y: 800 - i * 14, w: s.length * 5, s })));
}

describe("readFeedInvoice", () => {
  it("reads kg from the table columns and matches the longest item name", () => {
    const r = readFeedInvoice(
      page([
        [[40, "SKRETTING - NUTRECO VIETNAM CO., LTD"]],
        [[40, "COMMERCIAL INVOICE"], [300, "Invoice No: SKV-2024-118"]],
        [[40, "Description of goods"], [260, "Bags"], [330, "Net weight (kg)"], [430, "Amount USD"]],
        [[40, "Fish feed Stella B2-1"], [260, "40"], [330, "800.00"], [430, "2,400.00"]],
        [[40, "Fish feed Stella B5"], [260, "600"], [330, "12,000.00"], [430, "18,000.00"]],
        [[40, "TOTAL"], [260, "640"], [330, "12,800.00"]],
      ]),
      KNOWN,
    );
    expect(r.supplier).toBe("Skretting (Nutreco Vietnam)");
    expect(r.invNo).toBe("SKV-2024-118");
    expect(r.lines).toEqual([
      { product: "Stella B2-1", qty: 800, unit: "kg", value: 2400 },
      { product: "Stella B5", qty: 12000, unit: "kg", value: 18000 },
    ]);
    expect(r.totalKg).toBe(12800);
    expect(r.known).toBe(2);
    expect(r.valued).toBe(2);
  });

  it("reads the amount column, not the unit price, and drops amounts that cannot be right", () => {
    const r = readFeedInvoice(
      page([
        [[40, "SKRETTING - NUTRECO VIETNAM CO., LTD"]],
        [[40, "Description"], [260, "Quantity (kg)"], [340, "Unit price USD/kg"], [440, "Amount USD"]],
        [[40, "Stella B2"], [260, "10,000"], [340, "1.63"], [440, "16,300.00"]],
        [[40, "Stella B5"], [260, "16,000"], [340, "1.30"], [440, "20,800.00"]],
        [[40, "Stella B2-1"], [260, "5,000"], [340, "1.75"], [440, "2.00"]],
      ]),
      KNOWN,
    );
    expect(r.lines.map((l) => [l.product, l.qty, l.value])).toEqual([
      ["Stella B2", 10000, 16300],
      ["Stella B5", 16000, 20800],
      ["Stella B2-1", 5000, undefined],
    ]);
  });

  it("turns bags into kg by the bag size and ignores the bag size as a quantity", () => {
    const r = readFeedInvoice(
      page([
        [[40, "GROWEL FEEDS PVT LTD"]],
        [[40, "NUTRILA SINKING PELLET 46/14 6.0MM 20 KG BAG 500 BAGS USD 9,000"]],
        [[40, "NUTRILA 50/14 1.6 MM (20kg bag) 50 bags"]],
      ]),
      KNOWN,
    );
    expect(r.supplier).toBe("Growel Feeds (India)");
    expect(r.lines.map((l) => [l.product, l.qty, l.unit])).toEqual([
      ["Nutrila sinking pellet 46/14, 6.0 mm (20 kg bag)", 10000, "kg"],
      ["Nutrila sinking pellet 50/14, 1.6 mm (20 kg bag)", 1000, "kg"],
    ]);
  });

  it("tells suppliers of the same item apart and skips CusDec pages", () => {
    const items = [
      ...page([[[40, "SRI LANKA CUSTOMS - GOODS DECLARATION"]], [[40, "Otohime A1 fish feed 2,000 KGS"]]], 1),
      ...page([[[40, "Reed Mariculture Inc. Invoice"]], [[40, "Otohime A1 2kg bag x 100 = 200 kgs"]]], 2),
    ];
    const r = readFeedInvoice(items, KNOWN);
    expect(r.supplier).toBe("Reed Mariculture (USA)");
    expect(r.lines).toEqual([{ product: "Otohime A1", qty: 200, unit: "kg" }]);
  });

  it("keeps fish feed table rows not on the map, flagged, but not shipping wording", () => {
    const r = readFeedInvoice(
      page([
        [[40, "Growel Feeds"]],
        [[40, "Description"], [300, "Quantity (kg)"]],
        [[40, "Nutrila starter 0.8 mm"], [300, "1,500"]],
        [[40, "CONTG OF FISH FEED STELLA"], [300, "4,200"]],
      ]),
      KNOWN,
    );
    expect(r.lines).toHaveLength(1);
    expect(r.lines[0].qty).toBe(1500);
    expect(r.lines[0].note).toMatch(/Not on the item map/);
    expect(r.known).toBe(0);
  });
});

// Real supplier invoices, kept locally in sample_invoices/ (not committed): run only where they are present.
import { existsSync, readFileSync } from "node:fs";
import { extractTextLayer } from "@/lib/pdfText";

const SAMPLES = "sample_invoices";
const MAP = (
  JSON.parse(readFileSync("TIEP_fish_feed_mapping_pack/feedmap.json", "utf8").replace(/^﻿/, "")) as { documents: { item: string; supplier: string }[] }
).documents;
const sample = (f: string) => existsSync(`${SAMPLES}/${f}`);
const readSample = async (f: string) => readFeedInvoice((await extractTextLayer(new Uint8Array(readFileSync(`${SAMPLES}/${f}`)))).items, MAP);

describe("readFeedInvoice on real invoices", () => {
  const SKR = "1796300432145_1794924759541_2026-092A_Oceanpk_Document_CDL_729.02069_10537 1.pdf";
  it.skipIf(!sample(SKR))("Skretting (Nutreco Vietnam): four Stella lines in kg", async () => {
    const r = await readSample(SKR);
    expect(r.supplier).toBe("Skretting (Nutreco Vietnam)");
    expect(r.invNo).toBe("2026–092A");
    expect(r.lines.map((l) => [l.product, l.qty])).toEqual([
      ["Stella B2", 10000],
      ["Stella B5", 16000],
      ["Stella B7", 61275],
      ["Stella B10", 51975],
    ]);
    expect(r.totalKg).toBe(139250);
  });

  it.skipIf(!sample("IMP 209 B.pdf"))("Growel: scanned, product printed sideways, quantity in MT", async () => {
    const r = await readSample("IMP 209 B.pdf");
    expect(r.supplier).toBe("Growel Feeds (India)");
    expect(r.lines).toHaveLength(1);
    expect(r.lines[0]).toMatchObject({ product: "Nutrila sinking pellet 45/14, 8.0 mm (20 kg bag)", qty: 54000, unit: "kg" });
  });

  it.skipIf(!sample("1796111290082_INV2600071_Oceanpick.pdf"))("non-feed invoices give no lines, copies count once", async () => {
    for (const f of ["1796111290082_INV2600071_Oceanpick.pdf", "1796110855365_Commercial Invoice 147346.pdf", "IMP 269.pdf", "IMP 206 A.pdf"])
      if (sample(f)) expect((await readSample(f)).lines).toEqual([]);
  });
});

// "All documents" bundles (forwarder bill, CusDec, supplier invoice, bill of lading, insurance) kept locally in
// custom/ (not committed): the invoice pages are read once and add up to the invoice's net weight.
describe("readFeedInvoice on All documents bundles", () => {
  const DIR = "custom/OneDrive_1_29-10-2026";
  const has = (f: string) => existsSync(`${DIR}/${f}`);
  const read = async (f: string) => readFeedInvoice((await extractTextLayer(new Uint8Array(readFileSync(`${DIR}/${f}`)))).items, MAP);
  const cases: [string, [string, number][], number][] = [
    ["IMP 240 B.pdf", [["Stella B2-1", 2500], ["Stella B2", 2500], ["Stella B3", 12000], ["Stella B5", 20000], ["Stella B7", 2900], ["Stella B10", 25000]], 64900],
    ["IMP 218 C.pdf", [["Stella B3", 11000], ["Stella B5", 10000], ["Stella B10", 126000]], 147000], // "11.000" on the scan
    ["IMP 263.pdf", [["Stella B2", 5400], ["Stella B3", 15250]], 20650], // "Stel a" on the scan, figures above the name
    ["IMP 248 B.pdf", [["Stella B2-1", 2000], ["Stella B2", 2000], ["Stella B5", 10700], ["Stella B10", 48650]], 63350], // rows split over lines
    [
      "IMP 280.pdf",
      [["Nutrilis Marine 3 - 7 mm (25 kg bag)", 74000], ["Nutrilis Marine 1 - 5 mm (25 kg bag)", 21000], ["Nutrilis Marine 1 - 2 mm (25 kg bag)", 10000]],
      0,
    ], // ADM: names over several lines, figures below
    ["IMP 203.pdf", [["Otohime A1", 85]], 0], // forwarder bill and air waybill left out
    ["IMP 188.pdf", [["Ori One 1.5 kg", 18]], 0], // the 1.5 kg in the name is not the quantity
  ];
  for (const [f, lines, net] of cases)
    it.skipIf(!has(f))(f, async () => {
      const r = await read(f);
      expect(r.lines.map((l) => [l.product, l.qty])).toEqual(lines);
      expect(r.invoiceKg).toBe(net);
    });
});
