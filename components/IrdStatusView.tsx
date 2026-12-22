"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import { useApp } from "./AppShell";
import { DocActions, IconLegend, docIcons } from "./DocActions";
import CellInput from "./CellInput";
import { Modal } from "./tiep/ui";
import { ClearFilters, FilterRow, useColumnFilters, type ColumnSpec } from "./ColumnFilters";
import { fmt, mLabel, monthKey, periodCode, sum } from "@/lib/format";
import { fetchAll, loadIrdStatus, loadSubmissions, type IrdStatusData } from "@/lib/data";
import { agreed } from "@/lib/reports";
import { DOC_ACCEPT, documentUrl, isMissingTable, removeDocument, uploadDocument } from "@/lib/documents";
import {
  IRD_STATUS_LABEL,
  type IrdBuiltinStatus,
  type IrdStatus,
  type IrdStatusOption,
  type IrdStatusValue,
  type ReturnDocument,
} from "@/lib/types";
import { loadPeriodDocuments, type PeriodDocument } from "@/lib/periodDocs";
import { schedulesSubmitted, schedulesText, type ScheduleSubmission } from "@/lib/submissions";
import PeriodDialog from "./PeriodDialog";
import { useReturnLines } from "./useReturnLines";
import { FIRST_PERIOD, RET_BY, RET_COLS, buildPeriodRows, type PeriodRow, type RetKey } from "@/lib/irdPeriods";

/** Schedule submissions, period documents and filed returns / acknowledgements behind the Schedules column. */
interface PeriodExtras {
  subs: Map<string, ScheduleSubmission>; // by period code
  docs: Map<string, PeriodDocument[]>; // by YYYY-MM
  filed: Map<string, ReturnDocument[]>; // by YYYY-MM
  /** Migration 0038 not run yet. */
  noDocs: boolean;
}
const NO_EXTRAS: PeriodExtras = { subs: new Map(), docs: new Map(), filed: new Map(), noDocs: false };

/** Page outline icon for the Schedules column. */
const PageIcon = () => (
  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true">
    <path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8z" />
    <path d="M14 3v5h5M8.5 13h7M8.5 16.5h7" />
  </svg>
);

const BUILTIN = Object.keys(IRD_STATUS_LABEL) as IrdBuiltinStatus[];
/** "" all, "data" with return data, "unset" no status, otherwise a status key. */
type Filter = string;
type Order = "updated" | "period";


/** Number -> "1,234,567.89" for the value box; "" for null. */
const fmtIn = (n: number | null | undefined) => (n == null ? "" : Number(n).toLocaleString("en-LK", { maximumFractionDigits: 2 }));

type ColKey =
  | "period_code"
  | "taxable_period"
  | "deferred"
  | "refund"
  | "net_refund"
  | "input_less_paid"
  | "disallowed_local"
  | "status"
  | "schedules"
  | "voucher_date"
  | "voucher_value"
  | "voucher"
  | "remarks"
  | "updated"
  | RetKey;

const isRet = (k: ColKey): k is RetKey => RET_BY.has(k as RetKey);

/** Columns in their default order: heading, name in the Columns panel, and the filter box under the heading. */
const COLS: { key: ColKey; head: string; name: string; num?: boolean; filter: string | null }[] = [
  { key: "period_code", head: "Period code", name: "Period code", filter: "Period code" },
  { key: "taxable_period", head: "Taxable period", name: "Taxable period", filter: "Taxable period" },
  { key: "deferred", head: "Deferred import VAT (4)", name: "Deferred import VAT (4)", num: true, filter: "Deferred import VAT" },
  { key: "refund", head: "Refund due (15)", name: "Refund due (15)", num: true, filter: "Refund due" },
  { key: "net_refund", head: "Net refund (18)", name: "Net refund (18)", num: true, filter: "Net refund" },
  { key: "input_less_paid", head: "Input tax less tax paid (5+6−8−8A+Q)", name: "Input tax less tax paid", num: true, filter: "Input tax less tax paid" },
  { key: "disallowed_local", head: "Disallowed local input (8)", name: "Disallowed local input (8)", num: true, filter: "Disallowed local input" },
  { key: "status", head: "Status", name: "Status", filter: "Status" },
  { key: "schedules", head: "Schedules", name: "Schedules", filter: null },
  { key: "voucher_date", head: "Date of credit voucher", name: "Date of credit voucher", filter: "Date of credit voucher" },
  { key: "voucher_value", head: "Value of credit voucher", name: "Value of credit voucher", num: true, filter: "Value of credit voucher" },
  { key: "voucher", head: "Credit voucher", name: "Credit voucher", filter: "Credit voucher (yes / no / file name)" },
  { key: "remarks", head: "Remarks", name: "Remarks", filter: "Remarks" },
  { key: "updated", head: "Last updated", name: "Last updated", filter: "Last updated" },
  ...RET_COLS.map((x) => ({ key: x.key as ColKey, head: x.name, name: x.name, num: true, filter: x.name })),
];
/** Always first and kept in view while the table scrolls sideways. */
const PINNED: ColKey[] = ["period_code", "taxable_period"];
const PIN_CLASS: Partial<Record<ColKey, string>> = { period_code: "pin pin0", taxable_period: "pin pin1" };

const colClass = (c: (typeof COLS)[number]) => [c.num ? "num" : "", PIN_CLASS[c.key] ?? ""].join(" ").trim();
const filterSpec = (c: (typeof COLS)[number]): ColumnSpec => ({
  key: c.key,
  label: c.filter ?? c.name,
  num: c.num,
  none: c.filter == null,
  className: colClass(c),
});
/** Filter boxes of every column (the row shown follows the user's layout). */
const IRD_COLUMNS: ColumnSpec[] = COLS.map(filterSpec);

/** A user's table layout: column order, hidden columns and the sort, kept in this browser. */
interface Layout {
  order: ColKey[];
  hidden: ColKey[];
  sort: { key: ColKey; dir: 1 | -1 } | null;
}
const DEFAULT_LAYOUT: Layout = { order: COLS.map((c) => c.key), hidden: [], sort: null };

/** A saved layout made whole: unknown columns dropped, columns added since put back at their default place. */
function normLayout(v: unknown): Layout {
  const l = (v ?? {}) as Partial<Layout>;
  const known = new Set(COLS.map((c) => c.key));
  const order = (Array.isArray(l.order) ? l.order : []).filter((k): k is ColKey => known.has(k as ColKey));
  for (const [i, c] of COLS.entries()) if (!order.includes(c.key)) order.splice(Math.min(i, order.length), 0, c.key);
  const hidden = (Array.isArray(l.hidden) ? l.hidden : []).filter((k): k is ColKey => known.has(k as ColKey) && !PINNED.includes(k as ColKey));
  const sort = l.sort && known.has(l.sort.key) && (l.sort.dir === 1 || l.sort.dir === -1) ? l.sort : null;
  return { order: [...PINNED, ...order.filter((k) => !PINNED.includes(k))], hidden, sort };
}

/** The layout saved for this user in this browser, and a setter that saves it. */
function useLayout(userId: string) {
  const key = `vat.irdStatus.layout.${userId}`;
  const [layout, setState] = useState<Layout>(DEFAULT_LAYOUT);
  useEffect(() => {
    try {
      const s = localStorage.getItem(key);
      if (s) setState(normLayout(JSON.parse(s)));
    } catch {
      /* storage unavailable or unreadable: default layout */
    }
  }, [key]);
  const setLayout = useCallback(
    (f: (l: Layout) => Layout) =>
      setState((l) => {
        const next = normLayout(f(l));
        try {
          localStorage.setItem(key, JSON.stringify(next));
        } catch {
          /* ignore */
        }
        return next;
      }),
    [key],
  );
  return [layout, setLayout] as const;
}

/** A remark on a taxable period (ird_status_comments, migration 0028). */
interface PeriodComment {
  id: string;
  return_month: string;
  body: string;
  created_at: string;
  author_email: string | null;
}

/** "11 Nov 2026, 14:05" from an ISO time. */
const timeLabel = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

/** "11 Nov 2026" from an ISO time. */
const dayLabel = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "";

export default function IrdStatusView() {
  const { supabase, company, user, perm, isAdmin, flash } = useApp();
  const p = perm("ird_status");
  const [data, setData] = useState<IrdStatusData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("");
  const [order, setOrder] = useState<Order>("updated");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [busy, setBusy] = useState<string | null>(null); // month while a row is saving
  const [manage, setManage] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const target = useRef<string | null>(null);
  // Comments per period, newest first; null until loaded. Without migration 0028 the remark stays one free-text box.
  const [comments, setComments] = useState<PeriodComment[] | null>(null);
  const [noComments, setNoComments] = useState(false);
  const [thread, setThread] = useState<string | null>(null); // month whose comments are open

  const loadComments = useCallback(async () => {
    if (!company) return setComments([]);
    const { data: rows, error: err } = await supabase
      .from("ird_status_comments")
      .select("id,return_month,body,created_at,author_email")
      .eq("company_id", company.id)
      .order("created_at", { ascending: false })
      .range(0, 9999);
    if (err) {
      setNoComments(/schema cache|does not exist|not find/i.test(err.message));
      setComments([]);
      return;
    }
    setNoComments(false);
    setComments((rows as PeriodComment[]) ?? []);
  }, [supabase, company]);

  const commentsOf = useMemo(() => {
    const by = new Map<string, PeriodComment[]>();
    for (const c of comments ?? []) {
      const k = monthKey(c.return_month);
      by.set(k, [...(by.get(k) ?? []), c]);
    }
    return by;
  }, [comments]);

  // Behind the Schedules column: schedule submissions, period documents (migration 0038) and filed returns.
  // Each falls back to empty, so the tab keeps working without them (or without access to them).
  const [extras, setExtras] = useState<PeriodExtras>(NO_EXTRAS);
  const [periodOpen, setPeriodOpen] = useState<string | null>(null); // month whose pop-up is open
  const loadExtras = useCallback(async () => {
    if (!company) return setExtras(NO_EXTRAS);
    let noDocs = false;
    const [subs, docs, filed] = await Promise.all([
      loadSubmissions(supabase, company.id).catch(() => [] as ScheduleSubmission[]),
      loadPeriodDocuments(supabase, company.id).catch((e: unknown) => {
        noDocs = isMissingTable(e);
        return [] as PeriodDocument[];
      }),
      fetchAll<ReturnDocument>((a, b) =>
        supabase.from("return_documents").select("*").eq("company_id", company.id).in("kind", ["return", "acknowledgement"]).range(a, b),
      ).catch(() => [] as ReturnDocument[]),
    ]);
    const group = <T,>(list: T[], key: (x: T) => string) => {
      const m = new Map<string, T[]>();
      for (const x of list) m.set(key(x), [...(m.get(key(x)) ?? []), x]);
      return m;
    };
    setExtras({
      subs: new Map(subs.map((s) => [s.period_code, s])),
      docs: group(docs, (d) => d.period),
      filed: group(filed, (d) => monthKey(d.return_month)),
      noDocs,
    });
  }, [supabase, company]);

  const load = useCallback(async () => {
    if (!company) {
      setData({ returns: [], statuses: [], vouchers: [], options: [] });
      return;
    }
    try {
      const [d] = await Promise.all([loadIrdStatus(supabase, company.id), loadComments(), loadExtras()]);
      setData(d);
      setError(null);
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Could not load the IRD status register.";
      setError(isMissingTable(e) ? `${msg}. Run supabase/migrations/0007_ird_status.sql in the Supabase SQL Editor.` : msg);
      setData({ returns: [], statuses: [], vouchers: [], options: [] });
    }
  }, [supabase, company, loadComments, loadExtras]);

  useEffect(() => {
    setData(null);
    void load();
  }, [load]);

  // Every period from Jan 2020 to the current month or the latest with data, newest first.
  const rows = useMemo<PeriodRow[]>(() => buildPeriodRows(data), [data]);

  // Built-in statuses, then the company's own in the order they were added.
  const statuses = useMemo(
    () => [...BUILTIN.map((k) => ({ key: k as string, label: IRD_STATUS_LABEL[k] })), ...(data?.options ?? []).map((o) => ({ key: o.id, label: o.label }))],
    [data],
  );
  const statusLabel = useCallback(
    (s: IrdStatusValue | null) => (s ? (statuses.find((x) => x.key === s)?.label ?? "Unknown status") : "Not set"),
    [statuses],
  );

  const periodKeys = useMemo(() => rows.map((r) => r.month).reverse(), [rows]);
  const cf = useColumnFilters(IRD_COLUMNS);

  // The user's layout: pinned columns first, then the others in their order, hidden ones left out.
  const [layout, setLayout] = useLayout(user.id);
  const [customizing, setCustomizing] = useState(false);
  const visible = useMemo(() => layout.order.filter((k) => !layout.hidden.includes(k)).map((k) => COLS.find((c) => c.key === k)!), [layout]);
  const filterState = useMemo(() => ({ ...cf, columns: visible.map(filterSpec) }), [cf, visible]);

  // The VAT reconciliation lines of each period; the ledger, schedule and registers of every year behind the lines
  // that compare the return with them load once one of those columns is shown.
  const needsLedger = useMemo(() => visible.some((c) => isRet(c.key) && RET_BY.get(c.key)?.ledger), [visible]);
  const { retValue, ledgerLoading, ledger } = useReturnLines(rows, needsLedger);

  /** The value a column sorts by: numbers for amounts and counts, text otherwise; null for a blank cell. */
  const sortValue = useCallback(
    (r: PeriodRow, key: ColKey): string | number | null => {
      switch (key) {
        case "period_code":
        case "taxable_period":
          return r.month;
        case "deferred":
          return r.hasData ? r.deferred : null;
        case "refund":
          return r.hasData ? r.refund : null;
        case "net_refund":
          return r.hasData ? r.netRefund : null;
        case "input_less_paid":
          return r.hasData ? r.inputLessPaid : null;
        case "disallowed_local":
          return r.hasData ? r.disallowedLocal : null;
        case "status":
          return r.status ? statusLabel(r.status) : null;
        case "schedules": {
          const s = extras.subs.get(periodCode(r.month));
          return s ? schedulesSubmitted(s) : null;
        }
        case "voucher_date":
          return r.voucherDate;
        case "voucher_value":
          return r.voucherValue;
        case "voucher":
          return r.voucher?.filename ?? null;
        case "remarks":
          return r.remarks?.trim() || null;
        case "updated":
          return r.updatedAt;
        default:
          return isRet(key) ? retValue(r, key) : null;
      }
    },
    [statusLabel, extras, retValue],
  );

  /** Heading click: ascending, then descending, then back to the Order choice. */
  const toggleSort = (key: ColKey) =>
    setLayout((l) => ({
      ...l,
      sort: l.sort?.key !== key ? { key, dir: 1 } : l.sort.dir === 1 ? { key, dir: -1 } : null,
    }));
  const moveCol = (key: ColKey, by: -1 | 1) =>
    setLayout((l) => {
      const free = l.order.filter((k) => !PINNED.includes(k));
      const i = free.indexOf(key);
      const j = i + by;
      if (i < 0 || j < 0 || j >= free.length) return l;
      [free[i], free[j]] = [free[j], free[i]];
      return { ...l, order: [...PINNED, ...free] };
    });
  const showCol = (key: ColKey, on: boolean) => {
    if (!on) cf.setFilter(key, ""); // a hidden column's filter would still apply unseen
    setLayout((l) => ({ ...l, hidden: on ? l.hidden.filter((k) => k !== key) : [...l.hidden, key] }));
  };
  const shown = useMemo(() => {
    const lo = from && to && from > to ? to : from;
    const hi = from && to && from > to ? from : to;
    let r = rows;
    if (lo) r = r.filter((x) => x.month >= lo);
    if (hi) r = r.filter((x) => x.month <= hi);
    if (filter === "data") r = r.filter((x) => x.hasData);
    else if (filter === "unset") r = r.filter((x) => x.hasData && !x.status);
    else if (filter) r = r.filter((x) => x.status === filter);
    // A column sort (heading clicked) wins; blanks always last, then newest period first.
    if (layout.sort) {
      const { key, dir } = layout.sort;
      r = [...r].sort((a, b) => {
        const x = sortValue(a, key);
        const y = sortValue(b, key);
        if (x == null || y == null) return x == null && y == null ? b.month.localeCompare(a.month) : x == null ? 1 : -1;
        const c = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y));
        return c * dir || b.month.localeCompare(a.month);
      });
    }
    // Last updated first: periods changed most recently on top, then the rest newest period first.
    else if (order === "updated")
      r = [...r].sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? "") || b.month.localeCompare(a.month));
    return cf.apply(r, (x) => ({
      period_code: periodCode(x.month),
      taxable_period: mLabel(x.month),
      deferred: x.hasData ? x.deferred : "no return data",
      refund: x.hasData ? x.refund : null,
      net_refund: x.hasData ? x.netRefund : null,
      input_less_paid: x.hasData ? x.inputLessPaid : null,
      disallowed_local: x.hasData ? x.disallowedLocal : null,
      status: statusLabel(x.status),
      voucher_date: x.voucherDate,
      voucher_value: x.voucherValue,
      voucher: x.voucher ? "Yes " + x.voucher.filename : "No",
      remarks: x.remarks,
      updated: dayLabel(x.updatedAt),
      ...Object.fromEntries(RET_COLS.map((rc) => [rc.key, retValue(x, rc.key)])),
    }));
  }, [rows, filter, order, from, to, cf.apply, statusLabel, layout.sort, sortValue, retValue]);

  /** Tooltip and screen-reader label of a period's page icon. */
  const scheduleTip = (m: string) => {
    const s = extras.subs.get(periodCode(m));
    const nDocs = (extras.docs.get(m)?.length ?? 0) + (extras.filed.get(m)?.length ?? 0);
    return (
      `${mLabel(m)}: ` +
      (s ? `${schedulesText(s)} schedules submitted` : "not listed on Schedule submissions") +
      (nDocs ? `, ${nDocs} document${nDocs === 1 ? "" : "s"} attached` : "") +
      ". Click for details."
    );
  };

  async function save(row: PeriodRow, patch: Partial<Pick<IrdStatus, "status" | "voucher_date" | "voucher_value" | "remarks">>) {
    if (!company) return;
    setBusy(row.month);
    const upsert: IrdStatus = {
      company_id: company.id,
      return_month: row.month + "-01",
      status: row.status,
      voucher_date: row.voucherDate,
      voucher_value: row.voucherValue,
      remarks: row.remarks,
      ...patch,
      updated_by: user.id,
      updated_at: new Date().toISOString(),
    };
    const { error: err } = await supabase.from("ird_status").upsert(upsert, { onConflict: "company_id,return_month" });
    if (err)
      flash(
        "Could not save: " +
          err.message +
          (/remarks/i.test(err.message)
            ? ". Run supabase/migrations/0021_ird_status_remarks.sql in the Supabase SQL Editor."
            : /status_check/i.test(err.message)
              ? ". Run supabase/migrations/0022_ird_status_options.sql in the Supabase SQL Editor."
              : ""),
        true,
      );
    else {
      flash(null);
      await load();
    }
    setBusy(null);
  }

  const setValue = (row: PeriodRow, text: string) => {
    const t = text.replace(/,/g, "").trim();
    const n = t === "" ? null : Number(t);
    if (n != null && isNaN(n)) {
      flash(`“${text}” is not a number.`, true);
      return;
    }
    const next = n == null ? null : Math.round(n * 100) / 100;
    if (next !== row.voucherValue) void save(row, { voucher_value: next });
  };

  function pick(month: string) {
    target.current = month;
    fileRef.current?.click();
  }

  async function onFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    const month = target.current;
    e.target.value = "";
    if (!file || !month || !company) return;
    setBusy(month);
    try {
      await uploadDocument(supabase, company.id, user.id, month, "credit_voucher", file);
      flash(`Credit voucher for ${mLabel(month)} uploaded.`);
      await load();
    } catch (err) {
      flash("Could not upload: " + (err instanceof Error ? err.message : String(err)), true);
    }
    setBusy(null);
  }

  async function open(doc: ReturnDocument) {
    try {
      window.open(await documentUrl(supabase, doc), "_blank", "noopener");
    } catch (err) {
      flash("Could not open the file: " + (err instanceof Error ? err.message : String(err)), true);
    }
  }

  async function remove(row: PeriodRow) {
    if (!row.voucher) return;
    if (!window.confirm(`Remove the credit voucher for ${mLabel(row.month)} (${row.voucher.filename})?`)) return;
    setBusy(row.month);
    try {
      await removeDocument(supabase, row.voucher);
      flash(`Credit voucher for ${mLabel(row.month)} removed.`);
      await load();
    } catch (err) {
      flash("Could not remove: " + (err instanceof Error ? err.message : String(err)), true);
    }
    setBusy(null);
  }

  const withData = shown.filter((r) => r.hasData);
  const StatusPill = ({ s }: { s: IrdStatusValue | null }) =>
    s ? (
      <span className={"pill " + (s === "received" ? "pill-good" : s === "pending" || s === "rmi" ? "pill-warn" : "pill-info")}>{statusLabel(s)}</span>
    ) : (
      <span className="text-muted">—</span>
    );

  /** One cell of a period row. */
  const cell = (c: (typeof COLS)[number], r: PeriodRow, isBusy: boolean) => {
    const received = r.status === "received";
    const k = c.key;
    const cls = colClass(c);
    const money = (v: number | null, highlightNegative = false) => (
      <td key={k} className={cls + (highlightNegative && v != null && v < 0 ? " diffx" : "")}>
        {r.hasData ? fmt(v) : ""}
      </td>
    );
    switch (k) {
      case "period_code":
        return (
          <td key={k} className={cls + " font-mono"}>
            {periodCode(r.month)}
          </td>
        );
      case "taxable_period":
        return (
          <td key={k} className={cls}>
            {mLabel(r.month)}
          </td>
        );
      case "deferred":
        return (
          <td key={k} className={cls + (r.hasData ? "" : " text-muted")}>
            {r.hasData ? fmt(r.deferred) : "no return data"}
          </td>
        );
      case "refund":
        return money(r.refund);
      case "net_refund":
        return money(r.netRefund, true);
      case "input_less_paid":
        return money(r.inputLessPaid, true);
      case "disallowed_local":
        return money(r.disallowedLocal);
      case "status":
        return (
          <td key={k}>
            {p.edit ? (
              <select
                className="control"
                value={r.status ?? ""}
                disabled={isBusy}
                aria-label={`Status for ${mLabel(r.month)}`}
                onChange={(e) => void save(r, { status: e.target.value || null })}
              >
                <option value="">Not set</option>
                {statuses.map((s) => (
                  <option key={s.key} value={s.key}>
                    {s.label}
                  </option>
                ))}
              </select>
            ) : (
              <StatusPill s={r.status} />
            )}
          </td>
        );
      case "schedules":
        return (
          <td key={k} className="text-center">
            <button
              type="button"
              className={"bg-transparent border-0 p-0.5 cursor-pointer text-accent align-middle " + (extras.subs.has(periodCode(r.month)) ? "" : "opacity-40")}
              title={scheduleTip(r.month)}
              aria-label={scheduleTip(r.month)}
              onClick={() => setPeriodOpen(r.month)}
            >
              <PageIcon />
            </button>
          </td>
        );
      case "voucher_date":
        return (
          <td key={k}>
            {p.edit && received ? (
              <input
                className="control"
                type="date"
                value={r.voucherDate ?? ""}
                disabled={isBusy}
                aria-label={`Credit voucher date for ${mLabel(r.month)}`}
                onChange={(e) => void save(r, { voucher_date: e.target.value || null })}
              />
            ) : (
              <span className={r.voucherDate ? "" : "text-muted"}>{r.voucherDate ?? "—"}</span>
            )}
          </td>
        );
      case "voucher_value":
        return (
          <td key={k} className={cls}>
            {p.edit && received ? (
              <ValueInput
                key={r.month + ":" + (r.voucherValue ?? "")}
                value={fmtIn(r.voucherValue)}
                disabled={isBusy}
                label={`Credit voucher value for ${mLabel(r.month)}`}
                onCommit={(v) => setValue(r, v)}
              />
            ) : (
              fmt(r.voucherValue)
            )}
          </td>
        );
      case "voucher":
        return (
          <td key={k}>
            <DocActions
              doc={r.voucher}
              perm={received ? p : { ...p, upload: false }}
              busy={isBusy}
              yes="Attached"
              no={received ? "Not attached" : "—"}
              pillClass={received ? "pill-warn" : "pill-info"}
              onOpen={(d) => void open(d)}
              onPick={() => pick(r.month)}
              onRemove={() => void remove(r)}
            />
          </td>
        );
      case "remarks": {
        const n = commentsOf.get(r.month)?.length ?? 0;
        return (
          <td key={k} className="wrapc text-xs min-w-[200px]">
            {!noComments ? (
              <div className="flex items-start gap-2">
                <span
                  className="flex-1"
                  title={
                    (commentsOf.get(r.month) ?? [])
                      .map((c) => `${dayLabel(c.created_at)}${c.author_email ? " · " + c.author_email : ""}\n${c.body}`)
                      .join("\n\n") || r.remarks || undefined
                  }
                >
                  {r.remarks ?? <span className="text-muted">—</span>}
                </span>
                {(p.edit || n > 0) && (
                  <button
                    type="button"
                    className="btn py-0 px-1.5 text-[12px] whitespace-nowrap"
                    onClick={() => setThread(r.month)}
                    title={`Comments for ${mLabel(r.month)}`}
                    aria-label={`Comments for ${mLabel(r.month)}: ${n}`}
                  >
                    <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true" className="inline -mt-0.5">
                      <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
                    </svg>
                    {n > 0 ? ` ${n}` : " +"}
                  </button>
                )}
              </div>
            ) : p.edit ? (
              <CellInput
                key={r.month + ":" + (r.remarks ?? "")}
                value={r.remarks ?? ""}
                kind="text"
                className="w-[240px]"
                disabled={isBusy}
                label={`Remarks for ${mLabel(r.month)}`}
                onCommit={(v) => {
                  const next = v.trim() || null;
                  if (next !== r.remarks) void save(r, { remarks: next });
                }}
              />
            ) : (
              r.remarks
            )}
          </td>
        );
      }
      case "updated":
        return (
          <td key={k} className="whitespace-nowrap text-muted">
            {dayLabel(r.updatedAt)}
          </td>
        );
      default: {
        if (!isRet(k)) return <td key={k} />;
        const col = RET_BY.get(k)!;
        const v = retValue(r, k);
        const extra =
          col.kind === "t" ? " font-semibold" : col.kind === "d" && v != null ? (agreed(v) ? " diff0" : " diffx") : "";
        return (
          <td key={k} className={cls + extra}>
            {v == null ? (r.hasData && col.ledger && ledgerLoading ? <span className="text-muted">…</span> : "") : col.kind === "pct" ? (v * 100).toFixed(1) + "%" : fmt(v)}
          </td>
        );
      }
    }
  };

  /** The totals row's cell of a column: amounts summed over the periods shown. */
  const totalOf = (k: ColKey) => {
    switch (k) {
      case "period_code":
        return "Total";
      case "taxable_period":
        return `${withData.length} with data`;
      case "deferred":
        return fmt(sum(withData, (r) => r.deferred ?? 0));
      case "refund":
        return fmt(sum(withData, (r) => r.refund ?? 0));
      case "net_refund":
        return fmt(sum(withData, (r) => r.netRefund ?? 0));
      case "input_less_paid":
        return fmt(sum(withData, (r) => r.inputLessPaid ?? 0));
      case "disallowed_local":
        return fmt(sum(withData, (r) => r.disallowedLocal ?? 0));
      case "voucher_value":
        return fmt(sum(shown, (r) => r.voucherValue ?? 0));
      default:
        if (!isRet(k) || RET_BY.get(k)!.kind === "pct") return null;
        if (RET_BY.get(k)!.ledger && !ledger) return null;
        return fmt(sum(withData, (r) => retValue(r, k) ?? 0));
    }
  };

  return (
    <>
      {thread && company && (
        <CommentsDialog
          month={thread}
          comments={commentsOf.get(thread) ?? []}
          canAdd={p.edit}
          canDelete={p.delete}
          onClose={() => setThread(null)}
          onAdd={async (body) => {
            const { error: err } = await supabase
              .from("ird_status_comments")
              .insert({ company_id: company.id, return_month: thread + "-01", body, created_by: user.id });
            if (err) return err.message;
            await load();
            return null;
          }}
          onDelete={async (c) => {
            const { error: err } = await supabase.from("ird_status_comments").delete().eq("id", c.id);
            if (err) return err.message;
            await load();
            return null;
          }}
        />
      )}
      {periodOpen && (
        <PeriodDialog
          month={periodOpen}
          submission={extras.subs.get(periodCode(periodOpen)) ?? null}
          done={rows.find((r) => r.month === periodOpen)?.done ?? {}}
          docs={extras.docs.get(periodOpen) ?? []}
          returnDocs={extras.filed.get(periodOpen) ?? []}
          onChanged={load}
          onClose={() => setPeriodOpen(null)}
        />
      )}
      <input ref={fileRef} type="file" accept={DOC_ACCEPT} className="hidden" onChange={(e) => void onFile(e)} />
      {extras.noDocs && (
        <div className="msg msg-err">
          Period documents and schedule ticks need supabase/migrations/0038_period_documents.sql: run it in the Supabase SQL Editor.
        </div>
      )}

      <div className="bar">
        <label className="field">
          Taxable period from
          <select className="control" value={from} onChange={(e) => setFrom(e.target.value)}>
            <option value="">{mLabel(FIRST_PERIOD)} (first)</option>
            {periodKeys.map((m) => (
              <option key={m} value={m}>
                {mLabel(m)} · {periodCode(m)}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          To
          <select className="control" value={to} onChange={(e) => setTo(e.target.value)}>
            <option value="">Latest</option>
            {periodKeys.map((m) => (
              <option key={m} value={m}>
                {mLabel(m)} · {periodCode(m)}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          Show
          <select className="control" value={filter} onChange={(e) => setFilter(e.target.value as Filter)}>
            <option value="">All periods</option>
            <option value="data">Periods with return data</option>
            {statuses.map((s) => (
              <option key={s.key} value={s.key}>
                {s.label}
              </option>
            ))}
            <option value="unset">Status not set</option>
          </select>
        </label>
        <label className="field">
          Order
          <select
            className="control"
            value={layout.sort ? "column" : order}
            onChange={(e) => {
              setLayout((l) => ({ ...l, sort: null }));
              if (e.target.value !== "column") setOrder(e.target.value as Order);
            }}
          >
            <option value="updated">Last updated first</option>
            <option value="period">Newest period first</option>
            {layout.sort && (
              <option value="column">
                By {COLS.find((c) => c.key === layout.sort!.key)!.name} ({layout.sort.dir === 1 ? "ascending" : "descending"})
              </option>
            )}
          </select>
        </label>
        <button className="btn" type="button" aria-expanded={customizing} onClick={() => setCustomizing((v) => !v)}>
          {customizing ? "Close columns" : "Columns"}
        </button>
        {(from || to) && (
          <button
            className="btn"
            type="button"
            onClick={() => {
              setFrom("");
              setTo("");
            }}
          >
            Clear range
          </button>
        )}
        <ClearFilters state={cf} />
        <Link className="btn no-underline" href="/vat/ird-report" title="Periods by status, up to and after a month, with chosen value columns">
          Report
        </Link>
        {isAdmin && (
          <button className="btn" type="button" onClick={() => setManage((m) => !m)}>
            {manage ? "Close status options" : "Status options"}
          </button>
        )}
        {data && (
          <span className="note pb-1.5">
            {shown.length === rows.length ? `${rows.length} periods` : `${shown.length} of ${rows.length} periods`}
            {statuses.map((s) => ` · ${s.label.toLowerCase()} ${rows.filter((r) => r.status === s.key).length}`).join("")}
          </span>
        )}
      </div>

      {error && <div className="msg msg-err">{error}</div>}
      {customizing && (
        <div className="panel">
          <h2 className="text-[15px] font-semibold m-0">Columns</h2>
          <div className="note">
            Tick the columns to show and move them up or down to change their order. Period code and Taxable period stay
            first and in view while the table scrolls sideways. Click a column heading to sort by it (again for descending,
            a third time to go back to the Order choice). Your layout and sort are saved for you in this browser. The
            columns marked “VAT rec.” are the lines of the VAT reconciliation tab for each period.
          </div>
          <div className="bar">
            <button
              className="btn"
              type="button"
              onClick={() => setLayout((l) => ({ ...l, hidden: l.hidden.filter((k) => !isRet(k)) }))}
            >
              Show all VAT reconciliation lines
            </button>
            <button
              className="btn"
              type="button"
              onClick={() => {
                for (const x of RET_COLS) cf.setFilter(x.key, "");
                setLayout((l) => ({ ...l, hidden: [...l.hidden.filter((k) => !isRet(k)), ...RET_COLS.map((x) => x.key as ColKey)] }));
              }}
            >
              Hide all VAT reconciliation lines
            </button>
          </div>
          <ul className="m-0 p-0 list-none flex flex-col gap-1 max-w-[620px]">
            {layout.order.map((k) => {
              const c = COLS.find((x) => x.key === k)!;
              const pinned = PINNED.includes(k);
              const free = layout.order.filter((x) => !PINNED.includes(x));
              const i = free.indexOf(k);
              return (
                <li key={k} className="flex items-center gap-2 text-[13px]">
                  <label className="flex items-center gap-2 flex-1">
                    <input
                      type="checkbox"
                      checked={pinned || !layout.hidden.includes(k)}
                      disabled={pinned}
                      onChange={(e) => showCol(k, e.target.checked)}
                    />
                    {c.name}
                    {pinned && <span className="text-muted">(pinned)</span>}
                    {isRet(k) && <span className="text-muted text-[11px]">VAT rec.</span>}
                  </label>
                  {!pinned && (
                    <>
                      <button className="btn py-0 px-1.5" type="button" aria-label={`Move ${c.name} up`} disabled={i <= 0} onClick={() => moveCol(k, -1)}>
                        ↑
                      </button>
                      <button
                        className="btn py-0 px-1.5"
                        type="button"
                        aria-label={`Move ${c.name} down`}
                        disabled={i >= free.length - 1}
                        onClick={() => moveCol(k, 1)}
                      >
                        ↓
                      </button>
                    </>
                  )}
                </li>
              );
            })}
          </ul>
          <div className="bar">
            <button
              className="btn"
              type="button"
              onClick={() => {
                for (const k of layout.hidden) cf.setFilter(k, "");
                setLayout(() => DEFAULT_LAYOUT);
              }}
            >
              Reset to default
            </button>
          </div>
        </div>
      )}
      {manage && isAdmin && company && data && (
        <StatusOptions
          options={data.options}
          inUse={(id) => rows.filter((r) => r.status === id).length}
          onChanged={load}
        />
      )}

      <div className="scroll">
        <table className="tbl">
          <thead>
            <tr>
              {visible.map((c) => {
                const sorted = layout.sort?.key === c.key ? layout.sort.dir : 0;
                return (
                  <th
                    key={c.key}
                    className={colClass(c)}
                    aria-sort={sorted === 1 ? "ascending" : sorted === -1 ? "descending" : undefined}
                  >
                    <button
                      type="button"
                      className="sort-head"
                      title={`Sort by ${c.name}`}
                      onClick={() => toggleSort(c.key)}
                    >
                      {c.head}
                      <span aria-hidden="true" className={sorted ? "" : "opacity-30"}>
                        {sorted === 1 ? " ▲" : sorted === -1 ? " ▼" : " ↕"}
                      </span>
                    </button>
                    {c.key === "voucher" && <IconLegend icons={docIcons(p)} />}
                  </th>
                );
              })}
            </tr>
            <FilterRow state={filterState} />
          </thead>
          <tbody>
            {!data ? (
              <tr>
                <td colSpan={visible.length} className="note">
                  Loading records…
                </td>
              </tr>
            ) : !shown.length ? (
              <tr>
                <td colSpan={visible.length} className="note">
                  {cf.active ? "No periods match the column filters." : "No periods match."}
                </td>
              </tr>
            ) : (
              <>
                {shown.map((r) => {
                  const isBusy = busy === r.month;
                  return (
                    <tr key={r.month} className={isBusy ? "opacity-60" : undefined}>
                      {visible.map((c) => (
                        cell(c, r, isBusy)
                      ))}
                    </tr>
                  );
                })}
                <tr className="total">
                  {visible.map((c) => (
                    <td key={c.key} className={colClass(c)}>
                      {totalOf(c.key)}
                    </td>
                  ))}
                </tr>
              </>
            )}
          </tbody>
        </table>
      </div>
      <div className="note">
        Deferred import VAT is cage 4, refund due is cage 15 and net refund is cage 18 (refund due less credits and tax
        payable, shown positive when a refund is due and highlighted when tax is payable) of the period’s return, as held on the VAT
        reconciliation tab. Input tax less tax paid is upfront import tax (5) plus tax on local purchases (6), less disallowed
        input tax on imports and other purchases (8) and on suspended purchases (8A), plus monthly payments (Q), highlighted when
        negative. Status, voucher date and value are entered here; the date, value and attachment open
        once the status is “Credit voucher received”. Vouchers are kept with the returns in the vat-claims bucket. Remarks
        are a list of comments per period: the Remarks column shows the latest, and the comment button opens them all
        (who wrote each one and when) and adds a new one. Edit permission adds comments; delete permission removes them. Rows are listed last updated first (a change to the
        status, voucher, remarks or voucher file), then newest period first; switch Order to list them by period only.
        The page icon shows the period’s schedule submissions and its attached documents.
        Disallowed local input is cage 8 of the return (disallowable input tax on imports, other purchases and adjustment).
        Click a column heading to sort by it; Columns hides, shows and reorders columns. Period code and Taxable period stay
        pinned on the left. Your layout is saved for you in this browser. After Last updated come the lines of the VAT
        reconciliation tab for each period (cages as entered, worked-out totals in bold, differences red unless under one
        rupee); cages 4, 8, 15 and 18 are the columns above. Lines comparing the return with the ledger, schedule and
        registers load when shown.
      </div>
    </>
  );
}

/** All comments of a period, newest first, with a box to add one. */
function CommentsDialog({
  month,
  comments,
  canAdd,
  canDelete,
  onClose,
  onAdd,
  onDelete,
}: {
  month: string;
  comments: PeriodComment[];
  canAdd: boolean;
  canDelete: boolean;
  onClose: () => void;
  /** Returns an error message, or null when saved. */
  onAdd: (body: string) => Promise<string | null>;
  onDelete: (c: PeriodComment) => Promise<string | null>;
}) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  async function add() {
    const body = text.trim();
    if (!body) return;
    setBusy(true);
    const err = await onAdd(body);
    setBusy(false);
    if (err) return setMsg("Could not add the comment: " + err);
    setMsg(null);
    setText("");
  }

  async function remove(c: PeriodComment) {
    if (!window.confirm("Delete this comment?")) return;
    setBusy(true);
    const err = await onDelete(c);
    setBusy(false);
    setMsg(err ? "Could not delete the comment: " + err : null);
  }

  return (
    <Modal title={`Remarks · ${mLabel(month)} (${periodCode(month)})`} onClose={onClose}>
      {canAdd && (
        <div className="flex flex-col gap-2">
          <textarea
            className="control min-h-[72px]"
            value={text}
            maxLength={2000}
            disabled={busy}
            placeholder="Add a comment"
            aria-label={`New comment for ${mLabel(month)}`}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) void add();
            }}
          />
          <div className="flex items-center gap-2">
            <button className="btn btn-primary" type="button" disabled={busy || !text.trim()} onClick={() => void add()}>
              {busy ? "Saving…" : "Add comment"}
            </button>
            <span className="note">The latest comment shows in the Remarks column. Ctrl+Enter adds it.</span>
          </div>
        </div>
      )}
      {msg && <div className="msg msg-err">{msg}</div>}
      {comments.length ? (
        <ol className="flex flex-col gap-3 m-0 p-0 list-none">
          {comments.map((c, i) => (
            <li key={c.id} className="border-l-2 pl-3" style={{ borderColor: i === 0 ? "var(--accent)" : "var(--line)" }}>
              <div className="flex items-center gap-2 text-[12px] text-muted">
                <span>{c.author_email ?? "Unknown user"}</span>
                <span>·</span>
                <span>{timeLabel(c.created_at)}</span>
                {i === 0 && <span className="pill pill-info">Latest</span>}
                {canDelete && (
                  <button
                    type="button"
                    className="ml-auto text-[12px] underline text-muted"
                    disabled={busy}
                    onClick={() => void remove(c)}
                  >
                    Delete
                  </button>
                )}
              </div>
              <div className="whitespace-pre-wrap text-[13px] mt-0.5">{c.body}</div>
            </li>
          ))}
        </ol>
      ) : (
        <div className="note">No comments yet.</div>
      )}
    </Modal>
  );
}

/** Value box that saves on blur or Enter and restores the saved value on Escape. */
function ValueInput({
  value,
  disabled,
  label,
  onCommit,
}: {
  value: string;
  disabled: boolean;
  label: string;
  onCommit: (v: string) => void;
}) {
  const [draft, setDraft] = useState(value);
  return (
    <input
      className="control text-right font-mono tabular-nums w-[140px]"
      type="text"
      inputMode="decimal"
      value={draft}
      disabled={disabled}
      aria-label={label}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => onCommit(draft)}
      onKeyDown={(e) => {
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
        if (e.key === "Escape") setDraft(value);
      }}
    />
  );
}

/** Admin panel: the four built-in statuses, and the company's own, which can be added, renamed and deleted. */
function StatusOptions({ options, inUse, onChanged }: { options: IrdStatusOption[]; inUse: (id: string) => number; onChanged: () => Promise<void> }) {
  const { supabase, company, user, flash } = useApp();
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const taken = (text: string, except?: string) => {
    const t = text.trim().toLowerCase();
    return (
      Object.values(IRD_STATUS_LABEL).some((l) => l.toLowerCase() === t) ||
      options.some((o) => o.id !== except && o.label.trim().toLowerCase() === t)
    );
  };
  const hint = (msg: string) =>
    msg + (/schema cache|does not exist/i.test(msg) ? ". Run supabase/migrations/0022_ird_status_options.sql in the Supabase SQL Editor." : "");

  async function run(work: () => PromiseLike<{ error: { message: string } | null }>, done: string) {
    setBusy(true);
    const { error } = await work();
    if (error) flash("Could not save the status: " + hint(error.message), true);
    else {
      flash(done);
      await onChanged();
    }
    setBusy(false);
  }

  function add() {
    const text = label.trim().replace(/\s+/g, " ");
    if (!text || !company) return;
    if (taken(text)) return flash(`“${text}” is already a status.`, true);
    void run(
      () => supabase.from("ird_status_options").insert({ company_id: company.id, label: text, created_by: user.id }),
      `Status “${text}” added.`,
    ).then(() => setLabel(""));
  }

  function rename(o: IrdStatusOption, value: string) {
    const text = value.trim().replace(/\s+/g, " ");
    if (!text || text === o.label) return;
    if (taken(text, o.id)) return flash(`“${text}” is already a status.`, true);
    void run(() => supabase.from("ird_status_options").update({ label: text }).eq("id", o.id), `Status renamed to “${text}”.`);
  }

  function remove(o: IrdStatusOption) {
    const n = inUse(o.id);
    if (n) return flash(`“${o.label}” is the status of ${n} period${n === 1 ? "" : "s"}. Change their status first.`, true);
    if (!window.confirm(`Delete the status “${o.label}”?`)) return;
    void run(() => supabase.from("ird_status_options").delete().eq("id", o.id), `Status “${o.label}” deleted.`);
  }

  return (
    <div className="panel">
      <div className="font-semibold mb-2">Status options</div>
      <table className="tbl">
        <thead>
          <tr>
            <th>Status</th>
            <th className="num">Periods</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {(Object.keys(IRD_STATUS_LABEL) as IrdBuiltinStatus[]).map((k) => (
            <tr key={k}>
              <td>{IRD_STATUS_LABEL[k]}</td>
              <td className="num">{inUse(k)}</td>
              <td className="text-muted">Built in</td>
            </tr>
          ))}
          {options.map((o) => (
            <tr key={o.id}>
              <td>
                <CellInput
                  key={o.id + ":" + o.label}
                  value={o.label}
                  kind="text"
                  className="w-[260px]"
                  disabled={busy}
                  label={`Rename ${o.label}`}
                  onCommit={(v) => rename(o, v)}
                />
              </td>
              <td className="num">{inUse(o.id)}</td>
              <td>
                <button className="btn" type="button" disabled={busy} onClick={() => remove(o)}>
                  Delete
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="bar mt-2">
        <label className="field">
          New status
          <input
            className="control w-[260px]"
            value={label}
            maxLength={80}
            disabled={busy}
            placeholder="e.g. Audit in progress"
            onChange={(e) => setLabel(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") add();
            }}
          />
        </label>
        <button className="btn btn-primary" type="button" disabled={busy || !label.trim()} onClick={add}>
          Add status
        </button>
      </div>
      <div className="note">
        Only company admins see this panel. New statuses appear in every period’s Status list and in Show. Rename one by typing over
        it (every period with it follows); a status can be deleted once no period uses it. The four built-in statuses cannot be changed.
      </div>
    </div>
  );
}
