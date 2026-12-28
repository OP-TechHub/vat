/**
 * VAT › Dashboard: the "VAT Invoice Tracker – Dashboard" workbook worked out from the live ledger invoices.
 * Pure functions: the period chosen in the settings, the monthly claim status (chart 1) and the not-claimed
 * invoices by user (chart 2) and by vendor (chart 3), and the invoice lists a click opens.
 */
import { MN } from "./format";

export type ViewBy = "cy" | "fy" | "month";

export interface DashSettings {
  viewBy: ViewBy;
  /** Calendar year; for a financial year, the year it starts in. */
  year: number;
  /** 1–12, used when viewBy = month. */
  month: number;
  /** 1–12, the first month of the financial year (Apr in Sri Lanka). */
  fyStart: number;
  /** Chart 2: the whole period as one bar instead of one bar per user. */
  oneBar: boolean;
  /** Chart 3: how many vendors to show (most missing first); 0 = all. */
  vendorTop: number;
}

/** Choices for the number of vendors shown (0 = all). */
export const VENDOR_TOPS = [10, 15, 20, 50, 0];

export function defaultSettings(today = new Date()): DashSettings {
  const y = today.getFullYear();
  const m = today.getMonth() + 1;
  return { viewBy: "fy", year: m >= 4 ? y : y - 1, month: m, fyStart: 4, oneBar: false, vendorTop: 15 };
}

/** Settings read back from storage, anything missing or invalid taken from the defaults. */
export function cleanSettings(v: unknown, today = new Date()): DashSettings {
  const d = defaultSettings(today);
  if (!v || typeof v !== "object") return d;
  const o = v as Partial<Record<keyof DashSettings, unknown>>;
  const int = (x: unknown, lo: number, hi: number, dflt: number) =>
    typeof x === "number" && Number.isInteger(x) && x >= lo && x <= hi ? x : dflt;
  return {
    viewBy: o.viewBy === "cy" || o.viewBy === "fy" || o.viewBy === "month" ? o.viewBy : d.viewBy,
    year: int(o.year, 2000, 2100, d.year),
    month: int(o.month, 1, 12, d.month),
    fyStart: int(o.fyStart, 1, 12, d.fyStart),
    oneBar: typeof o.oneBar === "boolean" ? o.oneBar : d.oneBar,
    vendorTop: typeof o.vendorTop === "number" && VENDOR_TOPS.includes(o.vendorTop) ? o.vendorTop : d.vendorTop,
  };
}

export interface Period {
  /** First and last day, YYYY-MM-DD. */
  from: string;
  to: string;
  /** Month keys YYYY-MM, oldest first. */
  months: string[];
  /** "Oct 2026", "CY 2026", "FY Apr 2026 – Mar 2027". */
  label: string;
}

const key = (y: number, m: number) => `${y}-${String(m).padStart(2, "0")}`;
const mlab = (y: number, m: number) => `${MN[m - 1]} ${y}`;
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

export function periodOf(s: DashSettings): Period {
  let y = s.year;
  let m = s.viewBy === "month" ? s.month : s.viewBy === "fy" ? s.fyStart : 1;
  const n = s.viewBy === "month" ? 1 : 12;
  const months: string[] = [];
  const first = { y, m };
  for (let i = 0; i < n; i++) {
    months.push(key(y, m));
    if (i < n - 1) [y, m] = m === 12 ? [y + 1, 1] : [y, m + 1];
  }
  const label =
    s.viewBy === "month"
      ? mlab(first.y, first.m)
      : s.viewBy === "cy" || s.fyStart === 1
        ? `${s.viewBy === "cy" ? "CY" : "FY"} ${first.y}`
        : `FY ${mlab(first.y, first.m)} – ${mlab(y, m)}`;
  return { from: `${months[0]}-01`, to: `${key(y, m)}-${String(lastDay(y, m)).padStart(2, "0")}`, months, label };
}

/** The fields of a ledger invoice the dashboard reads. */
export interface DashInvoice {
  posting_date: string;
  amount_lcy: number;
  original_invoice: "Yes" | "No" | null;
  user_id?: string | null;
  vendor_name?: string | null;
  claim_status: string;
}

export type Part = "claimed" | "available" | "notAvailable" | "notMarked";
export const PARTS: Part[] = ["claimed", "available", "notAvailable", "notMarked"];

/** The parts of a bar: claimed, and not claimed split by whether the original VAT invoice is held. */
export interface Split {
  claimed: number;
  available: number;
  notAvailable: number;
  /** Not claimed, original invoice not yet marked Yes or No (the workbook has none of these). */
  notMarked: number;
  /** Invoices in all parts. */
  count: number;
  /** Invoices per part. */
  n: Record<Part, number>;
}
const zero = (): Split => ({ claimed: 0, available: 0, notAvailable: 0, notMarked: 0, count: 0, n: { claimed: 0, available: 0, notAvailable: 0, notMarked: 0 } });
export const notClaimed = (s: Split) => s.available + s.notAvailable + s.notMarked;
export const total = (s: Split) => s.claimed + notClaimed(s);
/** Not claimed with no original invoice located: marked No, or not marked at all. */
export const missing = (s: Split) => s.notAvailable + s.notMarked;
export const missingCount = (s: Split) => s.n.notAvailable + s.n.notMarked;
const round = (s: Split): Split => ({
  claimed: r2(s.claimed),
  available: r2(s.available),
  notAvailable: r2(s.notAvailable),
  notMarked: r2(s.notMarked),
  count: s.count,
  n: { ...s.n },
});
const r2 = (v: number) => Math.round(v * 100) / 100;

/** The part an invoice falls in. */
export const partOf = (r: Pick<DashInvoice, "claim_status" | "original_invoice">): Part =>
  r.claim_status === "Claimed" ? "claimed" : r.original_invoice === "Yes" ? "available" : r.original_invoice === "No" ? "notAvailable" : "notMarked";

function add(s: Split, r: DashInvoice) {
  const a = Number(r.amount_lcy) || 0;
  const p = partOf(r);
  s.count++;
  s.n[p]++;
  s[p] += a;
}

const inPeriod = (p: Period) => (r: DashInvoice) => r.posting_date >= p.from && r.posting_date <= p.to;

/** Chart 1: one row per month of the period (months without invoices included), and the total. */
export function monthlyStatus(rows: DashInvoice[], p: Period): { rows: { month: string; label: string; split: Split }[]; total: Split } {
  const by = new Map(p.months.map((k) => [k, zero()]));
  const t = zero();
  for (const r of rows.filter(inPeriod(p))) {
    const s = by.get(r.posting_date.slice(0, 7));
    if (!s) continue;
    add(s, r);
    add(t, r);
  }
  return {
    rows: p.months.map((k) => ({ month: k, label: mlab(+k.slice(0, 4), +k.slice(5, 7)), split: round(by.get(k)!) })),
    total: round(t),
  };
}

export const NO_USER = "(No user ID)";
export const NO_VENDOR = "(No vendor)";

/** The not-claimed invoices of the period grouped by `keyOf`, rounded, with the total. */
function notClaimedBy(rows: DashInvoice[], p: Period, keyOf: (r: DashInvoice) => string) {
  const by = new Map<string, Split>();
  const t = zero();
  for (const r of rows.filter(inPeriod(p))) {
    if (r.claim_status === "Claimed") continue;
    const k = keyOf(r);
    if (!by.has(k)) by.set(k, zero());
    add(by.get(k)!, r);
    add(t, r);
  }
  return { groups: [...by.entries()].map(([key, s]) => ({ key, split: round(s) })), total: round(t) };
}

/** Chart 2: the not-claimed invoices of the period by user, largest total first, invoices without a user last. */
export function notClaimedByUser(rows: DashInvoice[], p: Period): { rows: { user: string; split: Split }[]; total: Split } {
  const { groups, total: t } = notClaimedBy(rows, p, (r) => r.user_id?.trim() || NO_USER);
  const out = groups.map((g) => ({ user: g.key, split: g.split }));
  out.sort((a, b) => (a.user === NO_USER ? 1 : b.user === NO_USER ? -1 : notClaimed(b.split) - notClaimed(a.split) || a.user.localeCompare(b.user)));
  return { rows: out, total: t };
}

/**
 * Chart 3: the not-claimed invoices of the period by vendor, the most missing (original not located or not
 * marked) first, then the most not claimed. `top` keeps that many (0 = all); `hidden` counts the rest.
 */
export function notClaimedByVendor(
  rows: DashInvoice[],
  p: Period,
  top = 0,
): { rows: { vendor: string; split: Split }[]; total: Split; hidden: number; vendors: number; withMissing: number } {
  const { groups, total: t } = notClaimedBy(rows, p, (r) => r.vendor_name?.trim() || NO_VENDOR);
  const out = groups.map((g) => ({ vendor: g.key, split: g.split }));
  out.sort((a, b) => missing(b.split) - missing(a.split) || notClaimed(b.split) - notClaimed(a.split) || a.vendor.localeCompare(b.vendor));
  const shown = top > 0 ? out.slice(0, top) : out;
  return { rows: shown, total: t, hidden: out.length - shown.length, vendors: out.length, withMissing: out.filter((v) => missingCount(v.split) > 0).length };
}

/** What a click on the dashboard lists: the period and, optionally, a part, month, user or vendor. */
export interface Drill {
  from: string;
  to: string;
  /** Status and original-invoice mark; "missing" = not claimed and original marked No or not marked. */
  part?: Part | "notClaimed" | "missing";
  user?: string;
  vendor?: string;
  /** What was clicked, for the list's heading. */
  title?: string;
}

export function drillHref(d: Drill): string {
  const q = new URLSearchParams({ from: d.from, to: d.to });
  if (d.part) q.set("part", d.part);
  if (d.user != null) q.set("user", d.user);
  if (d.vendor != null) q.set("vendor", d.vendor);
  if (d.title) q.set("title", d.title);
  return `/vat/dashboard/list?${q.toString()}`;
}

const PART_VALUES = [...PARTS, "notClaimed", "missing"];
const ISO = /^\d{4}-\d{2}-\d{2}$/;

/** The drill-down asked for by a list URL, or null when it is not a valid one. */
export function parseDrill(q: URLSearchParams): Drill | null {
  const from = q.get("from") ?? "";
  const to = q.get("to") ?? "";
  if (!ISO.test(from) || !ISO.test(to)) return null;
  const part = q.get("part");
  return {
    from,
    to,
    ...(part && PART_VALUES.includes(part) ? { part: part as Drill["part"] } : {}),
    ...(q.has("user") ? { user: q.get("user")! } : {}),
    ...(q.has("vendor") ? { vendor: q.get("vendor")! } : {}),
    ...(q.get("title") ? { title: q.get("title")! } : {}),
  };
}

/** Whether an invoice belongs to a drill-down (the database query applies the same rules). */
export function inDrill(d: Drill, r: DashInvoice): boolean {
  if (r.posting_date < d.from || r.posting_date > d.to) return false;
  const p = partOf(r);
  if (d.part === "notClaimed" && p === "claimed") return false;
  if (d.part === "missing" && p !== "notAvailable" && p !== "notMarked") return false;
  if (d.part && PARTS.includes(d.part as Part) && p !== d.part) return false;
  if (d.user != null && (r.user_id?.trim() || NO_USER) !== d.user) return false;
  if (d.vendor != null && (r.vendor_name?.trim() || NO_VENDOR) !== d.vendor) return false;
  return true;
}

export const PART_LABEL: Record<NonNullable<Drill["part"]>, string> = {
  claimed: "Claimed",
  available: "Not claimed · original invoice located",
  notAvailable: "Not claimed · original invoice not located",
  notMarked: "Not claimed · original invoice not marked",
  notClaimed: "Not claimed",
  missing: "Not claimed · original invoice missing (not located or not marked)",
};

/** Years to offer: those with invoices, the current one and the one chosen. */
export function yearOptions(minDate: string | null, maxDate: string | null, chosen: number, today = new Date()): number[] {
  const ys = [today.getFullYear(), chosen];
  if (minDate) ys.push(+minDate.slice(0, 4));
  if (maxDate) ys.push(+maxDate.slice(0, 4));
  const lo = Math.min(...ys);
  const hi = Math.max(...ys);
  const out: number[] = [];
  for (let y = hi; y >= lo; y--) out.push(y);
  return out;
}

/** 1,234,567.89 */
export const money = (v: number) => v.toLocaleString("en-LK", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** 1,234,568 */
export const money0 = (v: number) => Math.round(v).toLocaleString("en-LK");
/** 1,235k (chart 1 labels, as the workbook's #,##0,"k"). */
export const kilo = (v: number) => `${Math.round(v / 1000).toLocaleString("en-LK")}k`;
