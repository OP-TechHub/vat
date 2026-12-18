"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import { useApp } from "./AppShell";
import { DocActions, DocHeading } from "./DocActions";
import CellInput from "./CellInput";
import { Modal } from "./tiep/ui";
import { ClearFilters, FilterRow, useColumnFilters, type ColumnSpec } from "./ColumnFilters";
import { fmt, mLabel, monthKey, monthsBetween, periodCode, sum } from "@/lib/format";
import { fetchAll, loadIrdStatus, loadSubmissions, type IrdStatusData } from "@/lib/data";
import { DOC_ACCEPT, documentUrl, isMissingTable, removeDocument, uploadDocument } from "@/lib/documents";
import { IRD_STATUS_LABEL, type IrdBuiltinStatus, type IrdStatus, type IrdStatusOption, type IrdStatusValue, type ReturnDocument } from "@/lib/types";
import { loadPeriodDocuments, type PeriodDocument } from "@/lib/periodDocs";
import { schedulesSubmitted, type ScheduleSubmission } from "@/lib/submissions";
import PeriodDialog from "./PeriodDialog";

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

/** First taxable period shown. */
const FIRST_PERIOD = "2020-01";
const BUILTIN = Object.keys(IRD_STATUS_LABEL) as IrdBuiltinStatus[];
/** "" all, "data" with return data, "unset" no status, otherwise a status key. */
type Filter = string;
type Order = "updated" | "period" | "schedules";

interface PeriodRow {
  month: string; // YYYY-MM
  hasData: boolean;
  deferred: number | null; // cage 4
  refund: number | null; // cage 15
  netRefund: number | null; // refund due less credits and tax payable, i.e. -(cage 18)
  inputLessPaid: number | null; // 5 + 6 - 8 - 8A + Q
  status: IrdStatusValue | null;
  voucherDate: string | null;
  voucherValue: number | null;
  voucher: ReturnDocument | null;
  remarks: string | null;
  /** Last change to the period's status, voucher figures, remarks or voucher file (ISO time), if any. */
  updatedAt: string | null;
  /** Item ticks of the period pop-up. */
  done: Record<string, boolean>;
}

/** Number -> "1,234,567.89" for the value box; "" for null. */
const fmtIn = (n: number | null | undefined) => (n == null ? "" : Number(n).toLocaleString("en-LK", { maximumFractionDigits: 2 }));

/** Filter boxes under the column headings, in column order. */
const IRD_COLUMNS: ColumnSpec[] = [
  { key: "period_code", label: "Period code" },
  { key: "taxable_period", label: "Taxable period" },
  { key: "deferred", label: "Deferred import VAT", num: true, className: "num" },
  { key: "refund", label: "Refund due", num: true, className: "num" },
  { key: "net_refund", label: "Net refund", num: true, className: "num" },
  { key: "input_less_paid", label: "Input tax less tax paid", num: true, className: "num" },
  { key: "status", label: "Status" },
  { key: "schedules", label: "Schedules", none: true },
  { key: "voucher_date", label: "Date of credit voucher" },
  { key: "voucher_value", label: "Value of credit voucher", num: true, className: "num" },
  { key: "voucher", label: "Credit voucher (yes / no / file name)" },
  { key: "remarks", label: "Remarks" },
  { key: "updated", label: "Last updated" },
];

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
  const rows = useMemo<PeriodRow[]>(() => {
    if (!data) return [];
    const today = new Date().toISOString().slice(0, 7);
    const latest = [today, ...data.returns.map((r) => monthKey(r.return_month))].sort().pop()!;
    const by: Record<string, PeriodRow> = {};
    for (const k of monthsBetween(FIRST_PERIOD, latest))
      by[k] = { month: k, hasData: false, deferred: null, refund: null, netRefund: null, inputLessPaid: null, status: null, voucherDate: null, voucherValue: null, voucher: null, remarks: null, updatedAt: null, done: {} };
    for (const r of data.returns) {
      const row = by[monthKey(r.return_month)];
      if (!row) continue;
      row.hasData = true;
      row.deferred = +(r.imports_deferred ?? 0) || 0;
      row.refund = +(r.gross_refund ?? 0) || 0;
      row.netRefund = -(+(r.net_refund_payable ?? 0) || 0);
      const n = (v: number | null | undefined) => +(v ?? 0) || 0;
      row.inputLessPaid = n(r.imports_upfront) + n(r.local_tax) - n(r.disallowed) - n(r.disallowed_suspended) + n(r.monthly_payments);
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
  }, [data]);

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
  const shown = useMemo(() => {
    const lo = from && to && from > to ? to : from;
    const hi = from && to && from > to ? from : to;
    let r = rows;
    if (lo) r = r.filter((x) => x.month >= lo);
    if (hi) r = r.filter((x) => x.month <= hi);
    if (filter === "data") r = r.filter((x) => x.hasData);
    else if (filter === "unset") r = r.filter((x) => x.hasData && !x.status);
    else if (filter) r = r.filter((x) => x.status === filter);
    // Last updated first: periods changed most recently on top, then the rest newest period first.
    if (order === "updated")
      r = [...r].sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? "") || b.month.localeCompare(a.month));
    // Most schedules submitted first (periods not on Schedule submissions last), then newest period first.
    else if (order === "schedules") {
      const n = (m: string) => {
        const s = extras.subs.get(periodCode(m));
        return s ? schedulesSubmitted(s) : -1;
      };
      r = [...r].sort((a, b) => n(b.month) - n(a.month) || b.month.localeCompare(a.month));
    }
    return cf.apply(r, (x) => ({
      period_code: periodCode(x.month),
      taxable_period: mLabel(x.month),
      deferred: x.hasData ? x.deferred : "no return data",
      refund: x.hasData ? x.refund : null,
      net_refund: x.hasData ? x.netRefund : null,
      input_less_paid: x.hasData ? x.inputLessPaid : null,
      status: statusLabel(x.status),
      voucher_date: x.voucherDate,
      voucher_value: x.voucherValue,
      voucher: x.voucher ? "Yes " + x.voucher.filename : "No",
      remarks: x.remarks,
      updated: dayLabel(x.updatedAt),
    }));
  }, [rows, filter, order, from, to, cf.apply, statusLabel, extras]);

  /** Tooltip and screen-reader label of a period's page icon. */
  const scheduleTip = (m: string) => {
    const s = extras.subs.get(periodCode(m));
    const nDocs = (extras.docs.get(m)?.length ?? 0) + (extras.filed.get(m)?.length ?? 0);
    return (
      `${mLabel(m)}: ` +
      (s ? `${schedulesSubmitted(s)} of 6 schedules submitted` : "not listed on Schedule submissions") +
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
          <select className="control" value={order} onChange={(e) => setOrder(e.target.value as Order)}>
            <option value="updated">Last updated first</option>
            <option value="period">Newest period first</option>
            <option value="schedules">Most schedules submitted first</option>
          </select>
        </label>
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
              <th>Period code</th>
              <th>Taxable period</th>
              <th className="num">Deferred import VAT (4)</th>
              <th className="num">Refund due (15)</th>
              <th className="num">Net refund (18)</th>
              <th className="num">Input tax less tax paid (5+6−8−8A+Q)</th>
              <th>Status</th>
              <th aria-sort={order === "schedules" ? "descending" : undefined}>
                <button
                  type="button"
                  className="bg-transparent border-0 p-0 font-[inherit] text-inherit cursor-pointer underline decoration-dotted"
                  title="Sort by the number of schedules submitted"
                  onClick={() => setOrder(order === "schedules" ? "updated" : "schedules")}
                >
                  Schedules{order === "schedules" ? " ▼" : ""}
                </button>
              </th>
              <th>Date of credit voucher</th>
              <th className="num">Value of credit voucher</th>
              <DocHeading title="Credit voucher" perm={p} />
              <th>Remarks</th>
              <th>Last updated</th>
            </tr>
            <FilterRow state={cf} />
          </thead>
          <tbody>
            {!data ? (
              <tr>
                <td colSpan={13} className="note">
                  Loading records…
                </td>
              </tr>
            ) : !shown.length ? (
              <tr>
                <td colSpan={13} className="note">
                  {cf.active ? "No periods match the column filters." : "No periods match."}
                </td>
              </tr>
            ) : (
              <>
                {shown.map((r) => {
                  const isBusy = busy === r.month;
                  const received = r.status === "received";
                  return (
                    <tr key={r.month} className={isBusy ? "opacity-60" : undefined}>
                      <td className="font-mono">{periodCode(r.month)}</td>
                      <td>{mLabel(r.month)}</td>
                      <td className={"num" + (r.hasData ? "" : " text-muted")}>{r.hasData ? fmt(r.deferred) : "no return data"}</td>
                      <td className="num">{r.hasData ? fmt(r.refund) : ""}</td>
                      <td className={"num" + (r.netRefund != null && r.netRefund < 0 ? " diffx" : "")}>{r.hasData ? fmt(r.netRefund) : ""}</td>
                      <td className={"num" + (r.inputLessPaid != null && r.inputLessPaid < 0 ? " diffx" : "")}>
                        {r.hasData ? fmt(r.inputLessPaid) : ""}
                      </td>
                      <td>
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
                      <td className="text-center">
                        <button
                          type="button"
                          className={
                            "bg-transparent border-0 p-0.5 cursor-pointer text-accent align-middle " +
                            (extras.subs.has(periodCode(r.month)) ? "" : "opacity-40")
                          }
                          title={scheduleTip(r.month)}
                          aria-label={scheduleTip(r.month)}
                          onClick={() => setPeriodOpen(r.month)}
                        >
                          <PageIcon />
                        </button>
                      </td>
                      <td>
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
                      <td className="num">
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
                      <td>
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
                      <td className="wrapc text-xs min-w-[200px]">
                        {!noComments ? (
                          <div className="flex items-start gap-2">
                            <span className="flex-1">{r.remarks ?? <span className="text-muted">—</span>}</span>
                            {(p.edit || (commentsOf.get(r.month)?.length ?? 0) > 0) && (
                              <button
                                type="button"
                                className="btn py-0 px-1.5 text-[12px] whitespace-nowrap"
                                onClick={() => setThread(r.month)}
                                title={`Comments for ${mLabel(r.month)}`}
                                aria-label={`Comments for ${mLabel(r.month)}: ${commentsOf.get(r.month)?.length ?? 0}`}
                              >
                                <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true" className="inline -mt-0.5">
                                  <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
                                </svg>
                                {(commentsOf.get(r.month)?.length ?? 0) > 0 ? ` ${commentsOf.get(r.month)!.length}` : " +"}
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
                      <td className="whitespace-nowrap text-muted">{dayLabel(r.updatedAt)}</td>
                    </tr>
                  );
                })}
                <tr className="total">
                  <td colSpan={2}>Total ({withData.length} periods with return data)</td>
                  <td className="num">{fmt(sum(withData, (r) => r.deferred ?? 0))}</td>
                  <td className="num">{fmt(sum(withData, (r) => r.refund ?? 0))}</td>
                  <td className="num">{fmt(sum(withData, (r) => r.netRefund ?? 0))}</td>
                  <td className="num">{fmt(sum(withData, (r) => r.inputLessPaid ?? 0))}</td>
                  <td colSpan={3}></td>
                  <td className="num">{fmt(sum(shown, (r) => r.voucherValue ?? 0))}</td>
                  <td colSpan={3}></td>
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
