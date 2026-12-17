/**
 * TIEP logic, ported from the TIEP Import Register app (same rules, same names where it helps to compare).
 * Pure functions: no DOM, no storage, so they run in the browser and in unit tests.
 *
 * An import line is an import customs entry (CusDec item) of the Import Register plus its TIEP fields
 * (tiep_import_ext). Its balance comes from the cancellation postings (tiep_cancellations) on the same key.
 */
import type { CustomsEntry } from "../types";

export const GROUPS = [
  "Fish Feed",
  "Broodstock Feed",
  "Microalgae",
  "Artemia",
  "Enrichment",
  "Chemicals",
  "Packaging",
  "Fingerlings",
  "Returned Fish",
  "Equipment & Spares",
] as const;
export type Group = (typeof GROUPS)[number];

/** Hatchery and Nursery Feed (was "Hatchery Feed"; the old value is read as this one). */
export const HNF = "Hatchery and Nursery Feed";
export const MFF = "Marine Fish Feed";
export const FEED_TYPES = [MFF, HNF] as const;
export const PRODUCTS = [
  MFF,
  HNF,
  "Broodstock Feed",
  "Microalgae",
  "Artemia",
  "Enrichment",
  "Chemicals",
  "Packaging",
  "Fingerlings",
  "Returned Fish",
  "Equipment & Spares",
];

export const CATEGORY: Record<Group, string> = {
  "Fish Feed": "Raw Material",
  "Broodstock Feed": "Raw Material",
  Microalgae: "Raw Material",
  Artemia: "Raw Material",
  Enrichment: "Raw Material",
  Chemicals: "Consumable",
  Packaging: "Consumable",
  Fingerlings: "Raw Material",
  "Returned Fish": "Re-export goods",
  "Equipment & Spares": "Capital Goods / Spares",
};

/** Shown for a line whose material group is not set yet. */
export const NO_GROUP = "Not classified";

export const STATUSES = [
  "Open",
  "Partly planned",
  "Fully planned",
  "Partially cancelled",
  "Fully cancelled",
  "Over-planned",
  "Over-cancelled",
  "Details pending",
  "Not applicable",
] as const;
export type LineStatus = (typeof STATUSES)[number];

export type Req = "Yes" | "Confirm" | "No";

// ---- Rows as held -----------------------------------------------------------------------------------------

export interface ImportExt {
  id: string;
  company_id: string;
  cusdec_no: string;
  invoice_no: string;
  item_no: number;
  grp: Group | null;
  ftype: string | null;
  req: Req;
  pending: boolean;
  duty_total: number | null;
  remarks: string | null;
  legacy_id: string | null;
  /** "Local" for local purchases (H-series), migration 0031. */
  line_id?: string | null;
  /** Expiry per the listing: the line's due date instead of import date + period. */
  ex_date?: string | null;
  list_bal_qty?: number | null;
  list_liability?: number | null;
  src?: string | null;
}

/** A line of a supplier invoice under a CusDec. */
export interface CusdocLine {
  product: string;
  qty: number;
  unit: string;
  /** Line amount in the invoice currency (FOB / invoice value), when read or typed. */
  value?: number;
  note?: string;
  /** Sub group chosen for this line only (fish feed). */
  sg?: string;
  /** Import line (key) the invoice line belongs to, when set by hand. */
  regKey?: string;
}

/** Supplier invoice(s) under one CusDec (tiep_cusdocs). */
export interface Cusdoc {
  id: string;
  company_id: string;
  cusdec: string;
  year: number | null;
  reg_keys: string[];
  supplier: string | null;
  inv_no: string | null;
  inv_date: string | null;
  imp_ref: string | null;
  hs: string | null;
  lines: CusdocLine[];
  total_kg: number | null;
  total_unit: string | null;
  status: "match" | "check" | "missing" | null;
  check: string | null;
  files: { path: string; name: string; size?: number; at?: string; src?: string }[];
  src: string | null;
}

/** Fish feed item -> sub group (tiep_feedmap). */
export interface FeedMap {
  id: string;
  company_id: string;
  key: string;
  item: string;
  supplier: string;
  sg: string;
}

export interface Cancellation {
  id: string;
  company_id: string;
  ref: string;
  seq: number;
  type: "export" | "local";
  status: "Completed" | "Planned";
  posting_date: string | null;
  exp_inv: string | null;
  exp_cusdec: string | null;
  product: string | null;
  exp_qty: number | null;
  ratio: number | null;
  ratio_text: string | null;
  remarks: string | null;
  mode: string | null;
  cusdec_no: string;
  invoice_no: string;
  item_no: number;
  grp: string | null;
  uom: string | null;
  qty: number;
  item: string | null;
  batch_id: string | null;
  cancel_cusdec: string | null;
  cancel_date: string | null;
  hs: string | null;
  duty: number | null;
  value_usd: number | null;
  source: "manual" | "mud" | "logbook" | "plan";
  sales_invoice_id: string | null;
  legacy_id: string | null;
  posted_by: string | null;
  posted_at: string;
}

export interface Batch {
  id: string;
  company_id: string;
  name: string;
  ref: string;
  start_date: string | null;
  end_date: string | null;
  sold_qty: number | null;
  duty_amount: number | null;
  status: "Pending duty payment" | "Duty paid";
  cancel_cusdec: string | null;
  cancel_date: string | null;
  notes: string | null;
}

export interface StdYield {
  product: string;
  hs: string;
  yield: number;
}
export interface StdMaterial {
  mat: string;
  stage: string;
  hs: string;
  uom: string;
  grp: string;
  sub: string;
  annual: number;
  perKg: number;
}
export interface StdPackItem {
  material: string;
  size?: string;
  uom?: string;
  conversion?: string | number;
  hs: string;
  annualQty: number;
  unitPrice?: number;
  value?: number;
}
/** A packing specification of Annexure P01. */
export interface StdPacking {
  spec?: string;
  ffItem?: string;
  product: string;
  name?: string;
  outputKg: number;
  items: StdPackItem[];
}
export interface StdMud {
  label: string;
  hs: string;
  uom: string;
  basis: "fish" | "boxes" | "packing";
  per1000: number;
  grp: string;
  kind: string;
  kw: string;
}
export interface Standard {
  id: string;
  company_id: string;
  name: string;
  short: string | null;
  valid_from: string | null;
  valid_to: string | null;
  edible_kg: number;
  fcr: number;
  notes: string | null;
  source: string | null;
  yields: StdYield[];
  materials: StdMaterial[];
  mud: StdMud[];
  /** Annexure P01 packing (migration 0031). */
  packing?: StdPacking[];
  packing_totals?: unknown;
  packing_source?: string | null;
}

export interface SkuItem {
  id: string;
  company_id: string;
  code: string | null;
  item: string;
  tiep: string | null;
  alt: Record<string, string>;
  /** {standard id: Annexure P01 specification number}: the packing heading the item is exported under. */
  pack?: Record<string, string> | null;
  status: "confident" | "review" | "none";
  notes: string | null;
  src: string | null;
  confirmed: boolean;
}

export interface TiepSettings {
  company_id: string;
  period_days: number;
  as_at: string | null;
  guarantee: number | null;
}

// ---- Helpers ------------------------------------------------------------------------------------------------

const num = (v: unknown): number => {
  const x = Number(v);
  return isFinite(x) ? x : 0;
};
export const r4 = (x: number) => Math.round(x * 1e4) / 1e4;

/** Key of an import line: CusDec no., invoice no., item no. (unique in the Import Register). */
export const lineKey = (cusdec: string, invoice: string | null | undefined, item: number | null | undefined) =>
  `${cusdec}|${invoice ?? ""}|${item ?? 1}`;

export const todayISO = (): string => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
/** Day number of an ISO date (days since 1970-01-01, UTC). */
export const dnum = (iso: string | null | undefined): number => {
  if (!iso) return NaN;
  const [y, m, d] = iso.split("-").map(Number);
  return Date.UTC(y, m - 1, d) / 864e5;
};
export const isoFromNum = (n: number): string => new Date(n * 864e5).toISOString().slice(0, 10);
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const fdate = (iso: string | null | undefined): string => {
  if (!iso) return "";
  const [y, m, d] = iso.split("-");
  return `${d} ${MON[+m - 1]} ${y}`;
};

/** Financial year (April to March) of a date: "FY 2025/26". */
export function fyOf(iso: string | null | undefined): string {
  if (!iso) return "";
  const y0 = +iso.slice(0, 4);
  const m = +iso.slice(5, 7);
  const y = m >= 4 ? y0 : y0 - 1;
  return `FY ${y}/${String(y + 1).slice(-2)}`;
}

/** The CusDec date of a customs entry as ISO. guessed: only the month was known, so the 1st is used. */
export function entryDate(e: Pick<CustomsEntry, "cusdec_date" | "cusdec_month">): { date: string | null; guessed: boolean } {
  const d = (e.cusdec_date ?? "").trim();
  let m = d.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return { date: `${m[1]}-${m[2]}-${m[3]}`, guessed: false };
  m = d.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})/);
  if (m) return { date: `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`, guessed: false };
  const mm = (e.cusdec_month ?? "").trim().match(/^([A-Za-z]{3})[a-z]*[\s-]+(\d{4})$/);
  if (mm) {
    const i = MON.findIndex((x) => x.toLowerCase() === mm[1].toLowerCase());
    if (i >= 0) return { date: `${mm[2]}-${String(i + 1).padStart(2, "0")}-01`, guessed: true };
  }
  return { date: null, guessed: false };
}

/** A feed type as held: "Hatchery Feed" (old name) is read as Hatchery and Nursery Feed. */
export const fk = (v: string | null | undefined): string => (/^hatchery feed$/i.test(String(v ?? "").trim()) ? HNF : String(v ?? ""));
const isFeedType = (v: string) => (FEED_TYPES as readonly string[]).includes(v);

/** MUD claim label: the two feed labels in their current names; other labels unchanged. */
export function mudLbl(l: string | null | undefined): string {
  const t = String(l ?? "").trim();
  return /^hatchery( and nursery)? feeds?$/i.test(t) ? HNF : /^marine fish feeds?$/i.test(t) ? MFF : String(l ?? "");
}
export const sameLbl = (a: string | null | undefined, b: string | null | undefined) => mudLbl(a) === mudLbl(b);

/** Stage name as shown ("Hatchery" is now "Hatchery and Nursery"). */
export const stg = (v: string | null | undefined) => (v === "Hatchery" ? "Hatchery and Nursery" : (v ?? ""));

/** Product of a line: its group, with fish feed split into marine and hatchery and nursery feed. */
export function prodOf(grp: string, ftype: string | null | undefined, desc: string | null | undefined): string {
  if (grp !== "Fish Feed") return grp;
  const ft = fk(ftype);
  if (isFeedType(ft)) return ft;
  return /HATCHERY/i.test(desc ?? "") ? HNF : MFF;
}

/** Sub group of a standard's material: fish feed grow-out is marine, other fish feed hatchery and nursery. */
export function stdSub(m: Pick<StdMaterial, "grp" | "sub" | "stage" | "mat"> | null | undefined): string {
  if (!m || !m.grp) return "—";
  if (m.grp !== "Fish Feed") return m.grp;
  return m.sub === "marine" || m.stage === "Grow-out" || /marine|grow-?out/i.test(m.mat || "") ? MFF : HNF;
}

// ---- Invoices under CusDecs and the fish feed item map -----------------------------------------------------

/** Fish feed item name as grouped on the item map ("Fish feed" and the bag size left out). */
export function normItem(p: string | null | undefined): string {
  let t = String(p ?? "").replace(/\s+/g, " ").trim();
  t = t.replace(/^fish feed\s+/i, "").replace(/\s*\((hatchery|marine)( fish)? feed\)\s*$/i, "");
  const m = /^otohime\s+([a-z]\d)\b/i.exec(t);
  if (m) t = "Otohime " + m[1].toUpperCase();
  return t.trim();
}

/** Key of an item on the fish feed item map. */
export const fmKey = (sup: string | null | undefined, item: string | null | undefined) =>
  "FM-" +
  (String(sup ?? "") + "-" + String(item ?? ""))
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 140);

/** Kg of an invoice line: bags, tubs … of "n kg" count as n kg each. */
export function lineKg(l: Pick<CusdocLine, "qty" | "unit" | "product">): number {
  const q = num(l.qty);
  const u = String(l.unit ?? "").toLowerCase();
  if (["bag", "tub", "bucket", "case", "can", "bottle", "jar"].includes(u)) {
    const m = /(\d+(?:\.\d+)?)\s*kg/i.exec(l.product ?? "");
    if (m) return q * num(m[1]);
  }
  return q;
}

/** What the cusdoc helpers need of an import line. */
interface RegRef {
  key: string;
  cusdec: string;
  date: string | null;
  item: number;
  qty: number;
  grp: string;
  ftype: string | null;
  desc: string;
}

/** Index of the cusdocs: by import line key, and by CusDec no. (for CusDecs whose lines were not linked). */
export interface CusdocIndex {
  byKey: Map<string, Cusdoc>;
  byCd: Map<string, Cusdoc[]>;
  feed: Map<string, FeedMap>;
}
export function cusdocIndex(docs: Cusdoc[], feedmap: FeedMap[] = []): CusdocIndex {
  const byKey = new Map<string, Cusdoc>();
  const byCd = new Map<string, Cusdoc[]>();
  for (const d of docs) {
    for (const k of d.reg_keys ?? []) byKey.set(k, d);
    const c = normP(d.cusdec);
    byCd.set(c, [...(byCd.get(c) ?? []), d]);
  }
  return { byKey, byCd, feed: new Map(feedmap.map((f) => [f.key, f])) };
}

/** The cusdoc of an import line (key of the line, or of the line it was split from). */
export function cdFor(ix: CusdocIndex, r: { key: string; splitOf?: string | null; cusdec: string; date: string | null }): Cusdoc | null {
  const a = ix.byKey.get(r.splitOf || r.key);
  if (a) return a;
  const y = (r.date ?? "").slice(0, 4);
  return (ix.byCd.get(normP(r.cusdec)) ?? []).find((d) => String(d.year ?? "") === y) ?? null;
}

/**
 * Invoice lines of a cusdoc per import line: an explicit regKey wins; else, with one import line, all of them;
 * else greedily in item order, each import line taking lines until its quantity is reached (the last takes the rest).
 */
export function cdAssign(d: Cusdoc, regOf: (key: string) => RegRef | undefined): Record<string, number[]> {
  const L = d.lines ?? [];
  const out: Record<string, number[]> = {};
  const regs = (d.reg_keys ?? [])
    .map((k) => regOf(k))
    .filter((r): r is RegRef => !!r)
    .sort((a, b) => a.item - b.item || a.key.localeCompare(b.key));
  if (L.some((l) => l.regKey)) {
    L.forEach((l, i) => {
      const k = l.regKey || regs[0]?.key;
      if (k) (out[k] ??= []).push(i);
    });
    return out;
  }
  if (regs.length <= 1) {
    if (regs[0]) out[regs[0].key] = L.map((_, i) => i);
    return out;
  }
  let i = 0;
  regs.forEach((r, ri) => {
    out[r.key] = [];
    if (ri === regs.length - 1) {
      while (i < L.length) out[r.key].push(i++);
      return;
    }
    let s = 0;
    while (i < L.length && s < r.qty - 0.001) {
      s += lineKg(L[i]);
      out[r.key].push(i++);
    }
  });
  return out;
}

/** Sub group of a fish feed item on the item map, "" when not mapped. */
export function fmSg(ix: CusdocIndex, d: Cusdoc | null, l: CusdocLine | null | undefined): string {
  const x = ix.feed.get(fmKey(d?.supplier, normItem(l?.product)));
  const v = fk(x?.sg);
  return isFeedType(v) ? v : "";
}

/** Sub group of an invoice line: its own choice, else the item map; "" for neither (the import line's default). */
export function lineSg(ix: CusdocIndex, d: Cusdoc | null, l: CusdocLine | null | undefined): string {
  const v = fk(l?.sg);
  return isFeedType(v) ? v : fmSg(ix, d, l);
}

/** Kg per sub group of a fish feed import line's invoice lines, or null when none of them has a sub group. */
export function feedMix(ix: CusdocIndex, r: RegRef, regOf: (key: string) => RegRef | undefined): Record<string, number> | null {
  if (r.grp !== "Fish Feed") return null;
  const d = cdFor(ix, r);
  if (!d) return null;
  const idx = cdAssign(d, regOf)[r.key] ?? [];
  if (!idx.length || !idx.some((i) => lineSg(ix, d, d.lines[i]))) return null;
  const def = prodOf(r.grp, r.ftype, r.desc);
  const m: Record<string, number> = {};
  for (const i of idx) {
    const k = lineSg(ix, d, d.lines[i]) || def;
    m[k] = (m[k] ?? 0) + lineKg(d.lines[i]);
  }
  return m;
}

// ---- Annexure P01 packing ----------------------------------------------------------------------------------

/** Packing HS codes claimed on the MUD, in form order, with their labels. */
export const PK_HS: [string, string][] = [
  ["4819 1000", "Packing: cartons & boxes"],
  ["3923 2190", "Packing: polyethylene bags & sheets"],
  ["3923 2990", "Packing: other plastic bags & pouches"],
  ["3921 9096", "Packing: printed film bags"],
  ["3926 9090", "Packing: styrofoam boxes"],
  ["7607 1190", "Packing: aluminium foil"],
  ["3919 9010", "Packing: labels & stickers"],
];
/** HS code digits only (8). */
export const hsD = (v: unknown) => String(v ?? "").replace(/\D/g, "").slice(0, 8);
export const pkLabel = (hs: string) => PK_HS.find((x) => hsD(x[0]) === hsD(hs))?.[1] ?? "Packing: HS " + hs;
export const pkHsOrder = (hs: string) => {
  const i = PK_HS.findIndex((x) => hsD(x[0]) === hsD(hs));
  return i < 0 ? 99 : i;
};

/**
 * A "Top" packing line of a specification that also has a "Bottom" line: the lid of a two-piece carton. Top and
 * bottom are one box, so only the bottom is claimed; the top stays in the approval as listed but adds nothing to the rates.
 */
export function pkIsLid(sp: StdPacking, it: StdPackItem): boolean {
  const top = /\btop\b/i;
  const bottom = /\bbottom\b/i;
  return top.test(it.material ?? "") && !bottom.test(it.material ?? "") && (sp.items ?? []).some((o) => o !== it && bottom.test(o.material ?? ""));
}

const pkCache = new WeakMap<object, { rates: Record<string, Record<string, number>>; kg: Record<string, number> }>();
/**
 * Pieces of each packing HS per kg of exported product, per product (normP): Σ annual qty ÷ Σ approved output kg
 * over the product's P01 specifications. Null when the standard has no packing.
 */
export function pkRates(st: Standard | null | undefined) {
  if (!st || !Array.isArray(st.packing) || !st.packing.length) return null;
  const c = pkCache.get(st);
  if (c) return c;
  const out: Record<string, Record<string, number>> = {};
  const kg: Record<string, number> = {};
  for (const sp of st.packing) {
    const k = normP(sp.product);
    if (!k) continue;
    kg[k] = (kg[k] ?? 0) + num(sp.outputKg);
    const o = (out[k] ??= {});
    for (const it of sp.items ?? []) {
      if (pkIsLid(sp, it)) continue; // lid and box are one carton: only the bottom is claimed
      const h = it.hs || "";
      o[h] = (o[h] ?? 0) + num(it.annualQty);
    }
  }
  for (const k in out) for (const h in out[k]) out[k][h] = kg[k] > 0 ? out[k][h] / kg[k] : 0;
  const r = { rates: out, kg };
  pkCache.set(st, r);
  return r;
}
/** One Annexure P01 specification as a packing heading, as the approval and the Item Master sheet show it. */
export interface PkHeading {
  /** Specification number ("12", "02"): the key a system item stores in `pack`. */
  no: string;
  /** Specification name without its number: "Center Cut (170g/190g)". */
  heading: string;
  /** Sales product it packs, and that product's number in section 1 ("07"), or "" when it is not one. */
  product: string;
  item: string;
  /** Kg of product per carton, from the conversion ("5kg:1" → "5"), or "". */
  kg: string;
  /** "12 | Center Cut (170g/190g) (Item 07) | 5kg" */
  label: string;
  spec: StdPacking;
}

/** The packing headings of a standard, in Annexure P01 order. */
export function pkHeadings(st: Standard | null | undefined): PkHeading[] {
  const lead = /^\s*(\d+)\s*[.)]\s*/;
  return (st?.packing ?? []).map((sp, i) => {
    const title = sp.name || sp.spec || sp.product;
    const m = lead.exec(title) ?? lead.exec(sp.spec ?? "");
    const no = m?.[1] ?? (sp.spec && sp.spec.length <= 4 ? sp.spec : String(i + 1));
    const heading = title.replace(lead, "");
    const yi = st!.yields.findIndex((y) => normP(y.product) === normP(sp.product));
    const item = yi >= 0 ? String(yi + 1).padStart(2, "0") : "";
    const kg = (sp.items ?? []).map((it) => /^\s*([\d.]+)\s*kg/i.exec(String(it.conversion ?? ""))?.[1]).find(Boolean) ?? "";
    const label = [no, heading + (item ? ` (Item ${item})` : ""), kg ? kg + "kg" : ""].filter(Boolean).join(" | ");
    return { no, heading, product: sp.product, item, kg, label, spec: sp };
  });
}

/**
 * Pieces of a packing material per kg of exported product under its heading: pieces ÷ carton kg from the conversion
 * ("5kg:25" → 5), as the Export Consumption sheet works it out; without a readable conversion, annual qty ÷ output kg.
 */
export function pkPerKg(sp: StdPacking, it: StdPackItem): number {
  const m = /([\d.]+)\s*kg\s*:\s*([\d.]+)/i.exec(String(it.conversion ?? ""));
  if (m && Number(m[1]) > 0) return Number(m[2]) / Number(m[1]);
  return num(sp.outputKg) > 0 ? num(it.annualQty) / num(sp.outputKg) : 0;
}

/** The packing heading a system item uses under a standard: by its stored number, else by the number a label starts with. */
export function pkHeadingOf(st: Standard | null | undefined, key: string | null | undefined): PkHeading | undefined {
  const k = String(key ?? "").split("|")[0].trim();
  if (!k) return undefined;
  const hs = pkHeadings(st);
  return hs.find((h) => h.no === k) ?? (/^\d+$/.test(k) ? hs.find((h) => /^\d+$/.test(h.no) && Number(h.no) === Number(k)) : undefined);
}

/** Column order of the P01 rows pasted into Settings › Conversion Standards (one row per packing material). */
export const PK_PASTE_COLS = [
  "Exported product",
  "Specification",
  "Packing material",
  "Size",
  "UOM",
  "Conversion",
  "HS code",
  "Annual qty (Nos)",
  "Unit price",
  "Output kg",
] as const;

/**
 * Annexure P01 rows pasted from a spreadsheet (tab separated, in PK_PASTE_COLS order). Rows of the same product and
 * specification form one specification; its output kg is the first one given. The product must be one of
 * `products` (the standard's sales products), matched loosely. A header row is skipped.
 */
export function pkParse(text: string, products: string[]): { packing: StdPacking[]; errors: string[] } {
  const errors: string[] = [];
  const specs = new Map<string, StdPacking>();
  const n = (v: string | undefined) => {
    const s = String(v ?? "").replace(/[,\s]/g, "");
    return s === "" ? NaN : Number(s);
  };
  String(text ?? "")
    .split(/\r?\n/)
    .forEach((raw, i) => {
      if (!raw.trim()) return;
      const c = raw.split("\t").map((v) => v.trim());
      const [prod, spec, material, size, uom, conversion, hs, qty, price, out] = c;
      if (i === 0 && isNaN(n(qty))) return; // header row
      const row = `Row ${i + 1}`;
      const product = products.find((p) => normP(p) === normP(prod));
      if (!product) return void errors.push(`${row}: "${prod || "(blank)"}" is not a sales product of this standard`);
      if (!hsD(hs)) return void errors.push(`${row}: no HS code`);
      const q = n(qty);
      if (!(q > 0)) return void errors.push(`${row}: annual qty must be a number above 0`);
      const key = normP(product) + "|" + (spec || "");
      const sp = specs.get(key) ?? { spec: spec || "", ffItem: "", product, name: spec || product, outputKg: 0, items: [] };
      if (!sp.outputKg && n(out) > 0) sp.outputKg = n(out);
      const up = n(price);
      sp.items.push({
        material: material || pkLabel(hs).replace(/^Packing: /, ""),
        size: size || "",
        uom: uom || "Nos",
        conversion: conversion || "",
        hs,
        annualQty: q,
        unitPrice: up > 0 ? up : undefined,
        value: up > 0 ? Math.round(q * up * 100) / 100 : undefined,
      });
      specs.set(key, sp);
    });
  const packing = [...specs.values()];
  for (const sp of packing) if (!(sp.outputKg > 0)) errors.push(`${sp.product}${sp.spec ? ` (${sp.spec})` : ""}: no output kg`);
  return { packing, errors };
}

export const grpOfProd = (p: string) => ((FEED_TYPES as readonly string[]).includes(p) ? "Fish Feed" : p);

/** Default "cancellation required" of a line without TIEP fields: duty-paid (not S) no, spares confirm, else yes. */
export function defaultReq(cusdec: string, grp: string | null | undefined): Req {
  if (!cusdec.trim().toUpperCase().startsWith("S")) return "No";
  return grp === "Equipment & Spares" ? "Confirm" : "Yes";
}

/**
 * Material group for lines without TIEP fields: the group most used by classified lines with the same HS code
 * (a new CusDec of a regular material then lands in its usual group without anyone setting it).
 */
export function groupByHs(entries: CustomsEntry[], exts: Map<string, ImportExt>): Map<string, Group> {
  const count = new Map<string, Map<Group, number>>();
  for (const e of entries) {
    const x = exts.get(lineKey(e.cusdec_no, e.invoice_no, e.item_no));
    if (!x?.grp || !e.hs_code) continue;
    const hs = e.hs_code.replace(/\D/g, "");
    const m = count.get(hs) ?? new Map<Group, number>();
    m.set(x.grp, (m.get(x.grp) ?? 0) + 1);
    count.set(hs, m);
  }
  const out = new Map<string, Group>();
  for (const [hs, m] of count) out.set(hs, [...m.entries()].sort((a, b) => b[1] - a[1])[0][0]);
  return out;
}

// ---- Import lines -------------------------------------------------------------------------------------------

export interface TiepLine {
  /** Line key: CusDec|invoice|item, with "~M" / "~H" for the two parts of a split fish feed line. */
  key: string;
  /** IMP-0001 for lines from the TIEP app, else CusDec · item. */
  id: string;
  /** As shown in the Line ID column: "Local" for local purchases, "<id>-M" / "-H" for split parts, else the id. */
  label: string;
  /** "Local" for local purchases (H-series), else "". */
  lineId: string;
  /** Key of the line this part was split from (fish feed of both sub groups), else null. */
  splitOf: string | null;
  /** Share of the line this part carries (by kg on the invoice). */
  splitShare: number | null;
  cusdec: string;
  inv: string;
  item: number;
  date: string | null;
  dateGuessed: boolean;
  hs: string;
  desc: string;
  /** Supplier: the register's, else the invoice's under the CusDec. */
  sup: string;
  /** Material group; "" when not classified. */
  grp: Group | "";
  /** The group was taken from other lines with the same HS code, not set on this line. */
  grpGuessed: boolean;
  ftype: string | null;
  prod: string;
  /** Sub group: the fish feed type for fish feed, else the group. */
  sub: string;
  cat: string;
  uom: string;
  qty: number;
  cur: string;
  rate: number;
  invfc: number;
  cval: number;
  cid: number;
  cidc: string;
  pal: number;
  palc: string;
  sscl: number;
  ssclc: string;
  vatv: number;
  vat: number;
  vatc: string;
  vatt: string;
  file: string;
  rem: string;
  req: Req;
  pending: boolean;
  dutyTotal: number | null;
  hasExt: boolean;
  /** Expiry per the listing (local purchases): the due date. */
  exDate: string | null;
  // Derived
  cqty: number;
  pqty: number;
  xqty: number;
  dsus: number;
  vdef: number;
  tsus: number;
  bal: number | null;
  left: number | null;
  pct: number | null;
  osv: number;
  osd: number;
  dn: number;
  due: string | null;
  days: number | null;
  status: LineStatus;
  overdue: boolean;
  tiep: boolean;
  ek: string;
  fy: string;
  month: string;
  fifo: number | null;
}

/** Duties suspended per the CusDec codes: components coded 0; else the logbook's one duty total. */
function dutiesSuspended(cidc: string, palc: string, ssclc: string, cid: number, pal: number, sscl: number, dutyTotal: number | null) {
  const coded = cidc === "0" || palc === "0" || ssclc === "0";
  if (!coded && dutyTotal != null) return dutyTotal;
  return (cidc === "0" ? cid : 0) + (palc === "0" ? pal : 0) + (ssclc === "0" ? sscl : 0);
}

/** An import line before balances: register entry plus TIEP fields (a split part carries its share). */
type BaseLine = Omit<
  TiepLine,
  | "cqty" | "pqty" | "xqty" | "dsus" | "vdef" | "tsus" | "bal" | "left" | "pct" | "osv" | "osd" | "dn" | "due" | "days"
  | "status" | "overdue" | "fifo" | "prod" | "sub" | "cat" | "label"
>;

/** Share of a cancellation posting per line key (for postings on a split line, the part(s) it went to). */
export type CancelAlloc = Map<string, { key: string; q: number }[]>;

export interface RegisterOpts {
  periodDays: number;
  asAt: string;
  xqty?: Map<string, number>;
  cusdocs?: Cusdoc[];
  feedmap?: FeedMap[];
}

/**
 * The import lines with their balances and status, oldest first, with FIFO numbers within each material
 * group. A fish feed line whose invoice lines are of both sub groups is split into two parts (keys "~M" and "~H",
 * quantity and duties shared by kg); postings on it go to the part their text names ("hatch" / "marine"), the
 * rest fill the marine part first, then the other, completed before planned. `calloc` records where each
 * posting on a split line went. `xqty` (FIFO proposals for invoices without a saved MUD) is added when known.
 */
export function buildRegister(entries: CustomsEntry[], exts: ImportExt[], cancels: Cancellation[], opts: RegisterOpts) {
  const extBy = new Map(exts.map((x) => [lineKey(x.cusdec_no, x.invoice_no, x.item_no), x]));
  const byHs = groupByHs(entries, extBy);
  const asat = dnum(opts.asAt);
  const period = num(opts.periodDays) || 365;
  const ix = cusdocIndex(opts.cusdocs ?? [], opts.feedmap ?? []);

  const base: BaseLine[] = entries.map((e) => {
    const key = lineKey(e.cusdec_no, e.invoice_no, e.item_no);
    const x = extBy.get(key);
    const guess = !x?.grp && e.hs_code ? byHs.get(e.hs_code.replace(/\D/g, "")) : undefined;
    const grp: Group | "" = x?.grp ?? guess ?? "";
    const { date, guessed } = entryDate(e);
    const lineId = x?.line_id ?? "";
    return {
      key,
      id: x?.legacy_id || `${e.cusdec_no} · ${e.item_no}`,
      lineId,
      splitOf: null,
      splitShare: null,
      cusdec: e.cusdec_no,
      inv: e.invoice_no,
      item: e.item_no,
      date,
      dateGuessed: guessed,
      hs: e.hs_code ?? "",
      desc: e.description ?? "",
      sup: e.party ?? "",
      grp,
      grpGuessed: !x?.grp && !!guess,
      ftype: x?.ftype ? fk(x.ftype) : null,
      uom: e.uom ?? "",
      qty: num(e.quantity),
      cur: e.currency_type ?? "",
      rate: num(e.ex_rate),
      invfc: num(e.invoice_value),
      cval: num(e.customs_value),
      cid: num(e.cid_amount),
      cidc: e.cid_code ?? "",
      pal: num(e.pal_amount),
      palc: e.pal_code ?? "",
      sscl: num(e.sscl_amount),
      ssclc: e.sscl_code ?? "",
      vatv: num(e.vat_base),
      vat: num(e.vat_amount),
      vatc: e.vat_code ?? "",
      vatt: e.vat_type ?? "",
      file: e.file_name ?? "",
      rem: x?.remarks ?? "",
      req: x?.req ?? defaultReq(e.cusdec_no, grp),
      pending: !!x?.pending,
      dutyTotal: x?.duty_total ?? null,
      hasExt: !!x,
      exDate: x?.ex_date ?? null,
      tiep: e.cusdec_no.trim().toUpperCase().startsWith("S") || lineId === "Local",
      ek: `${e.cusdec_no}|${date ? date.slice(0, 4) : ""}`,
      fy: fyOf(date),
      month: date ? `${MON[+date.slice(5, 7) - 1]} ${date.slice(0, 4)}` : "",
    };
  });

  // Split fish feed lines whose invoice lines are of both sub groups; a line of one sub group takes it.
  const baseOf = new Map(base.map((b) => [b.key, b]));
  const regOf = (k: string) => baseOf.get(k);
  const recs: BaseLine[] = [];
  const parts = new Map<string, BaseLine[]>();
  for (const b of base) {
    const m = feedMix(ix, b, regOf);
    const ks = m ? Object.keys(m).filter((k) => m[k] > 0) : [];
    if (ks.length >= 2) {
      const tot = ks.reduce((a, k) => a + m![k], 0);
      const ps = ks
        .sort((a, c) => (a === MFF ? -1 : c === MFF ? 1 : 0))
        .map((k): BaseLine => {
          const f = m![k] / tot;
          const sc = (v: number) => v * f;
          return {
            ...b,
            key: b.key + "~" + (k === HNF ? "H" : "M"),
            splitOf: b.key,
            splitShare: f,
            ftype: k,
            qty: r4(b.qty * f),
            desc: (b.desc || "") + " · " + k,
            dutyTotal: b.dutyTotal == null ? null : sc(b.dutyTotal),
            cid: sc(b.cid),
            pal: sc(b.pal),
            sscl: sc(b.sscl),
            vat: sc(b.vat),
            cval: sc(b.cval),
            vatv: sc(b.vatv),
            invfc: sc(b.invfc),
          };
        });
      parts.set(b.key, ps);
      recs.push(...ps);
    } else recs.push(ks.length === 1 ? { ...b, ftype: ks[0] } : b);
  }
  // Supplier from the invoice under the CusDec when the register has none.
  for (const r of recs) if (!r.sup) r.sup = cdFor(ix, r)?.supplier ?? "";

  // Postings: on the line, or (split lines) on the part their text names, else filling the parts in order.
  const done = new Map<string, number>();
  const plan = new Map<string, number>();
  const add = (m: Map<string, number>, k: string, q: number) => m.set(k, (m.get(k) ?? 0) + q);
  const calloc: CancelAlloc = new Map();
  const und: { c: Cancellation; k: string; q: number; pl: boolean }[] = [];
  for (const c of cancels) {
    const k = lineKey(c.cusdec_no, c.invoice_no, c.item_no);
    const q = num(c.qty);
    const pl = c.status === "Planned";
    const ps = parts.get(k);
    if (ps) {
      const t = /hatch/i.test(c.item ?? "") ? "H" : /marine/i.test(c.item ?? "") ? "M" : null;
      const pid = t && ps.some((p) => p.key === k + "~" + t) ? k + "~" + t : null;
      if (pid) {
        add(pl ? plan : done, pid, q);
        calloc.set(c.id, [{ key: pid, q }]);
      } else und.push({ c, k, q, pl });
      continue;
    }
    add(pl ? plan : done, k, q);
  }
  for (const wantPl of [false, true])
    for (const u of und) {
      if (u.pl !== wantPl) continue;
      const ps = parts.get(u.k)!;
      const bag = u.pl ? plan : done;
      const arr: { key: string; q: number }[] = [];
      let rem = u.q;
      for (const p of ps) {
        if (rem <= 0) break;
        const cap = Math.max(0, p.qty - (done.get(p.key) ?? 0) - (plan.get(p.key) ?? 0));
        const t = Math.min(cap, rem);
        if (t > 0) {
          add(bag, p.key, t);
          rem -= t;
          arr.push({ key: p.key, q: t });
        }
      }
      if (rem > 0) {
        add(bag, ps[0].key, rem);
        const a0 = arr.find((x) => x.key === ps[0].key);
        if (a0) a0.q += rem;
        else arr.push({ key: ps[0].key, q: rem });
      }
      calloc.set(u.c.id, arr);
    }

  const rows: TiepLine[] = recs.map((b) => {
    const qty = b.qty;
    const na = b.req === "No";
    const cqty = r4(done.get(b.key) ?? 0);
    const pqty = r4(plan.get(b.key) ?? 0);
    const xqty = r4(opts.xqty?.get(b.key) ?? 0);
    const dsus = dutiesSuspended(b.cidc, b.palc, b.ssclc, b.cid, b.pal, b.sscl, b.dutyTotal);
    const vdef = b.vatc === "2" ? b.vat : 0;
    const tsus = dsus + vdef;
    const dn = dnum(b.date);
    const dueN = na ? null : b.exDate ? dnum(b.exDate) : isNaN(dn) ? null : dn + period;

    let bal: number | null, left: number | null, pct: number | null, osv: number, osd: number, days: number | null;
    let status: LineStatus, overdue: boolean;
    if (b.pending && !na) {
      bal = null;
      left = null;
      pct = null;
      osv = 0;
      osd = 0;
      days = null;
      status = "Details pending";
      overdue = false;
    } else {
      left = na ? 0 : r4(qty - cqty);
      bal = na ? 0 : r4(qty - cqty - pqty);
      pct = na || !qty ? null : cqty / qty;
      osv = na || !qty ? 0 : (tsus * Math.max(left, 0)) / qty;
      osd = na || !qty ? 0 : (dsus * Math.max(left, 0)) / qty;
      days = !na && left > 0 && !isNaN(dn) ? asat - dn : null;
      status = na
        ? "Not applicable"
        : left < 0
          ? "Over-cancelled"
          : left === 0
            ? "Fully cancelled"
            : bal < 0
              ? "Over-planned"
              : bal === 0
                ? "Fully planned"
                : cqty > 0
                  ? "Partially cancelled"
                  : pqty > 0
                    ? "Partly planned"
                    : "Open";
      overdue = !na && left > 0 && dueN != null && !isNaN(dueN) && asat > dueN;
    }
    const prod = b.grp ? prodOf(b.grp, b.ftype, b.desc) : NO_GROUP;
    return {
      ...b,
      label: b.splitOf ? (b.lineId || b.id) + "-" + (b.ftype === HNF ? "H" : "M") : b.lineId || b.id,
      prod,
      sub: b.grp === "Fish Feed" ? prod : b.grp,
      cat: b.grp ? CATEGORY[b.grp] : "",
      cqty,
      pqty,
      xqty,
      dsus,
      vdef,
      tsus,
      bal,
      left,
      pct,
      osv,
      osd,
      dn,
      due: dueN == null || isNaN(dueN) ? null : isoFromNum(dueN),
      days,
      status,
      overdue,
      fifo: null,
    };
  });
  rows.sort(
    (a, b) =>
      (isNaN(a.dn) ? Infinity : a.dn) - (isNaN(b.dn) ? Infinity : b.dn) ||
      a.cusdec.localeCompare(b.cusdec) ||
      a.item - b.item ||
      a.key.localeCompare(b.key),
  );
  const seq = new Map<string, number>();
  for (const r of rows) {
    if (r.req === "No") continue;
    const n = (seq.get(r.grp) ?? 0) + 1;
    seq.set(r.grp, n);
    r.fifo = n;
  }
  return { lines: rows, calloc, splitKeys: new Map([...parts].map(([k, ps]) => [k, ps.map((p) => p.key)])), cusdocs: ix };
}

/** The import lines (see buildRegister). */
export function buildLines(entries: CustomsEntry[], exts: ImportExt[], cancels: Cancellation[], opts: RegisterOpts): TiepLine[] {
  return buildRegister(entries, exts, cancels, opts).lines;
}

/**
 * The line(s) a posting is on, with the quantity on each: its own line, or for a split line the part(s) it was
 * attributed to (calloc); a posting on a split line without an attribution goes to its first part.
 */
export function canRows(
  c: Pick<Cancellation, "id" | "cusdec_no" | "invoice_no" | "item_no" | "qty">,
  lineOf: Map<string, TiepLine>,
  calloc: CancelAlloc,
  splitKeys: Map<string, string[]>,
): { r: TiepLine; q: number; f: number }[] {
  const k = lineKey(c.cusdec_no, c.invoice_no, c.item_no);
  const q = num(c.qty);
  const ps = splitKeys.get(k);
  if (!ps) {
    const r = lineOf.get(k);
    return r ? [{ r, q, f: 1 }] : [];
  }
  const a = calloc.get(c.id);
  if (a?.length) {
    const tq = q || 1;
    return a.flatMap((x) => {
      const r = lineOf.get(x.key);
      return r ? [{ r, q: x.q, f: x.q / tq }] : [];
    });
  }
  const r = lineOf.get(ps[0]);
  return r ? [{ r, q, f: 1 }] : [];
}


/** TIEP rows (fields or postings) whose import line is no longer in the Import Register. */
export function orphans(entries: CustomsEntry[], exts: ImportExt[], cancels: Cancellation[]) {
  const have = new Set(entries.map((e) => lineKey(e.cusdec_no, e.invoice_no, e.item_no)));
  return {
    exts: exts.filter((x) => !have.has(lineKey(x.cusdec_no, x.invoice_no, x.item_no))),
    cancels: cancels.filter((c) => !have.has(lineKey(c.cusdec_no, c.invoice_no, c.item_no))),
  };
}

// ---- Duty split ---------------------------------------------------------------------------------------------

export interface Split {
  cid: number;
  pal: number;
  sscl: number;
  dut: number;
  vat: number;
  est?: boolean;
}

/** VAT rate in force on an import date. */
export function vatRateOn(d: string | null | undefined): number {
  const s = d ?? "";
  return s < "2022-06-01" ? 0.08 : s < "2022-09-01" ? 0.12 : s < "2024-01-01" ? 0.15 : 0.18;
}

type Tpl = Record<string, { cid: number; pal: number; sscl: number; vat: boolean }>;

/** Rates (share of customs value) seen on CusDec-coded lines, by group and HS code, then by group. */
export function lbTemplates(lines: TiepLine[]): Tpl {
  const T: Record<string, { cv: number; cid: number; pal: number; sscl: number; vat: number }> = {};
  for (const r of lines) {
    const cv = r.cval;
    if (r.req === "No" || !cv) continue;
    const coded = r.cidc === "0" || r.palc === "0" || r.ssclc === "0";
    if (!coded) continue;
    for (const k of [r.grp + "|" + r.hs, r.grp]) {
      const t = (T[k] ??= { cv: 0, cid: 0, pal: 0, sscl: 0, vat: 0 });
      t.cv += cv;
      t.cid += r.cidc === "0" ? r.cid : 0;
      t.pal += r.palc === "0" ? r.pal : 0;
      t.sscl += r.ssclc === "0" ? r.sscl : 0;
      if (r.vatc === "2") t.vat += r.vat;
    }
  }
  const out: Tpl = {};
  for (const k in T) out[k] = { cid: T[k].cid / T[k].cv, pal: T[k].pal / T[k].cv, sscl: T[k].sscl / T[k].cv, vat: T[k].vat > 0 };
  return out;
}

/**
 * Estimated CID / PAL / SSCL / VAT of a logbook line that carries only one duty total; null when the line has
 * a real breakup. SSCL from 1 Oct 2022 at the template rate; the rest split CID : PAL by the template; VAT at
 * the rate in force on 110% of customs value + CID + PAL, only for groups whose CusDecs show VAT deferred.
 */
export function lbSplit(r: TiepLine, T: Tpl): Split | null {
  const coded = r.cidc === "0" || r.palc === "0" || r.ssclc === "0";
  if (coded || r.dutyTotal == null) return null;
  const dt = r.dutyTotal;
  const cv = r.cval;
  const t = T[r.grp + "|" + r.hs] ?? T[r.grp];
  const o: Split = { cid: 0, pal: 0, sscl: 0, dut: 0, vat: 0, est: true };
  if (!t || !cv) {
    o.dut = dt;
    return o;
  }
  o.sscl = (r.date ?? "") >= "2022-10-01" ? Math.min(dt, cv * t.sscl) : 0;
  const rem = dt - o.sscl;
  const cp = t.cid + t.pal;
  if (cp > 0) {
    o.cid = (rem * t.cid) / cp;
    o.pal = (rem * t.pal) / cp;
  } else if (t.sscl > 0 && !o.sscl) o.sscl = rem;
  else o.dut = rem;
  if (t.vat) o.vat = vatRateOn(r.date) * (1.1 * cv + o.cid + o.pal);
  return o;
}

/** Recorded duty and VAT of `qty` of a line (pro rata), optionally scaled to a liability actually used. */
export function liabSplit(r: TiepLine | undefined, qty: number, liabUsed?: number | null): Split {
  const o: Split = { cid: 0, pal: 0, sscl: 0, dut: 0, vat: 0 };
  if (!r || !(r.qty > 0) || !qty) return o;
  const per = qty / r.qty;
  const coded = r.cidc === "0" || r.palc === "0" || r.ssclc === "0";
  if (coded) {
    o.cid = (r.cidc === "0" ? r.cid : 0) * per;
    o.pal = (r.palc === "0" ? r.pal : 0) * per;
    o.sscl = (r.ssclc === "0" ? r.sscl : 0) * per;
  } else o.dut = num(r.dutyTotal) * per;
  o.vat = (r.vatc === "2" ? r.vat : 0) * per;
  const d = o.cid + o.pal + o.sscl + o.dut;
  if (liabUsed != null && d > 0 && Math.abs(liabUsed - d) > 0.005) {
    const f = liabUsed / d;
    o.cid *= f;
    o.pal *= f;
    o.sscl *= f;
    o.dut *= f;
  } else if (liabUsed != null && d === 0 && liabUsed) o.dut = liabUsed;
  return o;
}

/** Liability for guarantee of `qty` of a line: its duties suspended pro rata. */
export const allocLiab = (r: TiepLine | undefined, qty: number) => (r && r.qty > 0 ? (qty * r.dsus) / r.qty : 0);

// ---- Summary ------------------------------------------------------------------------------------------------

export interface TotRow {
  label: string;
  kind: "row" | "done" | "sub" | "pl" | "px" | "tot";
  q: number;
  u: Record<string, number>;
  cid: number;
  pal: number;
  sscl: number;
  dut: number;
  vat: number;
  duty: number;
  total: number;
  /** Estimated part (logbook lines) of the duty and of the VAT. */
  e: number;
  ev: number;
}

/**
 * Totals of quantity and value: imported, cancelled, outstanding, planned, pending confirmation, balance.
 * `group` is "grp|uom" or "" for all. With `estimate`, logbook lines get the estimated duty split.
 */
export function totals(lines: TiepLine[], group: string, estimate: boolean) {
  const L = lines.filter((r) => r.req !== "No" && (r.pending || r.qty > 0) && (!group || group === r.grp + "|" + r.uom));
  type Acc = Omit<TotRow, "label" | "kind" | "duty" | "total">;
  const Z = (): Acc => ({ q: 0, u: {}, cid: 0, pal: 0, sscl: 0, dut: 0, vat: 0, e: 0, ev: 0 });
  const B = ["qty", "cqty", "pqty", "xqty"] as const;
  const T = { qty: Z(), cqty: Z(), pqty: Z(), xqty: Z() };
  const TPL = lbTemplates(lines);
  let pend = 0;
  for (const r of L) {
    const ls = estimate && !r.pending ? lbSplit(r, TPL) : null;
    const full = r.pending ? null : (ls ?? liabSplit(r, r.qty));
    if (r.pending) pend++;
    for (const b of B) {
      const q = b === "qty" && r.pending ? 0 : r[b];
      if (!q) continue;
      const t = T[b];
      t.q += q;
      t.u[r.uom] = (t.u[r.uom] ?? 0) + q;
      if (!full) continue;
      const f = q / r.qty;
      if (ls) {
        t.e += (ls.cid + ls.pal + ls.sscl) * f;
        t.ev += ls.vat * f;
      }
      t.cid += full.cid * f;
      t.pal += full.pal * f;
      t.sscl += full.sscl * f;
      t.dut += full.dut * f;
      t.vat += full.vat * f;
    }
  }
  const comb = (sign: number[]): Acc => {
    const o = Z();
    B.forEach((b, i) => {
      const m = sign[i];
      if (!m) return;
      const t = T[b];
      o.q += m * t.q;
      for (const u in t.u) o.u[u] = (o.u[u] ?? 0) + m * t.u[u];
      o.cid += m * t.cid;
      o.pal += m * t.pal;
      o.sscl += m * t.sscl;
      o.dut += m * t.dut;
      o.vat += m * t.vat;
      o.e += m * t.e;
      o.ev += m * t.ev;
    });
    return o;
  };
  const mk = (label: string, kind: TotRow["kind"], a: Acc): TotRow => {
    const duty = a.cid + a.pal + a.sscl + a.dut;
    return { label, kind, ...a, duty, total: duty + a.vat };
  };
  const rows: TotRow[] = [
    mk("1. Total imported", "row", T.qty),
    mk("2. Cancelled (completed)", "done", T.cqty),
    mk("Outstanding, not yet cancelled (1 − 2)", "sub", comb([1, -1, 0, 0])),
    mk("3. Planned (MUD saved)", "pl", T.pqty),
    mk("4. Pending confirmation (FIFO proposals)", "px", T.xqty),
    mk("5. Balance not yet covered (1 − 2 − 3 − 4)", "tot", comb([1, -1, -1, -1])),
  ];
  return { rows, n: L.length, pend };
}

export interface GroupSummary {
  grp: string;
  uom: string;
  cat: string;
  n: number;
  pn: number;
  q: number;
  c: number;
  p: number;
  b: number;
  s: number;
  o: number;
  od: number;
}

/** TIEP lines (cancellation required) by material group and unit. */
export function byGroup(lines: TiepLine[]): GroupSummary[] {
  const g = new Map<string, GroupSummary>();
  for (const r of lines) {
    if (r.req === "No") continue;
    const grp = r.grp || NO_GROUP;
    const k = grp + "|" + r.uom;
    const x = g.get(k) ?? { grp, uom: r.uom, cat: r.cat, n: 0, pn: 0, q: 0, c: 0, p: 0, b: 0, s: 0, o: 0, od: 0 };
    x.n++;
    if (r.pending) x.pn++;
    x.q += r.qty;
    x.c += r.cqty;
    x.p += r.pqty;
    x.b += r.bal ?? 0;
    x.s += r.tsus;
    x.o += r.osv;
    if (r.overdue) x.od++;
    g.set(k, x);
  }
  const order = (grp: string) => {
    const i = (GROUPS as readonly string[]).indexOf(grp);
    return i < 0 ? 99 : i;
  };
  return [...g.values()].sort((a, b) => order(a.grp) - order(b.grp) || a.uom.localeCompare(b.uom));
}

export interface FySummary {
  fy: string;
  n: number;
  op: number;
  s: number;
  o: number;
  od: number;
}

/** TIEP lines by financial year. */
export function byFy(lines: TiepLine[]): FySummary[] {
  const f = new Map<string, FySummary>();
  for (const r of lines) {
    if (r.req === "No") continue;
    const k = r.fy || "No date";
    const x = f.get(k) ?? { fy: k, n: 0, op: 0, s: 0, o: 0, od: 0 };
    x.n++;
    if (r.pending || (r.left ?? 0) > 0) x.op++;
    x.s += r.tsus;
    x.o += r.osv;
    if (r.overdue) x.od++;
    f.set(k, x);
  }
  return [...f.values()].sort((a, b) => a.fy.localeCompare(b.fy));
}

// ---- Posting ------------------------------------------------------------------------------------------------

export interface Material {
  key: string;
  prod: string;
  uom: string;
  bal: number;
  n: number;
}

/** Products (with unit) that can be cancelled, and their free balance. */
export function materials(lines: TiepLine[]): Material[] {
  const m = new Map<string, Material>();
  for (const r of lines) {
    if (r.req === "No" || !r.grp) continue;
    const k = r.prod + "|" + r.uom;
    const x = m.get(k) ?? { key: k, prod: r.prod, uom: r.uom, bal: 0, n: 0 };
    if ((r.bal ?? 0) > 0) {
      x.bal += r.bal!;
      x.n++;
    }
    m.set(k, x);
  }
  return [...m.values()].sort((a, b) => PRODUCTS.indexOf(a.prod) - PRODUCTS.indexOf(b.prod) || a.uom.localeCompare(b.uom));
}

/** Lines of a product (key "prod|uom") still open for cancellation, oldest first. */
export function openLines(lines: TiepLine[], materialKey: string): TiepLine[] {
  if (!materialKey) return [];
  const [p, u] = materialKey.split("|");
  return lines.filter((r) => r.req === "Yes" && !r.pending && r.prod === p && r.uom === u && (r.bal ?? 0) > 0);
}

export interface Allocation {
  line: TiepLine;
  take: number;
}

/** Allocate `qty` FIFO (oldest open lines first) or to one line. `left` is what could not be allocated. */
export function allocate(open: TiepLine[], qty: number, mode: "fifo" | "line", lineK?: string) {
  const q = r4(qty);
  const alloc: Allocation[] = [];
  let left = q;
  if (mode === "line") {
    const r = open.find((x) => x.key === lineK);
    if (r) {
      const take = r4(Math.min(r.bal ?? 0, q));
      alloc.push({ line: r, take });
      left = r4(q - take);
    }
  } else {
    for (const r of open) {
      if (left <= 0) break;
      const take = r4(Math.min(r.bal ?? 0, left));
      if (take <= 0) continue;
      alloc.push({ line: r, take });
      left = r4(left - take);
    }
  }
  return { q, alloc, left };
}

// ---- Standards and item master ------------------------------------------------------------------------------

export const normP = (v: unknown) =>
  String(v ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/** Standards in order of their start date. */
export const stdList = (all: Standard[]) =>
  [...all].sort((a, b) => (a.valid_from ?? "0000").localeCompare(b.valid_from ?? "0000"));

/** The standard whose valid period covers a date. */
export const stdFor = (all: Standard[], d: string | null | undefined) =>
  d ? (stdList(all).find((x) => (!x.valid_from || d >= x.valid_from) && (!x.valid_to || d <= x.valid_to)) ?? null) : null;

export const stdShort = (s: Standard) => s.short || s.name;

const addDays = (iso: string, n: number) => {
  const d = new Date(iso + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** Overlaps and gaps between the standards' valid periods. */
export function stdCheckGaps(all: Standard[]): string[] {
  const l = stdList(all);
  const msg: string[] = [];
  for (let i = 1; i < l.length; i++) {
    const a = l[i - 1];
    const b = l[i];
    if (a.valid_to && b.valid_from && a.valid_to >= b.valid_from) msg.push(`${stdShort(a)} and ${stdShort(b)} overlap`);
    else if (a.valid_to && b.valid_from) {
      const nx = addDays(a.valid_to, 1);
      if (nx < b.valid_from) {
        const pv = addDays(b.valid_from, -1);
        msg.push(`no standard covers ${fdate(nx)}${pv > nx ? " – " + fdate(pv) : ""}`);
      }
    } else if (!a.valid_to && b.valid_from) msg.push(`${stdShort(a)} has no end date but ${stdShort(b)} starts ${fdate(b.valid_from)}`);
  }
  return msg;
}

/** TIEP items: every sales product listed in any standard. */
export const allProducts = (all: Standard[]) => [...new Set(stdList(all).flatMap((x) => x.yields.map((y) => y.product)))];

/** alt value meaning "no item used under this standard": the line is left out of the consumption for that standard. */
export const SKU_NONE = "__none";

/** The item a system item is claimed as under a standard: the "Item used under …" chosen for that standard, else its
 *  TIEP item (the default for standards with no choice). "" = not claimed under that standard. */
export const skuTarget = (x: SkuItem | undefined, st: Standard | null) => {
  if (!x) return "";
  const a = st ? x.alt?.[st.id] : undefined;
  if (a === SKU_NONE) return "";
  return a || x.tiep || "";
};

/** Yield of a system item under a standard, or null when the standard does not list its TIEP item. */
export function skuYield(x: SkuItem | undefined, st: Standard | null): number | null {
  const t = skuTarget(x, st);
  if (!t || !st) return null;
  const y = st.yields.find((v) => normP(v.product) === normP(t));
  return y ? num(y.yield) : null;
}

/** Whether a system item line is confirmed. */
export function skuIsConfirmed(x: SkuItem, _all?: SkuItem[]): boolean {
  // Confirmation is per line (system item row): another description under the same item no. does not count.
  return !!x.confirmed;
}
/** An item no. (all its descriptions with a TIEP item) is confirmed only when every one of those lines is. */
export function skuGroupConfirmed(docs: SkuItem[]): boolean {
  const fish = docs.filter((d) => d.tiep);
  return (fish.length ? fish : docs).length > 0 && (fish.length ? fish : docs).every((d) => !!d.confirmed);
}

/** A system item that has no TIEP item but was never marked as having none. */
export const skuUnmapped = (x: SkuItem) =>
  !x.tiep && !Object.values(x.alt ?? {}).some((v) => v && v !== SKU_NONE) && x.status !== "none";

/** Ratio "1 : n kg fish" of a material used `perKg` per kg of fish. */
export function fRatio(perKg: number): string {
  if (!perKg) return "–";
  const x = 1 / perKg;
  return "1 : " + (x >= 100 ? x.toLocaleString("en-US", { maximumFractionDigits: 0 }) : x.toFixed(2));
}

/**
 * The approval's materials (Annexures FF01/FF02, section 2 of the standard) behind a MUD line: marine fish feed
 * and hatchery and nursery feed by their sub-group, any other line by its register group. None for a boxes line,
 * a line with no group, or a fish feed line of any type.
 */
export function mudMats(q: Pick<StdMud, "basis" | "grp" | "kind">, ms: StdMaterial[]): StdMaterial[] {
  if (q.basis !== "fish" || !q.grp) return [];
  if (q.grp === "Fish Feed") {
    const k = fk(q.kind);
    return ms.filter((m) => m.grp === "Fish Feed" && (k === MFF ? m.sub === "marine" : k === HNF ? m.sub === "hatchery" : false));
  }
  return ms.filter((m) => m.grp === q.grp);
}

/**
 * A MUD line with its HS code, unit and quantity per 1,000 kg fish taken from the approval's materials, so the MUD
 * form claims what the TIEP approval says. Marine fish feed is claimed at the standard's FCR. The label is kept:
 * saved MUD allocations are matched to claims by label.
 */
export function approvedMud(q: StdMud, ms: StdMaterial[], fcr: number | null | undefined): StdMud {
  const src = mudMats(q, ms);
  if (!src.length) return q;
  const hs = [...new Set(src.map((m) => String(m.hs ?? "").trim()).filter(Boolean))].join(" / ");
  const uom = src.map((m) => String(m.uom ?? "").trim()).find(Boolean);
  const per1000 = fk(q.kind) === MFF ? (num(fcr) || 2) * 1000 : src.reduce((a, m) => a + num(m.perKg), 0) * 1000;
  return { ...q, hs: hs || q.hs, uom: uom || q.uom, per1000 };
}

/**
 * Lines claimed on the MUD form: the standard's own, else the defaults below. Either way a line backed by the
 * approval's materials takes its HS code, unit and rate from them (see approvedMud). Packing is claimed from the
 * standard's Annexure P01 (see mudCompute), so there is no default cartons line.
 */
export function stdMud(st: Standard | null): StdMud[] {
  const own = st && Array.isArray(st.mud) && st.mud.length ? st.mud : null;
  const lines: StdMud[] = own ?? [
    { label: "Marine Fish Feeds", hs: "", uom: "", basis: "fish", per1000: 0, grp: "Fish Feed", kind: MFF, kw: "" },
    { label: HNF, hs: "", uom: "", basis: "fish", per1000: 0, grp: "Fish Feed", kind: HNF, kw: "" },
    { label: "Rotigrow", hs: "", uom: "", basis: "fish", per1000: 0, grp: "Microalgae", kind: "", kw: "" },
    { label: "Chloramx", hs: "", uom: "", basis: "fish", per1000: 0, grp: "Chemicals", kind: "", kw: "" },
    { label: "Artemia", hs: "", uom: "", basis: "fish", per1000: 0, grp: "Artemia", kind: "", kw: "" },
    { label: "Artemia Enrichment", hs: "", uom: "", basis: "fish", per1000: 0, grp: "Enrichment", kind: "", kw: "" },
  ];
  return lines.map((q) => approvedMud(q, st?.materials ?? [], st?.fcr));
}

/** Rows to CSV text (with a byte-order mark so Excel reads it as UTF-8). */
export function toCsv(rows: (string | number | null | undefined)[][]): string {
  return (
    "﻿" +
    rows
      .map((r) =>
        r
          .map((v) => {
            const s = v == null ? "" : String(v);
            return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
          })
          .join(","),
      )
      .join("\n")
  );
}

export function downloadCsv(filename: string, text: string) {
  const blob = new Blob([text], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
