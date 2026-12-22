"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import * as XLSX from "xlsx";
import { useApp } from "./AppShell";
import { useReturnLines } from "./useReturnLines";
import { fmt, mLabel, monthKey, periodCode, sum } from "@/lib/format";
import { fetchAll, loadIrdStatus, loadSubmissions, type IrdStatusData } from "@/lib/data";
import { isMissingTable } from "@/lib/documents";
import { downloadWorkbook } from "@/lib/download";
import { RET_BY, RET_COLS, buildPeriodRows, isRetKey, type PeriodRow } from "@/lib/irdPeriods";
import { loadPeriodDocuments } from "@/lib/periodDocs";
import type { ScheduleSubmission } from "@/lib/submissions";
import { IRD_STATUS_LABEL, type IrdBuiltinStatus, type ReturnDocument } from "@/lib/types";

/** The IRD status figures that can be report columns (the VAT reconciliation lines are the others). */
const IRD_VALUES: { key: string; name: string; get: (r: PeriodRow) => number | null }[] = [
  { key: "voucher_value", name: "Credit voucher value", get: (r) => r.voucherValue },
  { key: "input_less_paid", name: "Input tax less tax paid (5+6−8−8A+Q)", get: (r) => r.inputLessPaid },
  { key: "deferred", name: "Deferred import VAT (4)", get: (r) => r.deferred },
  { key: "refund", name: "Refund due (15)", get: (r) => r.refund },
  { key: "net_refund", name: "Net refund (18)", get: (r) => r.netRefund },
  { key: "disallowed_local", name: "Disallowed local input (8)", get: (r) => r.disallowedLocal },
];
const IRD_BY = new Map(IRD_VALUES.map((v) => [v.key, v]));
/** VAT reconciliation lines that can be summed (the implied rate is a ratio). */
const REC_VALUES = RET_COLS.filter((c) => c.kind !== "pct");
const valueName = (k: string) => IRD_BY.get(k)?.name ?? (isRetKey(k) ? RET_BY.get(k)!.name : k);

/** Periods of a line: all, up to / after the month chosen, or those without a return. */
type Part = "all" | "upto" | "after" | "noret";
type ValuePart = Exclude<Part, "noret">;

interface Settings {
  cutoff: string; // YYYY-MM: "Up to" counts periods up to and including it
  values: string[]; // value columns, in order
  valuePart: ValuePart; // which periods the value columns add up
}
const DEFAULT: Settings = { cutoff: "2025-12", values: ["voucher_value", "input_less_paid"], valuePart: "all" };

/** The report's settings, kept per user in this browser. */
function useSettings(userId: string) {
  const key = `vat.irdReport.${userId}`;
  const [s, setS] = useState<Settings>(DEFAULT);
  useEffect(() => {
    try {
      const v = JSON.parse(localStorage.getItem(key) ?? "null") as Partial<Settings> | null;
      if (!v) return;
      setS({
        cutoff: typeof v.cutoff === "string" && /^\d{4}-\d{2}$/.test(v.cutoff) ? v.cutoff : DEFAULT.cutoff,
        values: Array.isArray(v.values) ? v.values.filter((k) => IRD_BY.has(k) || isRetKey(k)) : DEFAULT.values,
        valuePart: v.valuePart === "upto" || v.valuePart === "after" ? v.valuePart : "all",
      });
    } catch {
      /* default settings */
    }
  }, [key]);
  const set = useCallback(
    (f: (s: Settings) => Settings) =>
      setS((cur) => {
        const next = f(cur);
        try {
          localStorage.setItem(key, JSON.stringify(next));
        } catch {
          /* ignore */
        }
        return next;
      }),
    [key],
  );
  return [s, set] as const;
}

/** A report row: its label and which periods it counts. */
interface ReportRow {
  key: string;
  label: string;
  test: (r: PeriodRow) => boolean;
}

/**
 * IRD status report (VAT › IRD status › Report): periods counted by status, in total and up to / after a chosen
 * month, with value columns chosen from the IRD status figures and the VAT reconciliation lines. Clicking a count
 * (or choosing a line and part below) lists its periods.
 */
export default function IrdReportView() {
  const { supabase, company, user } = useApp();
  const [data, setData] = useState<IrdStatusData | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Periods whose return is held: Available on Schedule submissions, or a return file attached.
  const [returnHeld, setReturnHeld] = useState<Set<string>>(new Set());
  // IRD status comments (migration 0028) by month, newest first: shown when hovering over a listed period.
  const [comments, setComments] = useState<Map<string, { body: string; created_at: string; author_email: string | null }[]>>(new Map());
  const [settings, setSettings] = useSettings(user.id);
  const [pick, setPick] = useState<{ row: string; part: Part } | null>(null);
  const [adding, setAdding] = useState("");

  const load = useCallback(async () => {
    if (!company) return setData({ returns: [], statuses: [], vouchers: [], options: [] });
    try {
      const [d, subs, docs, filed, notes] = await Promise.all([
        loadIrdStatus(supabase, company.id),
        loadSubmissions(supabase, company.id).catch(() => [] as ScheduleSubmission[]),
        loadPeriodDocuments(supabase, company.id).catch(() => []),
        fetchAll<ReturnDocument>((a, b) =>
          supabase.from("return_documents").select("*").eq("company_id", company.id).eq("kind", "return").range(a, b),
        ).catch(() => [] as ReturnDocument[]),
        fetchAll<{ return_month: string; body: string; created_at: string; author_email: string | null }>((a, b) =>
          supabase
            .from("ird_status_comments")
            .select("return_month,body,created_at,author_email")
            .eq("company_id", company.id)
            .order("created_at", { ascending: false })
            .range(a, b),
        ).catch(() => []),
      ]);
      const byMonth = new Map<string, { body: string; created_at: string; author_email: string | null }[]>();
      for (const n of notes) byMonth.set(monthKey(n.return_month), [...(byMonth.get(monthKey(n.return_month)) ?? []), n]);
      setComments(byMonth);
      const held = new Set<string>();
      for (const f of filed) held.add(monthKey(f.return_month));
      for (const doc of docs) if (doc.item === "ret") held.add(doc.period);
      for (const s of subs) if (/^available$/i.test((s.return_availability ?? "").trim())) held.add(`held:${s.period_code}`);
      setReturnHeld(held);
      setData(d);
      setError(null);
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Could not load the IRD status register.";
      setError(isMissingTable(e) ? `${msg}. Run supabase/migrations/0007_ird_status.sql in the Supabase SQL Editor.` : msg);
      setData({ returns: [], statuses: [], vouchers: [], options: [] });
    }
  }, [supabase, company]);
  useEffect(() => {
    setData(null);
    setPick(null);
    void load();
  }, [load]);

  const rows = useMemo(() => buildPeriodRows(data), [data]);
  const hasReturn = useCallback(
    (r: PeriodRow) => returnHeld.has(r.month) || returnHeld.has(`held:${periodCode(r.month)}`),
    [returnHeld],
  );

  // Lines: Total, No return available, each status (built-in, then the company's own), Not set.
  const lines = useMemo<ReportRow[]>(() => {
    const statuses = [
      ...(Object.keys(IRD_STATUS_LABEL) as IrdBuiltinStatus[]).map((k) => ({ key: k as string, label: IRD_STATUS_LABEL[k] })),
      ...(data?.options ?? []).map((o) => ({ key: o.id, label: o.label })),
    ];
    return [
      { key: "total", label: "Total", test: () => true },
      { key: "no_return", label: "No return available", test: (r) => !hasReturn(r) },
      ...statuses.map((s) => ({ key: "s:" + s.key, label: s.label, test: (r: PeriodRow) => r.status === s.key })),
      { key: "unset", label: "Not set", test: (r) => !r.status },
    ];
  }, [data, hasReturn]);

  const needsLedger = settings.values.some((k) => isRetKey(k) && RET_BY.get(k)?.ledger);
  const { retValue, ledgerLoading } = useReturnLines(rows, needsLedger);
  const valueOf = useCallback(
    (r: PeriodRow, k: string): number | null => {
      const ird = IRD_BY.get(k);
      if (ird) return ird.get(r);
      return isRetKey(k) ? retValue(r, k) : null;
    },
    [retValue],
  );

  const { cutoff } = settings;
  // Up to / After count only periods with a return, so that Up to + After + No return available = Total count.
  // The No return available line itself splits its own periods (all without a return) up to / after the month.
  const inPart = (r: PeriodRow, part: Part, line?: ReportRow) => {
    if (part === "all") return true;
    if (part === "noret") return !hasReturn(r);
    if (line?.key !== "no_return" && !hasReturn(r)) return false;
    return part === "upto" ? r.month <= cutoff : r.month > cutoff;
  };
  const periodsOf = (line: ReportRow, part: Part) => rows.filter((r) => line.test(r) && inPart(r, part, line));
  const total = (list: PeriodRow[], k: string) => sum(list, (r) => valueOf(r, k) ?? 0);

  const cutoffLabel = `Up to ${mLabel(cutoff)}`;
  const afterLabel = `After ${mLabel(cutoff)}`;
  const partLabel = (p: Part) =>
    p === "all" ? "Total count" : p === "noret" ? "No return available" : p === "upto" ? cutoffLabel : afterLabel;
  const valuePartNote = settings.valuePart === "all" ? "" : settings.valuePart === "upto" ? ` (${cutoffLabel.toLowerCase()})` : ` (${afterLabel.toLowerCase()})`;
  const months = useMemo(() => rows.map((r) => r.month), [rows]);

  const noReturn = lines.find((l) => l.key === "no_return");
  const picked = pick ? lines.find((l) => l.key === pick.row) : null;
  const list = picked && pick ? periodsOf(picked, pick.part) : [];

  const CountCell = ({ line, part }: { line: ReportRow; part: Part }) => {
    const n = periodsOf(line, part).length;
    const on = pick?.row === line.key && pick.part === part;
    return (
      <td className={"num" + (on ? " bg-accent-soft" : "")}>
        <button
          type="button"
          className="bg-transparent border-0 p-0 cursor-pointer text-accent underline decoration-dotted font-mono tabular-nums"
          title={`List the ${n} period${n === 1 ? "" : "s"}: ${line.label}, ${partLabel(part).toLowerCase()}`}
          onClick={() => setPick(on ? null : { row: line.key, part })}
        >
          {n}
        </button>
      </td>
    );
  };

  function download() {
    const head = ["", "Total count", "No return available", cutoffLabel, afterLabel, ...settings.values.map((k) => valueName(k) + valuePartNote)];
    const body = [...lines.filter((l) => l.key === "no_return"), ...lines.filter((l) => l.key !== "no_return")].map((l) => [
      l.label,
      periodsOf(l, "all").length,
      periodsOf(l, "noret").length,
      periodsOf(l, "upto").length,
      periodsOf(l, "after").length,
      ...settings.values.map((k) => total(periodsOf(l, settings.valuePart), k)),
    ]);
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet([[`${company?.name ?? ""} — IRD status report`], [], head, ...body]);
    ws["!cols"] = head.map((h, i) => ({ wch: i === 0 ? 30 : Math.max(14, h.length + 2) }));
    XLSX.utils.book_append_sheet(wb, ws, "Report");
    if (picked && pick) {
      const lh = ["Period code", "Taxable period", "Status", "Return available", ...settings.values.map(valueName)];
      const statusName = (r: PeriodRow) => lines.find((l) => l.key.startsWith("s:") && l.test(r))?.label ?? "Not set";
      const lws = XLSX.utils.aoa_to_sheet([
        [`${picked.label}, ${partLabel(pick.part).toLowerCase()}`],
        lh,
        ...list.map((r) => [periodCode(r.month), mLabel(r.month), statusName(r), hasReturn(r) ? "Yes" : "No", ...settings.values.map((k) => valueOf(r, k))]),
      ]);
      lws["!cols"] = lh.map((h) => ({ wch: Math.max(14, h.length + 2) }));
      XLSX.utils.book_append_sheet(wb, lws, "Periods");
    }
    downloadWorkbook(wb, `IRD status report ${company?.name ?? ""} ${new Date().toISOString().slice(0, 10)}.xlsx`.replace(/\s+/g, " "));
  }

  /** Hover text of a listed period: its remarks, every comment with who wrote it and when. */
  const remarksTip = (r: PeriodRow) => {
    const list = comments.get(r.month) ?? [];
    if (list.length)
      return list
        .map((c) => `${new Date(c.created_at).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}${c.author_email ? " · " + c.author_email : ""}\n${c.body}`)
        .join("\n\n");
    return r.remarks?.trim() || "";
  };

  const statusOf = (r: PeriodRow) => lines.find((l) => l.key.startsWith("s:") && l.test(r))?.label ?? "Not set";

  return (
    <>
      <div className="bar">
        <label className="field">
          Count up to (and including)
          <select
            className="control bg-[#fff7c2]"
            value={cutoff}
            onChange={(e) => setSettings((s) => ({ ...s, cutoff: e.target.value }))}
          >
            {(months.includes(cutoff) ? months : [cutoff, ...months]).map((m) => (
              <option key={m} value={m}>
                {mLabel(m)}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          Values add up
          <select
            className="control"
            value={settings.valuePart}
            onChange={(e) => setSettings((s) => ({ ...s, valuePart: e.target.value as ValuePart }))}
          >
            <option value="all">All periods of the line</option>
            <option value="upto">Periods {cutoffLabel.toLowerCase()}</option>
            <option value="after">Periods {afterLabel.toLowerCase()}</option>
          </select>
        </label>
        <label className="field">
          Add a column
          <select
            className="control max-w-[320px]"
            value={adding}
            onChange={(e) => {
              const k = e.target.value;
              setAdding("");
              if (k) setSettings((s) => ({ ...s, values: s.values.includes(k) ? s.values : [...s.values, k] }));
            }}
          >
            <option value="">Choose…</option>
            <optgroup label="IRD status">
              {IRD_VALUES.filter((v) => !settings.values.includes(v.key)).map((v) => (
                <option key={v.key} value={v.key}>
                  {v.name}
                </option>
              ))}
            </optgroup>
            <optgroup label="VAT reconciliation">
              {REC_VALUES.filter((v) => !settings.values.includes(v.key)).map((v) => (
                <option key={v.key} value={v.key}>
                  {v.name}
                </option>
              ))}
            </optgroup>
          </select>
        </label>
        <button className="btn" type="button" onClick={() => setSettings(() => DEFAULT)}>
          Reset
        </button>
        <button className="btn" type="button" onClick={download} disabled={!data}>
          Download Excel
        </button>
      </div>

      {error && <div className="msg msg-err">{error}</div>}

      <div className="scroll">
        <table className="tbl">
          <thead>
            {data && noReturn && (
              <tr className="text-muted [&_td]:bg-line/50" title="Periods whose return is not held (shown apart; also counted in the lines below)">
                <td className="whitespace-nowrap italic">{noReturn.label}</td>
                <CountCell line={noReturn} part="all" />
                <td className="num"></td>
                <CountCell line={noReturn} part="upto" />
                <CountCell line={noReturn} part="after" />
                {settings.values.map((k) => {
                  const loadingLine = isRetKey(k) && RET_BY.get(k)?.ledger && ledgerLoading;
                  return (
                    <td key={k} className="num">
                      {loadingLine ? "…" : fmt(total(periodsOf(noReturn, settings.valuePart), k))}
                    </td>
                  );
                })}
              </tr>
            )}
            <tr>
              <th></th>
              <th className="num">Count</th>
              <th className="num">Count</th>
              <th className="num">Count</th>
              <th className="num">Count</th>
              {settings.values.map((k) => (
                <th key={k} className="num">
                  Value
                </th>
              ))}
            </tr>
            <tr>
              <th></th>
              <th className="num">Total count</th>
              <th className="num">No return available</th>
              <th className="num bg-[#fff7c2]">{cutoffLabel}</th>
              <th className="num">{afterLabel}</th>
              {settings.values.map((k, i) => (
                <th key={k} className="num">
                  <span className="inline-flex items-center gap-1">
                    {i > 0 && (
                      <button
                        type="button"
                        className="btn py-0 px-1 text-[11px]"
                        aria-label={`Move ${valueName(k)} left`}
                        onClick={() =>
                          setSettings((s) => {
                            const v = [...s.values];
                            [v[i - 1], v[i]] = [v[i], v[i - 1]];
                            return { ...s, values: v };
                          })
                        }
                      >
                        ←
                      </button>
                    )}
                    {valueName(k)}
                    {valuePartNote}
                    <button
                      type="button"
                      className="btn py-0 px-1 text-[11px]"
                      aria-label={`Remove ${valueName(k)}`}
                      title="Remove this column"
                      onClick={() => setSettings((s) => ({ ...s, values: s.values.filter((x) => x !== k) }))}
                    >
                      ×
                    </button>
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {!data ? (
              <tr>
                <td colSpan={5 + settings.values.length} className="note">
                  Loading…
                </td>
              </tr>
            ) : (
              lines.filter((l) => l.key !== "no_return").map((l) => (
                <tr key={l.key} className={l.key === "total" ? "total" : undefined}>
                  <td className="whitespace-nowrap">{l.label}</td>
                  <CountCell line={l} part="all" />
                  <CountCell line={l} part="noret" />
                  <CountCell line={l} part="upto" />
                  <CountCell line={l} part="after" />
                  {settings.values.map((k) => {
                    const loadingLine = isRetKey(k) && RET_BY.get(k)?.ledger && ledgerLoading;
                    return (
                      <td key={k} className="num">
                        {loadingLine ? <span className="text-muted">…</span> : fmt(total(periodsOf(l, settings.valuePart), k))}
                      </td>
                    );
                  })}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <div className="bar">
        <label className="field">
          List the periods of
          <select
            className="control"
            value={pick?.row ?? ""}
            onChange={(e) => setPick(e.target.value ? { row: e.target.value, part: pick?.part ?? "all" } : null)}
          >
            <option value="">Choose a line…</option>
            {lines.map((l) => (
              <option key={l.key} value={l.key}>
                {l.label}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          Periods
          <select
            className="control"
            value={pick?.part ?? "all"}
            disabled={!pick}
            onChange={(e) => pick && setPick({ ...pick, part: e.target.value as Part })}
          >
            <option value="all">All</option>
            <option value="noret">No return available</option>
            <option value="upto">{cutoffLabel}</option>
            <option value="after">{afterLabel}</option>
          </select>
        </label>
      </div>

      {picked && pick && (
        <div className="panel">
          <h2 className="text-[15px] font-semibold m-0">
            {picked.label}, {partLabel(pick.part).toLowerCase()}: {list.length} period{list.length === 1 ? "" : "s"}
          </h2>
          <div className="scroll">
            <table className="tbl">
              <thead>
                <tr>
                  <th>Period code</th>
                  <th>Taxable period</th>
                  <th>Status</th>
                  <th>Return available</th>
                  {settings.values.map((k) => (
                    <th key={k} className="num">
                      {valueName(k)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {list.map((r) => (
                  <tr key={r.month} title={remarksTip(r) ? `Remarks, ${mLabel(r.month)}:\n${remarksTip(r)}` : "No remarks"} className={remarksTip(r) ? "cursor-help" : undefined}>
                    <td className="font-mono">
                      {periodCode(r.month)}
                      {remarksTip(r) && (
                        <span className="ml-1.5 text-accent" aria-label="Has remarks">
                          <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true" className="inline -mt-0.5">
                            <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
                          </svg>
                        </span>
                      )}
                    </td>
                    <td className="whitespace-nowrap">{mLabel(r.month)}</td>
                    <td>{statusOf(r)}</td>
                    <td>{hasReturn(r) ? <span className="pill pill-good">Yes</span> : <span className="pill pill-bad">No</span>}</td>
                    {settings.values.map((k) => (
                      <td key={k} className="num">
                        {fmt(valueOf(r, k))}
                      </td>
                    ))}
                  </tr>
                ))}
                <tr className="total">
                  <td colSpan={4}>Total</td>
                  {settings.values.map((k) => (
                    <td key={k} className="num">
                      {fmt(total(list, k))}
                    </td>
                  ))}
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="note">
        Every taxable period from Jan 2020 is counted once in Total and once in its status line (Not set when it has no
        status), so the status lines add up to Total. No return available (the grey line above the headings, and the column
        beside Total count for each line) counts periods whose return is not held: not Available on Schedule submissions
        and no return file attached. “{cutoffLabel}” counts the periods with a return up to and
        including the month chosen (yellow), and After those after it, so Up to + After + No return available = Total count
        on every line (the grey line splits its own periods up to / after the month). Value columns add up the periods of the line (or only those up to /
        after the month, as chosen); pick any IRD status figure or VAT reconciliation line under Add a column, move it with
        ← and remove it with ×. Click a count, or choose a line below, to list its periods. Your choices are saved for you
        in this browser.
      </div>
    </>
  );
}
