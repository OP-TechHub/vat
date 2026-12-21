/**
 * The taxable periods behind the IRD status tab and its report: one row per month from Jan 2020, with the return,
 * IRD status, credit voucher and the lines of the VAT reconciliation tab.
 */
import { monthKey, monthsBetween } from "./format";
import type { IrdStatusData, IrdStatusReturn } from "./data";
import type { ReturnCalc } from "./reports";
import type { IrdStatusValue, ReturnDocument, ReturnField } from "./types";

/** First taxable period shown. */
export const FIRST_PERIOD = "2020-01";

export interface PeriodRow {
  month: string; // YYYY-MM
  hasData: boolean;
  deferred: number | null; // cage 4
  refund: number | null; // cage 15
  netRefund: number | null; // refund due less credits and tax payable, i.e. -(cage 18)
  inputLessPaid: number | null; // 5 + 6 - 8 - 8A + Q
  disallowedLocal: number | null; // cage 8
  status: IrdStatusValue | null;
  voucherDate: string | null;
  voucherValue: number | null;
  voucher: ReturnDocument | null;
  remarks: string | null;
  /** Last change to the period's status, voucher figures, remarks or voucher file (ISO time), if any. */
  updatedAt: string | null;
  /** Item ticks of the period pop-up. */
  done: Record<string, boolean>;
  /** The period’s return, every cage (null without return data). */
  ret: IrdStatusReturn | null;
}

/** Every period from Jan 2020 to the current month or the latest with data, newest first. */
export function buildPeriodRows(data: IrdStatusData | null): PeriodRow[] {
  if (!data) return [];
  const today = new Date().toISOString().slice(0, 7);
  const latest = [today, ...data.returns.map((r) => monthKey(r.return_month))].sort().pop()!;
  const by: Record<string, PeriodRow> = {};
  for (const k of monthsBetween(FIRST_PERIOD, latest))
    by[k] = { month: k, hasData: false, deferred: null, refund: null, netRefund: null, inputLessPaid: null, disallowedLocal: null, status: null, voucherDate: null, voucherValue: null, voucher: null, remarks: null, updatedAt: null, done: {}, ret: null };
  for (const r of data.returns) {
    const row = by[monthKey(r.return_month)];
    if (!row) continue;
    row.hasData = true;
    row.ret = r;
    row.deferred = +(r.imports_deferred ?? 0) || 0;
    row.refund = +(r.gross_refund ?? 0) || 0;
    row.netRefund = -(+(r.net_refund_payable ?? 0) || 0);
    const n = (v: number | null | undefined) => +(v ?? 0) || 0;
    row.inputLessPaid = n(r.imports_upfront) + n(r.local_tax) - n(r.disallowed) - n(r.disallowed_suspended) + n(r.monthly_payments);
    row.disallowedLocal = n(r.disallowed);
  }
  for (const s of data.statuses) {
    const row = by[monthKey(s.return_month)];
    if (!row) continue;
    row.status = s.status;
    row.voucherDate = s.voucher_date;
    row.voucherValue = s.voucher_value;
    row.remarks = s.remarks ?? null;
    row.updatedAt = s.updated_at ?? null;
    row.done = s.done ?? {};
  }
  for (const d of data.vouchers) {
    const row = by[monthKey(d.return_month)];
    if (!row) continue;
    row.voucher = d;
    if (d.uploaded_at && (!row.updatedAt || d.uploaded_at > row.updatedAt)) row.updatedAt = d.uploaded_at;
  }
  return Object.values(by).reverse();
}

/**
 * The lines of the VAT reconciliation tab, in its order, as columns: cages as entered (r_) and the lines it works
 * out (c_, from retCalc). Cages 4, 8, 15 and 18 are left out: they are the Deferred import VAT, Disallowed local
 * input, Refund due and Net refund columns above. "ledger" lines need the ledger, schedule, Export reconciliation
 * and Import Register, loaded only while one of them is shown. kind: t a worked-out total (bold), d a difference
 * (red unless under one rupee), pct a rate.
 */
export type RetKey = `r_${ReturnField}` | `c_${keyof ReturnCalc}`;
export interface RetCol {
  key: RetKey;
  name: string;
  kind?: "t" | "d" | "pct";
  ledger?: boolean;
}
const rf = (f: ReturnField, name: string, kind?: RetCol["kind"]): RetCol => ({ key: `r_${f}`, name, kind });
const rc = (f: keyof ReturnCalc, name: string, kind?: RetCol["kind"], ledger?: boolean): RetCol => ({ key: `c_${f}`, name, kind, ledger });
export const RET_COLS: RetCol[] = [
  rf("taxable_value", "Taxable supplies, value (A)"),
  rf("taxable_tax", "Taxable supplies, tax (0)"),
  rf("wholesale_retail", "Wholesale and retail taxable supplies (B / 2)"),
  rf("suspended_supplies", "VAT suspended taxable supplies (C / 2A)"),
  rf("output_tax", "Total output tax (3)", "t"),
  rf("zero_rated", "Zero rated supplies, goods (D)"),
  rf("zero_rated_services", "Zero rated supplies, services (D1)"),
  rf("exempt", "Exempt supplies (E)"),
  rf("excluded_supplies", "Excluded supplies (E1)"),
  rf("imports_value", "Imports, value (H)"),
  rf("imports_upfront", "Imports, upfront tax (5)"),
  rf("local_value", "Local purchases, value (I)"),
  rf("local_tax", "Local purchases, tax (6)"),
  rc("t7", "Total input tax (4+5+6) (7)", "t"),
  rf("suspended_purchases_value", "VAT suspended purchases, value (J)"),
  rf("suspended_purchases_tax", "VAT suspended purchases, suspended tax (K)"),
  rf("imports_no_vat", "Imports on which VAT is not charged (J2)"),
  rf("disallowed_suspended", "Disallowable input tax on suspended purchases (8A)"),
  rc("t9", "Allowable input tax excluding b/f amounts (7−8) (9)", "t"),
  rf("brought_forward", "Brought forward input tax (10)"),
  rc("avail", "Input tax available (9+10)", "t"),
  rf("allowable_zero_rated", "Zero rated, suspended, wholesale & retail, s.22(7) (11)"),
  rf("not_group_a", "Not belonging to group A (12)"),
  rc("t13", "Allowable input tax (11+12) (13)", "t"),
  rc("t14", "Unabsorbed excess input tax c/f (9+10−13) (14)", "t"),
  rf("tax_payable", "Tax payable (16)"),
  rf("monthly_payments", "Monthly payments (Q)"),
  rf("svat_credit", "Tax credit based on SVAT credit voucher (R2)"),
  rf("total_credits", "Total credits (17)"),
  rc("chk15", "Check: cage 15 less (13−3−8A)", "d"),
  rc("chk18", "Check: cage 18 less (16−17−15)", "d"),
  rc("sugg", "Computed disallowed: cage 7 × E ÷ (D+E)"),
  rc("d8", "Cage 8 less computed", "d"),
  rc("suggK", "Computed disallowed: K × E ÷ (D+E)"),
  rc("d8A", "Cage 8A less computed", "d"),
  rc("impliedRate", "Implied VAT rate on suspended purchases (K ÷ J)", "pct"),
  rf("ledger_exports", "Exports as per ledger"),
  rc("dExp", "Difference to zero rated supplies", "d"),
  rf("ledger_local_sales", "Local sales as per ledger"),
  rc("dLoc", "Difference to exempt supplies", "d"),
  rf("ledger_imports", "Imports VAT as per ledger"),
  rc("dImp", "Difference to deferred tax", "d"),
  rc("sched", "Input schedule VAT total", undefined, true),
  rc("dSched", "Difference to local purchases tax", "d", true),
  rc("ledgerClaimed", "Claimed from ledger invoices", undefined, true),
  rc("expRecon", "Exports per Export reconciliation (net sales)", undefined, true),
  rc("dExpRecon", "Zero rated supplies, goods (D) less exports per reconciliation", "d", true),
  rc("impRecon", "Imports per Import Register (value for VAT per customs)", undefined, true),
  rc("dImpRecon", "Imports, value (H) less imports per register", "d", true),
  rc("locRecon", "Local purchases per IRD input schedule (value of purchase)", undefined, true),
  rc("dLocRecon", "Local purchases, value (I) less input schedule value", "d", true),
];
export const RET_BY = new Map<RetKey, RetCol>(RET_COLS.map((x) => [x.key, x]));

/** Whether a key is one of the VAT reconciliation lines. */
export const isRetKey = (k: string): k is RetKey => RET_BY.has(k as RetKey);
