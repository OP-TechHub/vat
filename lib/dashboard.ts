/**
 * VAT › Dashboard: the "VAT Invoice Tracker – Dashboard" workbook worked out from the live ledger invoices.
 * Pure functions: the period chosen in the settings, the monthly claim status (chart 1) and the not-claimed
 * invoices by user (chart 2).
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
}

export function defaultSettings(today = new Date()): DashSettings {
  const y = today.getFullYear();
  const m = today.getMonth() + 1;
  return { viewBy: "fy", year: m >= 4 ? y : y - 1, month: m, fyStart: 4, oneBar: false };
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
  claim_status: string;
}

/** The parts of a bar: claimed, and not claimed split by whether the original VAT invoice is held. */
export interface Split {
  claimed: number;
  available: number;
  notAvailable: number;
  /** Not claimed, original invoice not yet marked Yes or No (the workbook has none of these). */
  notMarked: number;
  count: number;
}
const zero = (): Split => ({ claimed: 0, available: 0, notAvailable: 0, notMarked: 0, count: 0 });
export const notClaimed = (s: Split) => s.available + s.notAvailable + s.notMarked;
export const total = (s: Split) => s.claimed + notClaimed(s);
const round = (s: Split): Split => ({
  claimed: r2(s.claimed),
  available: r2(s.available),
  notAvailable: r2(s.notAvailable),
  notMarked: r2(s.notMarked),
  count: s.count,
});
const r2 = (v: number) => Math.round(v * 100) / 100;

function add(s: Split, r: DashInvoice) {
  const a = Number(r.amount_lcy) || 0;
  s.count++;
  if (r.claim_status === "Claimed") s.claimed += a;
  else if (r.original_invoice === "Yes") s.available += a;
  else if (r.original_invoice === "No") s.notAvailable += a;
  else s.notMarked += a;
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

/** Chart 2: the not-claimed invoices of the period by user, largest total first, invoices without a user last. */
export function notClaimedByUser(rows: DashInvoice[], p: Period): { rows: { user: string; split: Split }[]; total: Split } {
  const by = new Map<string, Split>();
  const t = zero();
  for (const r of rows.filter(inPeriod(p))) {
    if (r.claim_status === "Claimed") continue;
    const u = r.user_id?.trim() || NO_USER;
    if (!by.has(u)) by.set(u, zero());
    add(by.get(u)!, r);
    add(t, r);
  }
  const out = [...by.entries()].map(([user, s]) => ({ user, split: round(s) }));
  out.sort((a, b) => (a.user === NO_USER ? 1 : b.user === NO_USER ? -1 : notClaimed(b.split) - notClaimed(a.split) || a.user.localeCompare(b.user)));
  return { rows: out, total: round(t) };
}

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
