/**
 * "Download VAT data" and "Download TIEP data": every tab of a module in one Excel workbook.
 * Each loads its data afresh (so it works from any page) and leaves out the sheets of tabs the user may not view.
 */
import * as XLSX from "xlsx";
import type { Db } from "./supabase/schema";
import {
  loadCustomsEntries,
  loadExportSales,
  loadFiling,
  loadInvoices,
  loadIrdStatus,
  loadReturns,
  loadScheduleLines,
  loadSubmissions,
  type FilingData,
  type IrdStatusData,
} from "./data";
import { exportWorkbook } from "./export";
import { listingWorkbook, loadListing, type CusdecRow } from "./cusdecListing";
import { mLabel, monthKey, monthsBetween, monthsFor, monthsOf, periodCode, yearLabel } from "./format";
import { cm, matrix, monthWise, pm, returnVsLedger, tiles } from "./reports";
import { cusdecsAvailability, periodLabel, schedulesText, type ScheduleSubmission } from "./submissions";
import { IRD_STATUS_LABEL, type Invoice, type ScheduleLine, type VatReturn } from "./types";
import type { Perm, TabKey } from "./permissions";
import { loadTiep, type TiepData } from "./tiep/data";
import {
  NO_GROUP,
  allocLiab,
  buildRegister,
  byFy,
  canRows,
  byGroup,
  r4,
  stdShort,
  todayISO,
  totals,
  type Cancellation,
  type TiepLine,
} from "./tiep/model";
import { MUD_DEFAULTS, buildInvoiceViews, computeProposals, mudRef, queueSubjects, type TiepInvoice } from "./tiep/invoices";

type Cell = string | number | boolean | null | undefined;
type CanView = (tab: TabKey) => boolean;

/** Sheet names: at most 31 characters, unique within the workbook. */
function addSheet(wb: XLSX.WorkBook, name: string, head: string[], rows: Cell[][]) {
  const ws = XLSX.utils.aoa_to_sheet([head, ...rows.map((r) => r.map((c) => (c == null ? "" : c)))]);
  ws["!cols"] = head.map((h) => ({ wch: Math.min(40, Math.max(10, h.length + 2)) }));
  XLSX.utils.book_append_sheet(wb, ws, name.slice(0, 31));
}

/** Tables of a migration not yet run come back empty instead of failing the whole download. */
const missingOk = <T>(p: Promise<T>, empty: T): Promise<T> =>
  p.catch((e: unknown) => {
    if (e instanceof Error && /schema cache|does not exist|relation .* not found/i.test(e.message)) return empty;
    throw e;
  });

const stamp = () => new Date().toISOString().slice(0, 10);
const fileSafe = (s: string) => s.replace(/[\\/:*?"<>|]+/g, "-").replace(/\s+/g, " ").trim();

// ---- VAT ------------------------------------------------------------------------------------------------------

/**
 * Every VAT tab in one workbook: the tax-year tabs (Summary, Invoice listing, IRD input schedule, Export
 * reconciliation, Import Register, VAT returns) for `year`, and the all-period registers (Return filing,
 * IRD status, Schedule submissions).
 */
export async function vatAllWorkbook(
  sb: Db,
  companyId: string,
  companyName: string,
  year: number,
  canView: CanView,
): Promise<{ wb: XLSX.WorkBook; filename: string }> {
  const emptyFiling: FilingData = { returns: [], documents: [] };
  const emptyIrd: IrdStatusData = { returns: [], statuses: [], vouchers: [], options: [] };
  const [invoices, schedule, returns, exports, importEntries, filing, ird, submissions, cusdecs] = await Promise.all([
    loadInvoices(sb, companyId, year),
    loadScheduleLines(sb, companyId, year),
    loadReturns(sb, companyId, year),
    missingOk(loadExportSales(sb, companyId, year), []),
    missingOk(loadCustomsEntries(sb, "import", companyId), []),
    canView("filing") ? missingOk(loadFiling(sb, companyId), emptyFiling) : emptyFiling,
    canView("ird_status") ? missingOk(loadIrdStatus(sb, companyId), emptyIrd) : emptyIrd,
    canView("submissions") ? missingOk(loadSubmissions(sb, companyId), [] as ScheduleSubmission[]) : [],
    canView("cusdecs") ? missingOk(loadListing(sb, companyId), [] as CusdecRow[]) : [],
  ]);

  const months = monthsFor(year, [
    ...invoices.map(pm),
    ...invoices.map(cm),
    ...schedule.map((s) => monthKey(s.return_month)),
    ...returns.map((s) => monthKey(s.return_month)),
  ]);
  const yearInvoices = invoices.filter((r) => months.includes(pm(r)));
  const wb = XLSX.utils.book_new();

  if (canView("summary")) summarySheets(wb, yearInvoices, invoices, schedule, returns, months);

  // The year sheets in the layout of the existing Export to Excel, each kept only if its tab may be viewed.
  const base = exportWorkbook(year, invoices, schedule, returns, exports, importEntries).wb;
  const baseTab: Record<string, TabKey> = {
    "Invoice Listing": "invoices",
    "IRD Submitted Input": "schedule",
    "Export Reconciliation": "exports",
    "Import Register": "imports",
    "VAT Returns": "returns",
  };
  for (const name of base.SheetNames) {
    const tab = baseTab[name];
    if (tab && !canView(tab)) continue;
    XLSX.utils.book_append_sheet(wb, base.Sheets[name], name);
  }

  if (canView("filing")) filingSheet(wb, filing);
  if (canView("ird_status")) irdSheet(wb, ird);
  if (canView("submissions")) submissionsSheet(wb, submissions);
  if (canView("cusdecs")) cusdecSheets(wb, cusdecs);

  if (!wb.SheetNames.length) addSheet(wb, "No data", ["You have no access to any VAT tab for this company."], []);
  return { wb, filename: fileSafe(`VAT data ${companyName} ${yearLabel(year).replace("/", "-")} ${stamp()}.xlsx`) };
}

function summarySheets(wb: XLSX.WorkBook, yearInvoices: Invoice[], invoices: Invoice[], schedule: ScheduleLine[], returns: VatReturn[], months: string[]) {
  const t = tiles(yearInvoices);
  const rows: Cell[][] = [
    ["Ledger input VAT", t.total.count, t.total.amount],
    ["Claimed", t.claimed.count, t.claimed.amount],
    ["Not claimed", t.notClaimed.count, t.notClaimed.amount],
    ["Unclaimed, original invoice held", t.originalHeld.count, t.originalHeld.amount],
    [],
    ["Month-wise by posting date", "Invoices", "Total", "Claimed (no.)", "Claimed amount", "Unclaimed (no.)", "Unclaimed amount", "Originals held"],
  ];
  const mw = monthWise(yearInvoices, months);
  for (const r of [...mw.rows, mw.total])
    rows.push([r.month === "Total" ? "Total" : mLabel(r.month), r.invoices, r.total, r.claimedCount, r.claimedAmount, r.unclaimedCount, r.unclaimedAmount, r.originalHeld]);
  rows.push([], ["VAT return against ledger", "Schedule lines", "Schedule VAT", "Local purchases tax (return)", "Ledger balance posted", "Claimed from ledger", "Schedule VAT not in ledger"]);
  const rv = returnVsLedger(yearInvoices, invoices, schedule, returns, months);
  for (const r of [...rv.rows, rv.total])
    rows.push([r.month === "Total" ? "Total" : mLabel(r.month), r.lines, r.scheduleVat, r.localTax ?? "not entered", r.ledgerPosted, r.claimedFromLedger, r.notInLedger]);
  const mx = matrix(yearInvoices, months, schedule);
  rows.push([], ["Posting month \\ claimed month", ...mx.columns.map(mLabel), "Not claimed", "Total"]);
  for (const r of [...mx.rows, mx.total])
    rows.push([r.month === "Total" ? "Total" : mLabel(r.month), ...mx.columns.map((c) => r.byClaimMonth[c]), r.notClaimed, r.total]);
  addSheet(wb, "Summary", ["Item", "Count", "Amount (LKR)"], rows);
}

const FIRST_PERIOD = "2020-01";

/** Every month from Jan 2020 to this month or the latest with data, newest first (as on the tabs). */
function periodMonths(dataMonths: string[]): string[] {
  const latest = [new Date().toISOString().slice(0, 7), ...dataMonths].sort().pop()!;
  return monthsBetween(FIRST_PERIOD, latest).reverse();
}

function filingSheet(wb: XLSX.WorkBook, f: FilingData) {
  const ret = new Map(f.returns.map((r) => [monthKey(r.return_month), r]));
  const doc = (k: string, kind: string) => f.documents.find((d) => monthKey(d.return_month) === k && d.kind === kind);
  const ks = periodMonths([...f.returns.map((r) => monthKey(r.return_month)), ...f.documents.map((d) => monthKey(d.return_month))]);
  addSheet(
    wb,
    "Return Filing",
    ["Period code", "Taxable period", "Submitted on", "Data uploaded", "Return uploaded", "Return file", "Acknowledgement uploaded", "Acknowledgement file"],
    ks.map((k) => {
      const r = ret.get(k);
      const rd = doc(k, "return");
      const ad = doc(k, "acknowledgement");
      return [periodCode(k), mLabel(k), r?.submitted_on, r ? "Yes" : "No", rd ? "Yes" : "No", rd?.filename, ad ? "Yes" : "No", ad?.filename];
    }),
  );
}

function irdSheet(wb: XLSX.WorkBook, d: IrdStatusData) {
  const label = (s: string | null) =>
    !s ? "Not set" : ((IRD_STATUS_LABEL as Record<string, string>)[s] ?? d.options.find((o) => o.id === s)?.label ?? "Unknown status");
  const n = (v: number | null | undefined) => +(v ?? 0) || 0;
  const ret = new Map(d.returns.map((r) => [monthKey(r.return_month), r]));
  const st = new Map(d.statuses.map((s) => [monthKey(s.return_month), s]));
  const vo = new Map(d.vouchers.map((v) => [monthKey(v.return_month), v]));
  const rows = periodMonths(d.returns.map((r) => monthKey(r.return_month))).map((k): Cell[] => {
    const r = ret.get(k);
    const s = st.get(k);
    const v = vo.get(k);
    const updated = [s?.updated_at, v?.uploaded_at].filter(Boolean).sort().pop();
    return [
      periodCode(k),
      mLabel(k),
      r ? n(r.imports_deferred) : null,
      r ? n(r.gross_refund) : null,
      r ? -n(r.net_refund_payable) : null,
      r ? n(r.imports_upfront) + n(r.local_tax) - n(r.disallowed) - n(r.disallowed_suspended) + n(r.monthly_payments) : null,
      r ? n(r.disallowed) : null,
      label(s?.status ?? null),
      s?.voucher_date,
      s?.voucher_value,
      v ? v.filename : "",
      s?.remarks,
      updated ? updated.slice(0, 16).replace("T", " ") : "",
    ];
  });
  const sumCol = (i: number) => rows.reduce((a, r) => a + (typeof r[i] === "number" ? (r[i] as number) : 0), 0);
  rows.push(["", "Total", sumCol(2), sumCol(3), sumCol(4), sumCol(5), sumCol(6), "", "", sumCol(9), "", "", ""]);
  addSheet(
    wb,
    "IRD Status",
    ["Period code", "Taxable period", "Deferred import VAT", "Refund due", "Net refund", "Input tax less tax paid", "Disallowed local input (8)", "Status", "Date of credit voucher",
      "Value of credit voucher", "Credit voucher file", "Remarks", "Last updated"],
    rows,
  );
}

function submissionsSheet(wb: XLSX.WorkBook, subs: ScheduleSubmission[]) {
  const rows = [...subs].sort((a, b) => b.period_code.localeCompare(a.period_code));
  addSheet(
    wb,
    "Schedule Submissions",
    ["Selected", "Period code", "Period", "Deferred input VAT", "Sch 1 Output", "Sch 2 Input VAT", "Sch 3 Import VAT", "Sch 4 Credit/Debit Notes",
      "Sch 6 Article Export", "Sch 7 Service Export", "Schedules submitted", "SVAT 06", "RMI", "Return availability", "Cusdecs availability",
      "Sch 6 CusDecs", "CusDecs in register", "Remarks"],
    rows.map((r) => [r.selected ? "Yes" : "", Number(r.period_code), periodLabel(r.period_code), r.deferred_input_vat, r.sch1, r.sch2_input_vat ?? r.sch2_note,
      r.sch3, r.sch4, r.sch6, r.sch7, schedulesText(r), r.svat06, r.rmi, r.return_availability, cusdecsAvailability(r), r.sch6_cusdecs,
      r.cusdecs_in_register, r.remarks]),
  );
}

/** Export and Import CusDecs, all years, in the Customs report layout (as the CusDecs tab downloads them). */
function cusdecSheets(wb: XLSX.WorkBook, rows: CusdecRow[]) {
  for (const d of ["export", "import"] as const) {
    const of = rows.filter((r) => r.direction === d).sort((a, b) => a.cusdec_date.localeCompare(b.cusdec_date));
    const ws = listingWorkbook(d, of).Sheets[d === "export" ? "Report_EX" : "Report_IM"];
    XLSX.utils.book_append_sheet(wb, ws, d === "export" ? "Export CusDecs" : "Import CusDecs");
  }
}

// ---- TIEP -----------------------------------------------------------------------------------------------------

/** The import lines with balances and the invoice views, worked out as TiepProvider does. */
function deriveTiep(data: TiepData) {
  const periodDays = data.settings?.period_days ?? 365;
  const asAt = data.settings?.as_at ?? todayISO();
  const productMap = data.settings?.product_map ?? {};
  const opts = { periodDays, asAt, cusdocs: data.cusdocs, feedmap: data.feedmap };
  const reg0 = buildRegister(data.entries, data.exts, data.cancels, opts);
  const lines0 = reg0.lines;
  const { invoices, groups } = buildInvoiceViews(data, { standards: data.standards, skus: data.skus, productMap });
  const proposals = computeProposals(queueSubjects(invoices, groups), data.standards, lines0);
  const reg = proposals.xqty.size ? buildRegister(data.entries, data.exts, data.cancels, { ...opts, xqty: proposals.xqty }) : reg0;
  return { lines: reg.lines, calloc: reg.calloc, splitKeys: reg.splitKeys, invoices, groups, proposals, asAt, periodDays };
}

/** Every TIEP tab in one workbook. */
export async function tiepAllWorkbook(
  sb: Db,
  companyId: string,
  companyName: string,
  perm: (tab: TabKey) => Perm,
): Promise<{ wb: XLSX.WorkBook; filename: string }> {
  const can: CanView = (t) => perm(t).view;
  const data = await loadTiep(sb, companyId);
  const { lines, calloc, splitKeys, invoices, groups, proposals, asAt, periodDays } = deriveTiep(data);
  const lineOf = new Map(lines.map((r) => [r.key, r]));
  const liabOf = (key: string, qty: number) => allocLiab(lineOf.get(key), qty);
  // As on the Cancellation Ledger: the posting's own duty, else its share of the line(s) it is on.
  const postingLiab = (c: Cancellation) => c.duty ?? canRows(c, lineOf, calloc, splitKeys).reduce((a, x) => a + allocLiab(x.r, x.q), 0);
  const wb = XLSX.utils.book_new();

  if (can("tiep_summary")) {
    const rows: Cell[][] = [];
    for (const t of totals(lines, "", false).rows)
      rows.push([t.label, r4(t.q), Math.round(t.cid), Math.round(t.pal), Math.round(t.sscl), Math.round(t.duty), Math.round(t.vat), Math.round(t.total)]);
    rows.push([], ["By material group", "UOM", "Lines", "Pending", "Qty imported", "Qty cancelled", "Qty planned", "Balance", "Suspended (LKR)", "Outstanding (LKR)", "Overdue lines"]);
    for (const g of byGroup(lines)) rows.push([g.grp, g.uom, g.n, g.pn, r4(g.q), r4(g.c), r4(g.p), r4(g.b), Math.round(g.s), Math.round(g.o), g.od]);
    rows.push([], ["By financial year", "Lines", "Open lines", "Suspended (LKR)", "Outstanding (LKR)", "Overdue lines"]);
    for (const f of byFy(lines)) rows.push([f.fy, f.n, f.op, Math.round(f.s), Math.round(f.o), f.od]);
    rows.push([], ["As at", asAt], ["Cancellation period (days)", periodDays]);
    addSheet(wb, "Summary", ["Totals", "Qty", "CID", "PAL", "SSCL", "Duty", "VAT", "Total"], rows);
  }

  if (can("tiep_register"))
    addSheet(
      wb,
      "Import Register",
      ["Line ID", "FIFO", "CusDec", "Regime", "Date", "Financial year", "Invoice no", "Item no", "HS code", "Description", "Supplier", "Material group",
        "Sub group", "Category", "Cancellation required", "UOM", "Qty imported", "Qty cancelled", "Qty planned", "Pending confirmation", "Balance",
        "Currency", "Invoice value (FC)", "Customs value", "CID", "PAL", "SSCL", "VAT", "Duties suspended", "VAT deferred", "Suspended total",
        "Outstanding", "Due", "Status", "Overdue", "Remarks"],
      [...lines]
        .sort((a, b) => (a.dn || 0) - (b.dn || 0))
        .map((r: TiepLine) => [r.label, r.fifo, r.cusdec, r.lineId === "Local" ? "TIEP - local purchase" : r.tiep ? "TIEP - duty suspended" : "Duty paid",
          r.date, r.fy, r.inv, r.item, r.hs, r.desc, r.sup, r.grp || NO_GROUP, r.sub, r.cat, r.req, r.uom, r.pending ? "" : r4(r.qty), r4(r.cqty),
          r4(r.pqty), r4(r.xqty), r.bal == null ? "" : r4(r.bal), r.cur, r.invfc, r.cval, r.cid, r.pal, r.sscl, r.vat, Math.round(r.dsus),
          Math.round(r.vdef), Math.round(r.tsus), Math.round(r.osv), r.due, r.status, r.overdue ? "Yes" : "", r.rem]),
    );

  const batchOf = new Map(data.batches.map((b) => [b.id, b]));
  if (can("tiep_ledger")) {
    const typeLabel = (c: Cancellation) => (c.source === "logbook" ? "Logbook" : c.type === "local" ? "Local sale" : "Export");
    addSheet(
      wb,
      "Cancellation Ledger",
      ["Ref", "Seq", "Type", "Status", "Date", "Export invoice / batch", "Export CusDec", "Cancellation entry", "Cancellation date", "Import CusDec",
        "Import invoice", "Item no", "Item", "HS code", "Qty", "UOM", "Liability (LKR)", "Source", "Remarks"],
      [...data.cancels]
        .sort((a, b) => a.ref.localeCompare(b.ref) || a.seq - b.seq)
        .map((c) => [c.ref, c.seq, typeLabel(c), c.status, c.type === "local" ? (c.cancel_date ?? c.posting_date) : c.posting_date,
          c.type === "local" ? ((c.batch_id ? batchOf.get(c.batch_id)?.name : c.product) ?? "") : c.exp_inv, c.exp_cusdec, c.cancel_cusdec, c.cancel_date,
          c.cusdec_no, c.invoice_no, c.item_no, c.item ?? c.grp, c.hs, r4(c.qty), c.uom, Math.round(postingLiab(c)),
          c.source, c.remarks]),
    );
  }

  if (can("tiep_status_local"))
    addSheet(
      wb,
      "Local Sales Batches",
      ["Batch", "Ref", "Start", "End", "Sold qty", "Duty amount", "Status", "Cancellation entry", "Cancellation date", "Notes"],
      data.batches.map((b) => [b.name, b.ref, b.start_date, b.end_date, b.sold_qty, b.duty_amount, b.status, b.cancel_cusdec, b.cancel_date, b.notes]),
    );

  // Liability of an invoice or group: its saved MUD's claims, else its FIFO proposals.
  const propBy = new Map<string, number>();
  for (const x of proposals.props) propBy.set(x.subjectId, (propBy.get(x.subjectId) ?? 0) + x.duty);
  const cfg = { ...MUD_DEFAULTS, ...(data.settings?.mud_config ?? {}) };
  const invSheet = (type: "Export" | "Local", tab: TabKey, name: string) => {
    if (!can(tab)) return;
    const mine = invoices.filter((v) => v.inv.type === type);
    addSheet(
      wb,
      name,
      ["Invoice", "Date", "Status", "MUD ref", "Export CusDec", "Customer / consignee", "Standard", "Lines", "Qty sold (kg)", "Whole fish (kg)",
        "FOB (FC)", "FOB (LKR)", "Liability (LKR)", "Group"],
      mine.map((v: TiepInvoice) => {
        const m = v.group ?? v.mud;
        const liab =
          !m || m.status === "draft"
            ? (propBy.get(v.group ? v.group.id : v.inv.id) ?? 0)
            : (m.mud?.claims ?? []).reduce((a, c) => a + c.alloc.reduce((s, x) => s + (x.liab ?? liabOf(x.key, x.qty)), 0), 0);
        return [v.inv.invoice_no, v.inv.invoice_date, v.status, m?.status === "saved" ? mudRef(cfg, v.inv.invoice_no, m) : "", v.exportE,
          v.ext?.pl?.consignee ?? v.inv.customer, v.calc.std ? stdShort(v.calc.std) : "", v.calc.lines.length, Math.round(v.calc.tot.qty * 100) / 100,
          Math.round(v.calc.tot.raw * 100) / 100, v.inv.fob_fc, v.inv.fob_lkr, Math.round(liab), v.group?.group_name ?? ""];
      }),
    );
  };
  invSheet("Export", "tiep_exports", "Exports Register");
  invSheet("Local", "tiep_local", "Local Sales Register");

  // Saved MUD claims, one row per import line drawn on.
  const mudRows: Cell[][] = [];
  const invNo = new Map(invoices.map((v) => [v.inv.id, v.inv.invoice_no]));
  for (const m of data.muds) {
    if (m.status !== "saved" || !m.mud) continue;
    if (!can(m.type === "Export" ? "tiep_exports" : "tiep_local")) continue;
    const subject = m.kind === "group" ? (m.group_name ?? "") : (invNo.get(m.sales_invoice_id ?? "") ?? "");
    for (const c of m.mud.claims)
      for (const a of c.alloc) {
        const r = lineOf.get(a.key);
        mudRows.push([m.mud.ref, m.type, subject, m.mud.exportE, m.mud.savedAt?.slice(0, 10), c.label, c.hs, c.uom, c.req, r?.label ?? "", r?.cusdec ?? a.key,
          r?.date ?? "", r4(a.qty), Math.round(a.liab ?? liabOf(a.key, a.qty)), m.writeoff ? "Yes" : ""]);
      }
  }
  if (can("tiep_exports") || can("tiep_local"))
    addSheet(
      wb,
      "MUD Claims",
      ["MUD ref", "Type", "Invoice / group", "Export CusDec", "Saved on", "Claim", "HS code", "UOM", "Qty required", "Import line", "Import CusDec",
        "Import date", "Qty drawn", "Liability (LKR)", "Write-off recorded"],
      mudRows,
    );
  if (groups.length && can("tiep_local"))
    addSheet(
      wb,
      "MUD Groups",
      ["Group", "Type", "Date", "Status", "Invoices"],
      groups.map((g) => [g.mud.group_name, g.mud.type, g.date, g.status, g.members.map((v) => v.inv.invoice_no).join(", ")]),
    );

  if (can("tiep_settings_standards")) {
    const rows: Cell[][] = [];
    for (const s of data.standards) {
      const head = [stdShort(s), s.valid_from, s.valid_to];
      for (const y of s.yields) rows.push([...head, "Yield", y.product, y.hs, "", "", r4(y.yield), "", ""]);
      for (const m of s.materials) rows.push([...head, "Material", m.mat, m.hs, m.uom, m.grp + (m.sub ? " / " + m.sub : ""), m.annual, m.perKg, m.stage]);
      for (const q of s.mud) rows.push([...head, "MUD line", q.label, q.hs, q.uom, q.grp, q.per1000, "", q.basis]);
      for (const p of s.packing ?? [])
        for (const it of p.items) rows.push([...head, "Packing " + (p.spec ?? ""), it.material, it.hs, it.uom ?? "", p.product, it.annualQty, p.outputKg, it.size ?? ""]);
    }
    addSheet(
      wb,
      "Conversion Standards",
      ["Standard", "Valid from", "Valid to", "Section", "Product / material", "HS code", "UOM", "Group / product", "Yield / annual / per 1000 / annual qty",
        "Per kg / output kg", "Stage / basis / size"],
      rows,
    );
  }

  if (can("tiep_settings_items"))
    addSheet(
      wb,
      "Item Master",
      ["Item No", "System item (invoice description)", "TIEP item", "Status", ...data.standards.map((s) => `Item used under ${stdShort(s)}`), "Confirmed", "Notes"],
      [...data.skus]
        .sort((a, b) => a.item.localeCompare(b.item))
        .map((x) => [x.code, x.item, x.tiep, x.status, ...data.standards.map((s) => x.alt?.[s.id] ?? x.tiep ?? ""), x.confirmed ? "Yes" : "", x.notes]),
    );

  if (can("tiep_settings_feedmap"))
    addSheet(wb, "Fish Feed Mapping", ["Supplier", "Item", "Sub group"], data.feedmap.map((f) => [f.supplier, f.item, f.sg]));

  if (can("tiep_settings_mapmud"))
    addSheet(
      wb,
      "MUD Lines on File",
      ["MUD", "Invoice", "Export CusDec", "Date", "Code", "Qty", "Description", "Yield printed", "Yield used", "Notes"],
      data.mudhist.map((h) => [h.mud, h.inv_no, h.export_e, h.mud_date, h.code, h.qty, h.mud_desc, h.yield_printed, h.yield_used, h.notes]),
    );

  if (can("tiep_status_logbook"))
    addSheet(
      wb,
      "Logbook",
      ["CusDec", "Date", "Reg", "Qty", "Used", "Balance", "Liability", "Balance liability", "Note"],
      data.logbook.map((l) => [l.cd, l.cd_date, l.reg, l.qty, l.used, l.bal, l.liab, l.bal_liab, l.note]),
    );

  if (can("tiep_settings_documents"))
    addSheet(
      wb,
      "Documents",
      ["Title", "Kind", "Date", "Valid from", "Valid to", "Ref", "File", "Notes"],
      data.documents.map((d) => [d.title, d.kind, d.doc_date, d.valid_from, d.valid_to, d.ref, d.file_name, d.notes]),
    );

  if (can("tiep_settings_general"))
    addSheet(
      wb,
      "General Settings",
      ["Setting", "Value"],
      [
        ["Cancellation period (days)", periodDays],
        ["As-at date", data.settings?.as_at ?? "(today)"],
        ["Bank guarantee", data.settings?.guarantee],
      ],
    );

  if (!wb.SheetNames.length) addSheet(wb, "No data", ["You have no access to any TIEP tab for this company."], []);
  return { wb, filename: fileSafe(`TIEP data ${companyName} ${stamp()}.xlsx`) };
}
