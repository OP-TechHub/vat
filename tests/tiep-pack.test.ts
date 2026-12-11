/** TIEP changes of 26 Nov – 8 Dec 2026: split fish feed lines, local purchases, P01 packing, sub group FIFO. */
import { describe, expect, it } from "vitest";
import * as M from "../lib/tiep/model";
import { mudCands, mudCompute, type CalcInvoice, type Claim } from "../lib/tiep/invoices";
import type { CustomsEntry } from "../lib/types";

const E = (o: Partial<CustomsEntry> & { cusdec_no: string }): CustomsEntry =>
  ({
    id: o.cusdec_no, company_id: "c", direction: "import", invoice_no: "INV", item_no: 1, cusdec_date: "2025-01-10", cusdec_month: null,
    currency_type: "USD", ex_rate: 300, invoice_value: 0, customs_value: 1000, vat_base: 0, vat_amount: 0, party: "",
    description: "FISH FEED", hs_code: "23099010", uom: "KGM", quantity: 1000, cid_amount: 1000, cid_code: "0", pal_amount: 0,
    pal_code: null, sscl_amount: 0, sscl_code: null, vat_type: null, vat_code: null, created_at: "", ...o,
  }) as CustomsEntry;
const ext = (cd: string, o: Partial<M.ImportExt> = {}): M.ImportExt => ({
  id: cd, company_id: "c", cusdec_no: cd, invoice_no: "INV", item_no: 1, grp: "Fish Feed", ftype: null, req: "Yes",
  pending: false, duty_total: null, remarks: null, legacy_id: null, ...o,
});
const can = (id: string, cd: string, qty: number, item: string, status: "Completed" | "Planned" = "Completed") =>
  ({ id, cusdec_no: cd, invoice_no: "INV", item_no: 1, qty, item, status }) as M.Cancellation;

const doc: M.Cusdoc = {
  id: "d1", company_id: "c", cusdec: "S 200", year: 2025, reg_keys: ["S 200|INV|1"], supplier: "Feed Co", inv_no: "F-1",
  inv_date: null, imp_ref: null, hs: null, total_kg: null, total_unit: null, status: "match", check: null, files: [], src: null,
  lines: [
    { product: "Fish feed Stella B2 20 kg (hatchery fish feed)", qty: 20, unit: "bag" },
    { product: "Stella B7", qty: 600, unit: "kg" },
  ],
};
const fmap: M.FeedMap[] = [{ id: "f1", company_id: "c", key: M.fmKey("Feed Co", "Stella B2 20 kg"), item: "Stella B2 20 kg", supplier: "Feed Co", sg: "Hatchery Feed" }];

const entries = [
  E({ cusdec_no: "S 200" }),
  E({ cusdec_no: "H 4069", cusdec_date: "2024-07-01", hs_code: "29055900", description: "CHLORAMINE", uom: "KGM", quantity: 50 }),
  E({ cusdec_no: "S 300", hs_code: "48191000", description: "CARTONS", uom: "NOS", quantity: 500, cid_amount: 0, cid_code: "0" }),
];
const exts = [ext("S 200"), ext("H 4069", { grp: "Chemicals", line_id: "Local", ex_date: "2025-06-30" }), ext("S 300", { grp: "Packaging" })];
const cancels = [
  can("c1", "S 200", 100, "Hatchery and Nursery Feed"),
  can("c2", "S 200", 650, "Logbook export"),
  can("c3", "S 200", 10, "Marine Fish Feed", "Planned"),
];
const reg = M.buildRegister(entries, exts, cancels, { periodDays: 365, asAt: "2026-01-01", cusdocs: [doc], feedmap: fmap });
const L = (k: string) => reg.lines.find((l) => l.key === k)!;

describe("fish feed sub groups and split lines", () => {
  it("names and item keys", () => {
    expect(M.fk("Hatchery Feed")).toBe(M.HNF);
    expect(M.mudLbl("Hatchery Feeds")).toBe(M.HNF);
    expect(M.mudLbl("Marine Fish Feeds")).toBe(M.MFF);
    expect(M.normItem("Fish feed Otohime C2 (1kg)")).toBe("Otohime C2");
    expect(M.lineKg({ product: "Stella B2 20 kg", qty: 3, unit: "bag" })).toBe(60);
  });
  it("splits a line whose invoice lines are of both sub groups, by kg, with duty shared", () => {
    expect(reg.splitKeys.get("S 200|INV|1")).toEqual(["S 200|INV|1~M", "S 200|INV|1~H"]);
    expect(L("S 200|INV|1~M")).toMatchObject({ qty: 600, prod: M.MFF, sub: M.MFF, dsus: 600, sup: "Feed Co", splitOf: "S 200|INV|1" });
    expect(L("S 200|INV|1~H")).toMatchObject({ qty: 400, prod: M.HNF, dsus: 400 });
    expect(L("S 200|INV|1~H").label).toMatch(/-H$/);
  });
  it("attributes postings: by their text, else marine first then the other part, completed before planned", () => {
    // c3 names Marine, so it takes 10 of the marine part first; c2 (no sub group in its text) fills the rest.
    expect(L("S 200|INV|1~M")).toMatchObject({ cqty: 590, pqty: 10 });
    expect(L("S 200|INV|1~H")).toMatchObject({ cqty: 160, pqty: 0 });
    expect(reg.calloc.get("c2")).toEqual([
      { key: "S 200|INV|1~M", q: 590 },
      { key: "S 200|INV|1~H", q: 60 },
    ]);
    const lineOf = new Map(reg.lines.map((l) => [l.key, l]));
    expect(M.canRows(cancels[1], lineOf, reg.calloc, reg.splitKeys).map((x) => [x.r.key, x.q])).toEqual([
      ["S 200|INV|1~M", 590],
      ["S 200|INV|1~H", 60],
    ]);
  });
  it("shares duty by quantity even when the invoice lines carry values", () => {
    // Hatchery 400 kg at USD 1,600, marine 600 kg at USD 1,400: duty 1,000 still shared 40% / 60% by kg.
    const valued = { ...doc, lines: [{ ...doc.lines[0], value: 1600 }, { ...doc.lines[1], value: 1400 }] };
    const r = M.buildRegister(entries, exts, [], { periodDays: 365, asAt: "2026-01-01", cusdocs: [valued], feedmap: fmap });
    const h = r.lines.find((l) => l.key === "S 200|INV|1~H")!;
    const m = r.lines.find((l) => l.key === "S 200|INV|1~M")!;
    expect([h.qty, m.qty]).toEqual([400, 600]);
    expect([h.dsus, m.dsus]).toEqual([400, 600]);
    expect(h.cval + m.cval).toBeCloseTo(1000, 6);
  });
  it("does not split a line whose invoice lines are all one sub group", () => {
    const one = { ...doc, lines: [doc.lines[0]] };
    const r = M.buildRegister(entries, exts, [], { periodDays: 365, asAt: "2026-01-01", cusdocs: [one], feedmap: fmap });
    expect(r.splitKeys.size).toBe(0);
    expect(r.lines.find((l) => l.key === "S 200|INV|1")).toMatchObject({ prod: M.HNF, ftype: M.HNF });
  });
});

describe("local purchases", () => {
  it("count as TIEP lines, show Local and fall due on their own expiry date", () => {
    expect(L("H 4069|INV|1")).toMatchObject({ tiep: true, label: "Local", due: "2025-06-30", overdue: true });
  });
});

describe("MUD: Annexure P01 packing and strict sub groups", () => {
  const st = {
    id: "STD", name: "STD", short: "STD", valid_from: null, valid_to: null, edible_kg: 1, fcr: 2, notes: null, source: null,
    yields: [{ product: "Barramundi portions", hs: "0304", yield: 0.4 }],
    materials: [],
    mud: [
      { label: "Hatchery Feed", hs: "2309 9010", uom: "kg", basis: "fish", per1000: 100, grp: "Fish Feed", kind: "Hatchery Feed", kw: "" },
      { label: "Cartons", hs: "48191000", uom: "Nos", basis: "boxes", per1000: 0, grp: "Packaging", kind: "", kw: "carton" },
    ],
    packing: [
      { product: "Barramundi portions", outputKg: 1000, items: [
        { material: "Carton", hs: "4819 1000", annualQty: 50 },
        { material: "PE bag", hs: "3923 2190", annualQty: 200 },
      ] },
    ],
  } as unknown as M.Standard;
  const calc = {
    lines: [{ status: "OK", tiep: "Barramundi portions", qty: 100, raw: 250, yield: 0.4, boxes: 10, std: "STD" }],
    tot: { qty: 100, raw: 250, mat: {}, boxes: 10, gross: 0 }, bad: 0, exc: 0, std: st,
  } as unknown as CalcInvoice;
  const m = mudCompute(calc, st, 0, [st]);

  it("claims packing per HS from P01 and drops the boxes line", () => {
    expect(m.claims.map((c) => [c.label, c.basis, c.req])).toEqual([
      [M.HNF, "fish", 25],
      ["Packing: cartons & boxes", "packing", 5],
      ["Packing: polyethylene bags & sheets", "packing", 20],
    ]);
  });
  it("feed claims take only lines of their sub group; packing claims match by HS, zero duty allowed", () => {
    const hnf = m.claims[0] as Claim;
    expect(mudCands(hnf, reg.lines, new Map(), "2025-12-31").fifo.map((x) => x.line.key)).toEqual(["S 200|INV|1~H"]);
    const cartons = m.claims[1] as Claim;
    expect(mudCands(cartons, reg.lines, new Map(), "2025-12-31").fifo.map((x) => x.line.key)).toEqual(["S 300|INV|1"]);
  });
});

describe('Settings: Annexure P01 pasted from Excel', () => {
  const products = ['Skin On Fillets', 'Butterfly Cut'];
  const T = (...r: (string | number)[]) => r.join('\t');
  const text = [
    T('Exported product', 'Specification', 'Packing material', 'Size', 'UOM', 'Conversion', 'HS code', 'Annual qty (Nos)', 'Unit price', 'Output kg'),
    T('skin on fillets', '10 kg carton', 'Master carton', '60x40', 'Nos', '1', '4819 1000', '1,000', '150', '10,000'),
    T('Skin On Fillets', '10 kg carton', 'PE bag', '', 'Nos', '', '3923 2190', '5000', '', ''),
    T('Butterfly Cut', 'Bulk', 'Carton', '', 'Nos', '', '4819 1000', '400', '', '2000'),
  ].join('\n');

  it('groups rows into specifications and gives pieces per kg of product', () => {
    const r = M.pkParse(text, products);
    expect(r.errors).toEqual([]);
    expect(r.packing.map((p) => [p.product, p.name, p.outputKg, p.items.length])).toEqual([
      ['Skin On Fillets', '10 kg carton', 10000, 2],
      ['Butterfly Cut', 'Bulk', 2000, 1],
    ]);
    expect(r.packing[0].items[0]).toMatchObject({ annualQty: 1000, unitPrice: 150, value: 150000 });
    const st = { packing: r.packing } as unknown as M.Standard;
    expect(M.pkRates(st)!.rates[M.normP('Skin On Fillets')]).toEqual({ '4819 1000': 0.1, '3923 2190': 0.5 });
  });
  it('rejects products that are not in the standard and specifications without output kg', () => {
    const r = M.pkParse([T('Gilled and Gutted', '', 'Carton', '', '', '', '4819 1000', 10, '', 100), T('Butterfly Cut', '', 'Carton', '', '', '', '4819 1000', 10, '', '')].join('\n'), products);
    expect(r.errors).toEqual(['Row 1: "Gilled and Gutted" is not a sales product of this standard', 'Butterfly Cut: no output kg']);
  });
});

describe('MUD packing: local purchases (H-series) by FIFO date', () => {
  const E2 = [
    E({ cusdec_no: 'S 300', cusdec_date: '2025-01-10', hs_code: '48191000', description: 'CARTONS', uom: 'NOS', quantity: 500, cid_amount: 0, cid_code: '0' }),
    E({ cusdec_no: 'H 19502', cusdec_date: '2024-11-19', hs_code: '48191000', description: 'Cartons (local purchase)', uom: 'NOS', quantity: 3, cid_amount: 0, cid_code: '0' }),
    E({ cusdec_no: 'H 19998', cusdec_date: '2025-12-24', hs_code: '48191000', description: 'Cartons (local purchase)', uom: 'NOS', quantity: 100, cid_amount: 0, cid_code: '0' }),
  ];
  const X2 = [
    ext('S 300', { grp: 'Packaging' }),
    ext('H 19502', { grp: 'Packaging', line_id: 'Local', ex_date: '2026-11-18' }),
    ext('H 19998', { grp: 'Packaging', line_id: 'Local', ex_date: '2026-12-23' }),
  ];
  const r2 = M.buildRegister(E2, X2, [], { periodDays: 365, asAt: '2026-01-01' });
  const cartons = { label: 'Packing: cartons & boxes', hs: '4819 1000', uom: 'Nos', grp: 'Packaging', kind: '', kw: '', basis: 'packing', per1000: 0, exact: 5, req: 5 } as Claim;
  it('offers import and local lines of the HS together, oldest first, up to the invoice date', () => {
    expect(mudCands(cartons, r2.lines, new Map(), '2025-12-31').fifo.map((x) => [x.line.cusdec, x.avail])).toEqual([
      ['H 19502', 3],
      ['S 300', 500],
      ['H 19998', 100],
    ]);
    // a local purchase dated after the invoice is not proposed
    expect(mudCands(cartons, r2.lines, new Map(), '2025-06-30').fifo.map((x) => x.line.cusdec)).toEqual(['H 19502', 'S 300']);
  });
});

describe("MUD lines take HS, unit and rate from the TIEP approval (FF01/FF02)", () => {
  const B = 2124000;
  const mat = (mat: string, grp: string, hs: string, uom: string, annual: number, sub = ""): M.StdMaterial =>
    ({ mat, stage: "Hatchery", hs, uom, grp, sub, annual, perKg: annual / B });
  // TIEP Approval 2025/26, Annexure FF01 (annual quantities) and FF02 (marine feed at FCR 2).
  const materials = [
    mat("RotiGrow", "Microalgae", "1212 2900 / 1302 1990", "L", 1050),
    mat("ChlorAmx (Chloramex)", "Chemicals", "3402 9090", "Kg", 132),
    mat("Artemia Enrichment", "Enrichment", "2937 9000", "L", 45),
    mat("Artemia", "Artemia", "2309 9020", "Kg", 230),
    mat("Feed 0.50mm", "Fish Feed", "2309 9010", "Kg", 7500, "hatchery"),
    mat("Feed 1.50mm", "Fish Feed", "2309 9010", "Kg", 43200, "hatchery"),
    mat("Feed 2.00mm", "Fish Feed", "2309 9010", "Kg", 27600, "hatchery"),
    mat("Feed 3.00mm", "Fish Feed", "2309 9010", "Kg", 126000, "hatchery"),
    mat("Marine Fish Feed (grow-out, FCR 2)", "Fish Feed", "2309 9010", "Kg", 4248000, "marine"),
  ];
  const st = { fcr: 2, materials, mud: [] } as unknown as M.Standard;
  const by = (q: M.StdMud[], l: string) => q.find((x) => x.label === l)!;

  it("default lines claim the approval's HS codes, units and rates", () => {
    const q = M.stdMud(st);
    expect(by(q, "Chloramx")).toMatchObject({ hs: "3402 9090", uom: "Kg" });
    expect(by(q, "Chloramx").per1000).toBeCloseTo((132 / B) * 1000, 9);
    expect(by(q, "Rotigrow")).toMatchObject({ hs: "1212 2900 / 1302 1990", uom: "L" });
    expect(by(q, "Artemia")).toMatchObject({ hs: "2309 9020", uom: "Kg" });
    expect(by(q, "Artemia Enrichment")).toMatchObject({ hs: "2937 9000", uom: "L" });
    expect(by(q, M.HNF).per1000).toBeCloseTo(((7500 + 43200 + 27600 + 126000) / B) * 1000, 9);
    expect(by(q, "Marine Fish Feeds")).toMatchObject({ hs: "2309 9010", per1000: 2000 });
  });

  it("a saved MUD line with an old HS code is corrected from the approval; an unbacked line is kept", () => {
    const saved: M.StdMud[] = [
      { label: "Chloramx", hs: "29055900", uom: "kg", basis: "fish", per1000: 0.01, grp: "Chemicals", kind: "", kw: "" },
      { label: "Hormones", hs: "3002 9000", uom: "mg", basis: "fish", per1000: 0.14, grp: "", kind: "", kw: "" },
    ];
    const q = M.stdMud({ ...st, mud: saved });
    expect(by(q, "Chloramx")).toMatchObject({ hs: "3402 9090", uom: "Kg" });
    expect(by(q, "Hormones")).toEqual(saved[1]);
  });
});
