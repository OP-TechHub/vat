"use client";

import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useApp } from "./AppShell";
import { Modal } from "./tiep/ui";
import { fetchAll } from "@/lib/data";
import { MN } from "@/lib/format";
import {
  NO_USER,
  cleanSettings,
  kilo,
  money,
  money0,
  monthlyStatus,
  notClaimed,
  notClaimedByUser,
  periodOf,
  total,
  yearOptions,
  type DashInvoice,
  type DashSettings,
  type Split,
} from "@/lib/dashboard";

/** Colours of the workbook's charts. */
const BLUE = "#5B7A99";
const GREEN = "#1B9E77";
const RED = "#D64545";
const GREY = "#9AA3AD";

interface Series {
  name: string;
  color: string;
  get: (s: Split) => number;
  /** Hatched, so it does not depend on colour alone. */
  hatch?: boolean;
}
const S1: Series[] = [
  { name: "Already claimed", color: BLUE, get: (s) => s.claimed },
  { name: "Original invoice available", color: GREEN, get: (s) => s.available },
  { name: "Original invoice not available", color: RED, get: (s) => s.notAvailable },
  { name: "Original invoice not marked", color: GREY, get: (s) => s.notMarked, hatch: true },
];
const S2: Series[] = [
  { name: "Original invoice located", color: GREEN, get: (s) => s.available },
  { name: "Original invoice not located", color: RED, get: (s) => s.notAvailable },
  { name: "Original invoice not marked", color: GREY, get: (s) => s.notMarked, hatch: true },
];

const COLS = "posting_date,amount_lcy,original_invoice,claim_status";
const REFRESH_MS = 60_000;
const storeKey = (user: string) => `vat.dashboard.${user}`;

/**
 * VAT › Dashboard: the "VAT Invoice Tracker – Dashboard" workbook on the live ledger invoices. Two charts, the
 * monthly claim status and the not-claimed invoices by user, for the period chosen under Settings (View by
 * calendar year, financial year or month). The invoices are read afresh when the period changes, every minute,
 * when the window regains focus and whenever the app's own data is reloaded (after an upload or an edit).
 */
export default function DashboardView() {
  const { supabase, company, user, data } = useApp();
  const [settings, setSettings] = useState<DashSettings>(() => cleanSettings(null));
  const [draft, setDraft] = useState<DashSettings | null>(null);
  useEffect(() => {
    try {
      setSettings(cleanSettings(JSON.parse(window.localStorage.getItem(storeKey(user.id)) ?? "null")));
    } catch {
      /* keep the defaults */
    }
  }, [user.id]);
  const apply = (s: DashSettings) => {
    setSettings(s);
    setDraft(null);
    window.localStorage.setItem(storeKey(user.id), JSON.stringify(s));
  };

  const period = useMemo(() => periodOf(settings), [settings]);
  const [rows, setRows] = useState<DashInvoice[] | null>(null);
  const [range, setRange] = useState<{ min: string | null; max: string | null }>({ min: null, max: null });
  const [error, setError] = useState<string | null>(null);
  const [updated, setUpdated] = useState<Date | null>(null);
  const hasUserId = useRef(true);

  const load = useCallback(async () => {
    if (!company) return setRows([]);
    const query = (cols: string) =>
      fetchAll<DashInvoice>((a, b) =>
        supabase
          .from("invoice_claim_status")
          .select(cols)
          .eq("company_id", company.id)
          .gte("posting_date", period.from)
          .lte("posting_date", period.to)
          .order("posting_date")
          .order("invoice_no")
          .range(a, b) as unknown as PromiseLike<{ data: DashInvoice[] | null; error: { message: string } | null }>,
      );
    const edge = (asc: boolean) =>
      supabase.from("invoice_claim_status").select("posting_date").eq("company_id", company.id).order("posting_date", { ascending: asc }).limit(1);
    try {
      let got: DashInvoice[];
      try {
        got = await query(COLS + (hasUserId.current ? ",user_id" : ""));
      } catch (e) {
        // Before migration 0042 the view has no user_id: show every invoice without a user.
        if (!(e instanceof Error && /user_id/.test(e.message))) throw e;
        hasUserId.current = false;
        got = await query(COLS);
      }
      const [lo, hi] = await Promise.all([edge(true), edge(false)]);
      setRows(got);
      setRange({ min: lo.data?.[0]?.posting_date ?? null, max: hi.data?.[0]?.posting_date ?? null });
      setUpdated(new Date());
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [supabase, company, period.from, period.to]);

  useEffect(() => {
    setRows(null);
  }, [company?.id, period.from, period.to]);
  // data.invoices changes whenever the app reloads its data (uploads, edits): read again then too.
  useEffect(() => {
    void load();
  }, [load, data.invoices]);
  useEffect(() => {
    const again = () => document.visibilityState === "visible" && void load();
    const t = window.setInterval(again, REFRESH_MS);
    window.addEventListener("focus", again);
    document.addEventListener("visibilitychange", again);
    return () => {
      window.clearInterval(t);
      window.removeEventListener("focus", again);
      document.removeEventListener("visibilitychange", again);
    };
  }, [load]);

  const monthly = useMemo(() => (rows ? monthlyStatus(rows, period) : null), [rows, period]);
  const byUser = useMemo(() => (rows ? notClaimedByUser(rows, period) : null), [rows, period]);
  const fmtDay = (d: string) => `${+d.slice(8)} ${MN[+d.slice(5, 7) - 1]} ${d.slice(0, 4)}`;
  const years = yearOptions(range.min, range.max, (draft ?? settings).year);

  return (
    <>
      <div className="bar justify-between items-center">
        <div>
          <div className="text-[15px] font-semibold">{period.label}</div>
          <div className="note">
            {fmtDay(period.from)} to {fmtDay(period.to)}
            {updated && ` · live from the Invoice listing, updated ${updated.toLocaleTimeString("en-GB")}`}
          </div>
        </div>
        <button className="btn" type="button" onClick={() => setDraft(settings)} aria-haspopup="dialog">
          <GearIcon /> Settings
        </button>
      </div>
      {error && <div className="msg msg-err">Could not load the invoices: {error}</div>}

      <ChartCard
        heading="Monthly claim status"
        title={
          monthly &&
          `${period.label}:  Total invoices = LKR ${money0(total(monthly.total))}   |   Claimed = LKR ${money0(monthly.total.claimed)}   |   Not claimed = LKR ${money0(notClaimed(monthly.total))}`
        }
        series={S1}
        rows={monthly?.rows.map((r) => ({ label: r.label, split: r.split }))}
        totalRow={monthly?.total}
        labelMin={settings.viewBy === "month" ? 0 : 100_000}
        fmtLabel={kilo}
        outline={1}
        first="Month"
        pct
        notes={
          monthly && monthly.total.notMarked > 0
            ? [`LKR ${money(monthly.total.notMarked)} not claimed has no original-invoice mark yet (hatched grey); mark it Yes or No on the Invoice listing.`]
            : []
        }
      />

      <ChartCard
        heading="Not claimed invoices by user – original invoice located vs not located"
        title={byUser && `Total LKR value of the Not claimed (${period.label}) = LKR ${money(notClaimed(byUser.total))}`}
        series={S2}
        rows={byUser && (settings.oneBar ? [{ label: period.label, split: byUser.total }] : byUser.rows.map((r) => ({ label: r.user, split: r.split })))}
        totalRow={byUser?.total}
        labelMin={10_000}
        fmtLabel={money0}
        outline={2}
        first={settings.oneBar ? "Period" : "User ID"}
        empty="No invoices are waiting to be claimed in this period."
        notes={(() => {
          const none = byUser?.rows.find((r) => r.user === NO_USER);
          if (!none) return [];
          return [
            hasUserId.current
              ? `LKR ${money(notClaimed(none.split))} (${none.split.count} invoices) has no user ID: uploaded before User ID was required. Upload those months again to fill it in.`
              : "User IDs are not available yet: run supabase/migrations/0042_ledger_user_id.sql.",
          ];
        })()}
      />

      {draft && (
        <Modal
          title="Dashboard settings"
          onClose={() => setDraft(null)}
          footer={
            <>
              <button className="btn" type="button" onClick={() => setDraft(null)}>
                Cancel
              </button>
              <button className="btn btn-primary" type="button" onClick={() => apply(draft)}>
                Apply
              </button>
            </>
          }
        >
          <div className="grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(150px,1fr))]">
            <label className="field">
              View by
              <select className="control" value={draft.viewBy} onChange={(e) => setDraft({ ...draft, viewBy: e.target.value as DashSettings["viewBy"] })}>
                <option value="cy">Calendar year</option>
                <option value="fy">Financial year</option>
                <option value="month">Month</option>
              </select>
            </label>
            <label className="field">
              {draft.viewBy === "fy" ? "Year the FY starts in" : "Year"}
              <select className="control" value={draft.year} onChange={(e) => setDraft({ ...draft, year: +e.target.value })}>
                {years.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              Month
              <select className="control" value={draft.month} disabled={draft.viewBy !== "month"} onChange={(e) => setDraft({ ...draft, month: +e.target.value })}>
                {MN.map((m, i) => (
                  <option key={m} value={i + 1}>
                    {m}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              FY starts in
              <select className="control" value={draft.fyStart} disabled={draft.viewBy !== "fy"} onChange={(e) => setDraft({ ...draft, fyStart: +e.target.value })}>
                {MN.map((m, i) => (
                  <option key={m} value={i + 1}>
                    {m}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label className="flex items-center gap-2 text-[13px]">
            <input type="checkbox" checked={draft.oneBar} onChange={(e) => setDraft({ ...draft, oneBar: e.target.checked })} />
            Not claimed by user: show the whole period as a single bar
          </label>
          <div className="note">
            Selected period: <strong>{periodOf(draft).label}</strong> ({fmtDay(periodOf(draft).from)} to {fmtDay(periodOf(draft).to)}). Your settings
            are kept for you in this browser.
          </div>
        </Modal>
      )}
    </>
  );
}

function GearIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
    </svg>
  );
}

interface Row {
  label: string;
  split: Split;
}

/** A chart with its legend, the table view behind a button, and notes. */
function ChartCard({
  heading,
  title,
  series,
  rows,
  totalRow,
  labelMin,
  fmtLabel,
  outline,
  first,
  pct,
  empty = "No invoices in this period.",
  notes,
}: {
  heading: string;
  title: string | null | undefined;
  series: Series[];
  rows: Row[] | null | undefined;
  totalRow: Split | undefined;
  labelMin: number;
  fmtLabel: (v: number) => string;
  outline: number;
  first: string;
  pct?: boolean;
  empty?: string;
  notes: string[];
}) {
  const [table, setTable] = useState(false);
  // The not-marked part only shows when there is some.
  const shown = series.filter((s) => !s.hatch || (rows ?? []).some((r) => s.get(r.split) > 0));
  const sum = (s: Split) => shown.reduce((t, x) => t + x.get(s), 0);
  const nothing = !!rows && rows.every((r) => sum(r.split) === 0);
  return (
    <section className="panel" aria-label={heading}>
      <div className="bar justify-between items-start">
        <div>
          <h2 className="text-[15px] font-semibold m-0">{heading}</h2>
          {title && <div className="text-[13px] mt-0.5">{title}</div>}
        </div>
        <button className="btn" type="button" aria-pressed={table} onClick={() => setTable((t) => !t)}>
          {table ? "Hide table" : "Show table"}
        </button>
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted" aria-hidden="true">
        {shown.map((s) => (
          <span key={s.name} className="inline-flex items-center gap-1.5">
            <svg width="12" height="12">
              <Swatch s={s} id={"lg-" + s.name.replace(/\W/g, "")} size={12} outline={outline} />
            </svg>
            {s.name}
          </span>
        ))}
      </div>
      {!rows ? (
        <div className="note">Loading…</div>
      ) : nothing ? (
        <div className="note">{empty}</div>
      ) : (
        <StackedBars rows={rows} series={shown} labelMin={labelMin} fmtLabel={fmtLabel} outline={outline} />
      )}
      {notes.map((n) => (
        <div key={n} className="msg msg-warn">
          {n}
        </div>
      ))}
      {table && rows && totalRow && (
        <div className="scroll">
          <table className="tbl">
            <thead>
              <tr>
                <th>{first}</th>
                {shown.map((s) => (
                  <th key={s.name} className="num">
                    {s.name}
                  </th>
                ))}
                {pct ? (
                  <>
                    <th className="num">Total not claimed</th>
                    <th className="num">Total invoices</th>
                    <th className="num">% claimed</th>
                  </>
                ) : (
                  <th className="num">Total not claimed</th>
                )}
              </tr>
            </thead>
            <tbody>
              {[...rows.map((r) => ({ ...r, tot: false })), { label: "Total", split: totalRow, tot: true }].map((r) => (
                <tr key={r.label + r.tot} className={r.tot ? "total" : undefined}>
                  <td>{r.label}</td>
                  {shown.map((s) => (
                    <td key={s.name} className="num">
                      {dash(s.get(r.split))}
                    </td>
                  ))}
                  <td className="num">{dash(notClaimed(r.split))}</td>
                  {pct && (
                    <>
                      <td className="num">{dash(total(r.split))}</td>
                      <td className="num">{total(r.split) ? ((r.split.claimed / total(r.split)) * 100).toFixed(1) + "%" : "–"}</td>
                    </>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

const dash = (v: number) => (v ? money(v) : "–");

function Swatch({ s, id, size, outline }: { s: Series; id: string; size: number; outline: number }) {
  return (
    <>
      {s.hatch && <Hatch id={id} color={s.color} />}
      <rect x={0.5} y={0.5} width={size - 1} height={size - 1} rx={2} fill={s.hatch ? `url(#${id})` : s.color} stroke="var(--ink)" strokeWidth={Math.min(outline, 1)} />
    </>
  );
}

function Hatch({ id, color }: { id: string; color: string }) {
  return (
    <defs>
      <pattern id={id} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
        <rect width="6" height="6" fill={color} opacity="0.35" />
        <line x1="0" y1="0" x2="0" y2="6" stroke={color} strokeWidth="2.5" />
      </pattern>
    </defs>
  );
}

const ROW_H = 32;
const BAR_H = 22;
const AXIS_H = 22;

/** Nice round axis steps for a maximum. */
function ticks(max: number): number[] {
  if (max <= 0) return [0];
  const raw = max / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((f) => f * mag).find((s) => s >= raw)!;
  const out: number[] = [];
  for (let v = 0; v <= max + step * 0.001; v += step) out.push(v);
  if (out[out.length - 1] < max) out.push(out[out.length - 1] + step);
  return out;
}
const axisFmt = (v: number, top: number) =>
  top >= 2_000_000 ? `${(v / 1e6).toLocaleString("en-LK", { maximumFractionDigits: 1 })}M` : top >= 2_000 ? `${Math.round(v / 1000).toLocaleString("en-LK")}k` : String(v);

/** Horizontal stacked bars, first row at the top, with value labels and a hover tooltip per segment. */
function StackedBars({
  rows,
  series,
  labelMin,
  fmtLabel,
  outline,
}: {
  rows: Row[];
  series: Series[];
  labelMin: number;
  fmtLabel: (v: number) => string;
  outline: number;
}) {
  const uid = useId().replace(/:/g, "");
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(800);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  const [tip, setTip] = useState<{ x: number; y: number; row: Row; s: Series } | null>(null);

  const labelW = Math.min(170, Math.max(...rows.map((r) => r.label.length)) * 7.2 + 14);
  const plotW = Math.max(120, width - labelW - 24);
  const tot = (r: Row) => series.reduce((t, s) => t + s.get(r.split), 0);
  const ts = ticks(Math.max(...rows.map(tot)));
  const top = ts[ts.length - 1] || 1;
  const x = (v: number) => (v / top) * plotW;
  const height = rows.length * ROW_H + AXIS_H + 6;

  return (
    <div ref={box} className="relative" onMouseLeave={() => setTip(null)}>
      <svg width={width} height={height} role="img" aria-label="Stacked bar chart; use Show table for the figures" className="block">
        {series.filter((s) => s.hatch).map((s) => (
          <Hatch key={s.name} id={`${uid}-h`} color={s.color} />
        ))}
        <g transform={`translate(${labelW},0)`}>
          {ts.map((t) => (
            <g key={t} transform={`translate(${x(t)},0)`}>
              <line y1={0} y2={rows.length * ROW_H} stroke="var(--line)" strokeWidth={1} />
              <text y={rows.length * ROW_H + 15} textAnchor="middle" fontSize={11} fill="var(--muted)">
                {axisFmt(t, top)}
              </text>
            </g>
          ))}
        </g>
        {rows.map((r, i) => {
          const y = i * ROW_H + (ROW_H - BAR_H) / 2;
          let acc = 0;
          return (
            <g key={r.label + i}>
              <text x={labelW - 8} y={y + BAR_H / 2 + 4} textAnchor="end" fontSize={12} fill="var(--ink)">
                {r.label}
              </text>
              {series.map((s) => {
                const v = s.get(r.split);
                if (v <= 0) return null;
                const x0 = labelW + x(acc);
                const w = x(v);
                acc += v;
                const text = fmtLabel(v);
                const fits = v >= labelMin && w >= text.length * 6.6 + 8;
                return (
                  <g
                    key={s.name}
                    onMouseMove={(e) => {
                      const b = box.current!.getBoundingClientRect();
                      setTip({ x: e.clientX - b.left, y: e.clientY - b.top, row: r, s });
                    }}
                  >
                    <rect
                      x={x0}
                      y={y}
                      width={Math.max(w, 1)}
                      height={BAR_H}
                      fill={s.hatch ? `url(#${uid}-h)` : s.color}
                      stroke="var(--ink)"
                      strokeWidth={outline}
                      strokeLinejoin="round"
                    />
                    {fits && (
                      <text x={x0 + w / 2} y={y + BAR_H / 2 + 4} textAnchor="middle" fontSize={11} fontWeight={600} fill={s.hatch ? "var(--ink)" : "#fff"} pointerEvents="none">
                        {text}
                      </text>
                    )}
                  </g>
                );
              })}
            </g>
          );
        })}
      </svg>
      {tip && (
        <div
          className="absolute z-10 pointer-events-none bg-surface border border-line rounded px-2.5 py-1.5 text-xs shadow-md whitespace-nowrap"
          style={{ left: Math.min(tip.x + 12, width - 230), top: tip.y + 12 }}
          role="status"
        >
          <div className="font-semibold">{tip.row.label}</div>
          <div className="flex items-center gap-1.5">
            <span className="inline-block w-2.5 h-2.5 rounded-sm" style={{ background: tip.s.color }} />
            {tip.s.name}: LKR {money(tip.s.get(tip.row.split))}
          </div>
          <div className="text-muted">
            {tot(tip.row) ? ((tip.s.get(tip.row.split) / tot(tip.row)) * 100).toFixed(1) : "0.0"}% of LKR {money(tot(tip.row))}
          </div>
        </div>
      )}
    </div>
  );
}

