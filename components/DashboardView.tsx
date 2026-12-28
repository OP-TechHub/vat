"use client";

import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useApp } from "./AppShell";
import { Modal } from "./tiep/ui";
import { fetchAll } from "@/lib/data";
import { MN } from "@/lib/format";
import {
  NO_USER,
  NO_VENDOR,
  VENDOR_TOPS,
  cleanSettings,
  drillHref,
  kilo,
  missing,
  missingCount,
  money,
  money0,
  monthlyStatus,
  notClaimed,
  notClaimedByUser,
  notClaimedByVendor,
  periodOf,
  total,
  yearOptions,
  type DashInvoice,
  type DashSettings,
  type Drill,
  type Part,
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
  part: Part;
  get: (s: Split) => number;
  /** Hatched, so it does not depend on colour alone. */
  hatch?: boolean;
}
const S1: Series[] = [
  { name: "Already claimed", color: BLUE, part: "claimed", get: (s) => s.claimed },
  { name: "Original invoice available", color: GREEN, part: "available", get: (s) => s.available },
  { name: "Original invoice not available", color: RED, part: "notAvailable", get: (s) => s.notAvailable },
  { name: "Original invoice not marked", color: GREY, part: "notMarked", get: (s) => s.notMarked, hatch: true },
];
const S2: Series[] = [
  { name: "Original invoice located", color: GREEN, part: "available", get: (s) => s.available },
  { name: "Original invoice not located", color: RED, part: "notAvailable", get: (s) => s.notAvailable },
  { name: "Original invoice not marked", color: GREY, part: "notMarked", get: (s) => s.notMarked, hatch: true },
];
/** Vendors: what is missing first. */
const S3: Series[] = [S2[1], S2[2], S2[0]];

const COLS = "posting_date,amount_lcy,original_invoice,claim_status,vendor_name";
const REFRESH_MS = 60_000;
const storeKey = (user: string) => `vat.dashboard.${user}`;

/**
 * VAT › Dashboard: the "VAT Invoice Tracker – Dashboard" workbook on the live ledger invoices. Three charts, the
 * monthly claim status and the not-claimed invoices by user and by vendor, for the period chosen under Settings
 * (View by calendar year, financial year or month). Every bar part, bar, total, KPI card and table figure opens
 * the list of those invoices (`/vat/dashboard/list`, downloadable). The invoices are read afresh when the period
 * changes, every minute, when the window regains focus and whenever the app's own data is reloaded.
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
  const byVendor = useMemo(() => (rows ? notClaimedByVendor(rows, period, settings.vendorTop) : null), [rows, period, settings.vendorTop]);
  const fmtDay = (d: string) => `${+d.slice(8)} ${MN[+d.slice(5, 7) - 1]} ${d.slice(0, 4)}`;
  const years = yearOptions(range.min, range.max, (draft ?? settings).year);
  const viewText =
    settings.viewBy === "month" ? "Month" : settings.viewBy === "cy" ? "Calendar year" : `Financial year · starts ${MN[settings.fyStart - 1]}`;
  const t = monthly?.total;
  const nc = t ? notClaimed(t) : 0;
  const all = t ? total(t) : 0;
  const per = { from: period.from, to: period.to };
  const kpiHref = (part: Drill["part"] | undefined, title: string) => drillHref({ ...per, part, title: `${title} · ${period.label}` });
  const monthEnd = (k: string) => `${k}-${String(new Date(Date.UTC(+k.slice(0, 4), +k.slice(5, 7), 0)).getUTCDate()).padStart(2, "0")}`;

  return (
    <div className="flex flex-col gap-4">
      <header className="dash-hero">
        <div className="min-w-0">
          <div className="text-[11px] uppercase tracking-[0.08em] text-muted font-semibold">VAT claim dashboard</div>
          <h1 className="text-[24px] leading-tight font-semibold m-0 mt-0.5">{period.label}</h1>
          <div className="text-[13px] text-muted mt-0.5">
            {fmtDay(period.from)} – {fmtDay(period.to)} · click any figure or bar to list its invoices
          </div>
          <div className="flex flex-wrap gap-1.5 mt-2.5">
            {[
              viewText,
              ...(settings.oneBar ? ["Users as one bar"] : []),
              settings.vendorTop ? `Top ${settings.vendorTop} vendors` : "All vendors",
            ].map((c) => (
              <button key={c} type="button" className="dash-chip" onClick={() => setDraft(settings)} title="Change in Settings">
                {c}
              </button>
            ))}
          </div>
        </div>
        <div className="flex flex-col items-end gap-2.5">
          <button className="btn btn-primary" type="button" onClick={() => setDraft(settings)} aria-haspopup="dialog">
            <GearIcon /> Settings
          </button>
          {updated && !error && (
            <div className="inline-flex items-center gap-1.5 text-xs text-muted" title="Read from the Invoice listing every minute and after every upload or edit">
              <span className="dash-live" aria-hidden="true" />
              Live · updated {updated.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}
            </div>
          )}
        </div>
      </header>
      {error && <div className="msg msg-err">Could not load the invoices: {error}</div>}

      <div className="grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(165px,1fr))]">
        <Kpi href={kpiHref(undefined, "All invoices")} label="Total invoices" value={t && `LKR ${compact(all)}`} sub={t && `${t.count.toLocaleString("en-LK")} invoices`} full={t && money(all)} color="var(--accent)" />
        <Kpi href={kpiHref("claimed", "Claimed")} label="Claimed" value={t && `LKR ${compact(t.claimed)}`} sub={t && `${t.n.claimed.toLocaleString("en-LK")} invoices · ${share(t.claimed, all)}`} full={t && money(t.claimed)} color={BLUE} />
        <Kpi href={kpiHref("notClaimed", "Not claimed")} label="Not claimed" value={t && `LKR ${compact(nc)}`} sub={t && `${(t.count - t.n.claimed).toLocaleString("en-LK")} invoices · ${share(nc, all)}`} full={t && money(nc)} color={RED} />
        <Kpi
          label="% claimed"
          value={t && (all ? ((t.claimed / all) * 100).toFixed(1) + "%" : "–")}
          color={BLUE}
          extra={t && <Meter parts={S1.map((s) => ({ color: s.color, value: s.get(t), hatch: s.hatch }))} />}
        />
        <Kpi href={kpiHref("available", "Not claimed, original located")} label="Not claimed · original located" value={t && `LKR ${compact(t.available)}`} sub={t && `${t.n.available.toLocaleString("en-LK")} invoices · ${share(t.available, nc)}`} full={t && money(t.available)} color={GREEN} />
        <Kpi href={kpiHref("missing", "Not claimed, original missing")} label="Not claimed · original missing" value={t && `LKR ${compact(missing(t))}`} sub={t && `${missingCount(t).toLocaleString("en-LK")} invoices · ${share(missing(t), nc)}`} full={t && money(missing(t))} color={RED} />
      </div>

      <ChartCard
        heading="Monthly claim status"
        sub={period.label}
        stats={t && [
          { label: "Total invoices", value: `LKR ${money0(all)}` },
          { label: "Claimed", value: `LKR ${money0(t.claimed)}`, color: BLUE },
          { label: "Not claimed", value: `LKR ${money0(nc)}`, color: RED },
        ]}
        series={S1}
        period={per}
        scope={{}}
        rows={monthly?.rows.map((r) => ({ label: r.label, split: r.split, filter: { from: `${r.month}-01`, to: monthEnd(r.month) } }))}
        totalRow={t}
        labelMin={settings.viewBy === "month" ? 0 : 100_000}
        fmtLabel={kilo}
        end={(s) => (total(s) ? `${compact(total(s))} · ${share(s.claimed, total(s))} claimed` : "")}
        first="Month"
        pct
        notes={t && t.notMarked > 0 ? [`LKR ${money(t.notMarked)} not claimed has no original-invoice mark yet (hatched grey); mark it Yes or No on the Invoice listing.`] : []}
      />

      <ChartCard
        heading="Not claimed by user"
        sub="Original invoice located vs not located"
        stats={byUser && [{ label: `Total not claimed (${period.label})`, value: `LKR ${money(notClaimed(byUser.total))}`, color: RED }]}
        series={S2}
        period={per}
        scope={{ part: "notClaimed" }}
        rows={
          byUser &&
          (settings.oneBar
            ? [{ label: period.label, split: byUser.total, filter: {} }]
            : byUser.rows.map((r) => ({ label: r.user, split: r.split, filter: { user: r.user } })))
        }
        totalRow={byUser?.total}
        labelMin={10_000}
        fmtLabel={money0}
        end={(s) => (notClaimed(s) ? `LKR ${money0(notClaimed(s))}` : "")}
        avatars={!settings.oneBar}
        first={settings.oneBar ? "Period" : "User ID"}
        empty="Nothing is waiting to be claimed in this period."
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

      <ChartCard
        heading="Not claimed by vendor"
        sub="Which vendors' original VAT invoices are missing: how many and how much (most missing first)"
        stats={
          byVendor && [
            { label: "Vendors with missing originals", value: `${byVendor.withMissing.toLocaleString("en-LK")} of ${byVendor.vendors.toLocaleString("en-LK")}` },
            { label: "Missing", value: `LKR ${money0(missing(byVendor.total))} · ${missingCount(byVendor.total).toLocaleString("en-LK")} inv.`, color: RED },
          ]
        }
        series={S3}
        period={per}
        scope={{ part: "notClaimed" }}
        rows={byVendor?.rows.map((r) => ({ label: r.vendor, split: r.split, filter: { vendor: r.vendor } }))}
        totalRow={byVendor?.total}
        labelMin={10_000}
        fmtLabel={money0}
        end={(s) => `${missingCount(s)} of ${s.count} missing · LKR ${money0(missing(s))}`}
        endPick={{ part: "missing" }}
        counts
        first="Vendor"
        empty="Nothing is waiting to be claimed in this period."
        notes={[
          ...(byVendor && byVendor.hidden > 0
            ? [`Showing the ${byVendor.rows.length} vendors with the most missing; ${byVendor.hidden} more not shown (Settings › Vendors shown). Totals include every vendor.`]
            : []),
          ...(byVendor?.rows.some((r) => r.vendor === NO_VENDOR) ? ["“(No vendor)” are invoices uploaded without a vendor name."] : []),
        ]}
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
          <fieldset className="flex flex-col gap-2 border-0 p-0 m-0">
            <legend className="text-xs text-muted mb-1">View by</legend>
            <div className="flex flex-wrap gap-1.5" role="radiogroup">
              {(
                [
                  ["cy", "Calendar year"],
                  ["fy", "Financial year"],
                  ["month", "Month"],
                ] as const
              ).map(([v, l]) => (
                <button
                  key={v}
                  type="button"
                  role="radio"
                  aria-checked={draft.viewBy === v}
                  className={"btn" + (draft.viewBy === v ? " btn-primary" : "")}
                  onClick={() => setDraft({ ...draft, viewBy: v })}
                >
                  {l}
                </button>
              ))}
            </div>
          </fieldset>
          <div className="grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(150px,1fr))]">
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
            {draft.viewBy === "month" && (
              <label className="field">
                Month
                <select className="control" value={draft.month} onChange={(e) => setDraft({ ...draft, month: +e.target.value })}>
                  {MN.map((m, i) => (
                    <option key={m} value={i + 1}>
                      {m}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {draft.viewBy === "fy" && (
              <label className="field">
                FY starts in
                <select className="control" value={draft.fyStart} onChange={(e) => setDraft({ ...draft, fyStart: +e.target.value })}>
                  {MN.map((m, i) => (
                    <option key={m} value={i + 1}>
                      {m}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
          <label className="flex items-center gap-2 text-[13px]">
            <input type="checkbox" checked={draft.oneBar} onChange={(e) => setDraft({ ...draft, oneBar: e.target.checked })} />
            Not claimed by user: show the whole period as a single bar
          </label>
          <label className="field max-w-[260px]">
            Not claimed by vendor: vendors shown
            <select className="control" value={draft.vendorTop} onChange={(e) => setDraft({ ...draft, vendorTop: +e.target.value })}>
              {VENDOR_TOPS.map((n) => (
                <option key={n} value={n}>
                  {n ? `Top ${n} (most missing first)` : "All vendors"}
                </option>
              ))}
            </select>
          </label>
          <div className="dash-preview">
            <div className="text-xs text-muted">Selected period</div>
            <div className="text-[15px] font-semibold">{periodOf(draft).label}</div>
            <div className="text-xs text-muted">
              {fmtDay(periodOf(draft).from)} – {fmtDay(periodOf(draft).to)} · kept for you in this browser
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}

/** 26.61M, 811.1k, 950 */
const compact = (v: number) =>
  Math.abs(v) >= 1e6
    ? (v / 1e6).toLocaleString("en-LK", { maximumFractionDigits: 2 }) + "M"
    : Math.abs(v) >= 1e3
      ? (v / 1e3).toLocaleString("en-LK", { maximumFractionDigits: 1 }) + "k"
      : Math.round(v).toLocaleString("en-LK");
const share = (part: number, whole: number) => (whole ? ((part / whole) * 100).toFixed(1) + "%" : "–");

function Kpi({
  label,
  value,
  sub,
  full,
  color,
  extra,
  href,
}: {
  /** The list of these invoices. */
  href?: string;
  label: string;
  value: string | null | undefined;
  sub?: string | null;
  full?: string | null;
  color: string;
  extra?: ReactNode;
}) {
  const body = (
    <>
      <div className="text-xs text-muted">{label}</div>
      <div className="text-[22px] font-semibold tabular-nums leading-tight mt-1">{value ?? <span className="dash-skel w-24" />}</div>
      {extra ?? <div className="text-xs text-muted tabular-nums mt-0.5">{sub ?? " "}</div>}
    </>
  );
  const style = { "--kpi": color } as CSSProperties;
  const title = full ? `LKR ${full}. Click to list these invoices.` : undefined;
  return href && value ? (
    <Link href={href} className="dash-kpi dash-link" style={style} title={title}>
      {body}
    </Link>
  ) : (
    <div className="dash-kpi" style={style} title={title}>
      {body}
    </div>
  );
}

/** A thin bar of the parts, for the % claimed card. */
function Meter({ parts }: { parts: { color: string; value: number; hatch?: boolean }[] }) {
  const sum = parts.reduce((t, p) => t + p.value, 0) || 1;
  return (
    <div className="flex h-2 rounded-full overflow-hidden mt-2 gap-[2px] bg-line" aria-hidden="true">
      {parts
        .filter((p) => p.value > 0)
        .map((p, i) => (
          <i key={i} style={{ width: `${(p.value / sum) * 100}%`, background: p.color, opacity: p.hatch ? 0.5 : 1 }} />
        ))}
    </div>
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
  /** What the row narrows the chart's invoices to (a month's dates, a user, a vendor). */
  filter: Partial<Drill>;
}

/**
 * A chart card: heading and headline figures, legend, the chart, notes, and the table view behind a button.
 * Every part, bar label, bar total and table figure links to the list of its invoices.
 */
function ChartCard({
  heading,
  sub,
  stats,
  series,
  period,
  scope,
  rows,
  totalRow,
  labelMin,
  fmtLabel,
  end,
  endPick,
  avatars,
  counts,
  first,
  pct,
  empty = "No invoices in this period.",
  notes,
}: {
  heading: string;
  sub: string;
  stats: { label: string; value: string; color?: string }[] | null | undefined;
  series: Series[];
  period: { from: string; to: string };
  /** What the whole chart is about (e.g. not claimed only). */
  scope: Partial<Drill>;
  rows: Row[] | null | undefined;
  totalRow: Split | undefined;
  labelMin: number;
  fmtLabel: (v: number) => string;
  end: (s: Split) => string;
  /** What a click on a bar's end figure lists, on top of the row (default: the whole row). */
  endPick?: Partial<Drill>;
  avatars?: boolean;
  /** Show invoice counts beside the amounts in the table. */
  counts?: boolean;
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
  const href = (filter: Partial<Drill>, label: string, extra: Partial<Drill> = {}, what?: string) =>
    drillHref({ ...period, ...scope, ...filter, ...extra, title: [heading, label, what].filter(Boolean).join(" · ") });
  const partHref = (r: Row, s: Series) => href(r.filter, r.label, { part: s.part }, s.name);
  const rowHref = (r: Row) => href(r.filter, r.label);
  const endHref = (r: Row) => href(r.filter, r.label, endPick, endPick?.part === "missing" ? "Original invoice missing" : undefined);
  const totalAsRow: Row = { label: "Total", split: totalRow ?? (rows?.[0]?.split as Split), filter: {} };
  const Num = ({ to, v, n }: { to: string; v: number; n?: number }) =>
    v ? (
      <Link href={to} className="dash-num" title="List these invoices">
        {money(v)}
        {counts && n != null && <span className="text-muted font-normal"> · {n}</span>}
      </Link>
    ) : (
      <>–</>
    );
  return (
    <section className="dash-card" aria-label={heading}>
      <div className="flex flex-wrap justify-between items-start gap-3">
        <div>
          <h2 className="text-[16px] font-semibold m-0">{heading}</h2>
          <div className="text-[13px] text-muted">{sub}</div>
        </div>
        <div className="flex flex-wrap gap-2">
          {(stats ?? []).map((s) => (
            <div key={s.label} className="dash-stat">
              <span className="text-[11px] text-muted inline-flex items-center gap-1.5">
                {s.color && <i className="inline-block w-2 h-2 rounded-full" style={{ background: s.color }} />}
                {s.label}
              </span>
              <span className="text-[14px] font-semibold tabular-nums">{s.value}</span>
            </div>
          ))}
        </div>
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
        {shown.map((s) => (
          <span key={s.name} className="inline-flex items-center gap-1.5">
            <svg width="14" height="10" aria-hidden="true">
              {s.hatch && <Hatch id={"lg-" + s.name.replace(/\W/g, "")} color={s.color} />}
              <rect width="14" height="10" rx="3" fill={s.hatch ? `url(#lg-${s.name.replace(/\W/g, "")})` : s.color} />
            </svg>
            {s.name}
          </span>
        ))}
      </div>
      {!rows ? (
        <div className="flex flex-col gap-3 py-2" aria-label="Loading">
          {[0.9, 0.7, 0.8, 0.55].map((w, i) => (
            <span key={i} className="dash-skel h-5" style={{ width: `${w * 100}%` }} />
          ))}
        </div>
      ) : nothing ? (
        <div className="dash-empty">{empty}</div>
      ) : (
        <StackedBars
          rows={rows}
          series={shown}
          labelMin={labelMin}
          fmtLabel={fmtLabel}
          end={end}
          avatars={avatars}
          partHref={partHref}
          rowHref={rowHref}
          endHref={endHref}
        />
      )}
      {notes.map((n) => (
        <div key={n} className="msg msg-warn">
          {n}
        </div>
      ))}
      <div className="flex justify-end">
        <button className="btn" type="button" aria-pressed={table} onClick={() => setTable((t) => !t)}>
          {table ? "Hide table" : "Show table"}
        </button>
      </div>
      {table && rows && totalRow && (
        <div className="scroll">
          <table className="tbl">
            <thead>
              <tr>
                <th>{first}</th>
                {shown.map((s) => (
                  <th key={s.name} className="num">
                    {s.name}
                    {counts && " · #"}
                  </th>
                ))}
                <th className="num">Total not claimed{counts && " · #"}</th>
                {pct && (
                  <>
                    <th className="num">Total invoices</th>
                    <th className="num">% claimed</th>
                  </>
                )}
              </tr>
            </thead>
            <tbody>
              {[...rows.map((r) => ({ r, tot: false })), { r: totalAsRow, tot: true }].map(({ r, tot }) => (
                <tr key={r.label + tot} className={r === totalAsRow ? "total" : undefined}>
                  <td>
                    <Link href={rowHref(r)} className="dash-num" title="List these invoices">
                      {r.label}
                    </Link>
                  </td>
                  {shown.map((s) => (
                    <td key={s.name} className="num">
                      <Num to={partHref(r, s)} v={s.get(r.split)} n={r.split.n[s.part]} />
                    </td>
                  ))}
                  <td className="num">
                    <Num to={href(r.filter, r.label, { part: "notClaimed" }, "Not claimed")} v={notClaimed(r.split)} n={r.split.count - r.split.n.claimed} />
                  </td>
                  {pct && (
                    <>
                      <td className="num">
                        <Num to={rowHref(r)} v={total(r.split)} />
                      </td>
                      <td className="num">{share(r.split.claimed, total(r.split))}</td>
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

const initials = (name: string) =>
  name === NO_USER
    ? "?"
    : name
        .replace(/^.*\\/, "")
        .split(/[\s._-]+/)
        .filter(Boolean)
        .slice(0, 2)
        .map((w) => w[0]!.toUpperCase())
        .join("");

const ROW_H = 40;
const BAR_H = 24;
const AXIS_H = 24;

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
/** Long labels (vendor names) are cut to fit the label column; the full name is in the tooltip. */
const clip = (s: string, max: number) => (s.length > max ? s.slice(0, max - 1) + "…" : s);

/** An SVG element that behaves like a link: click, Enter, focus ring. */
function linkProps(go: () => void, label: string) {
  return {
    role: "link" as const,
    tabIndex: 0,
    "aria-label": label,
    className: "dash-hit",
    onClick: go,
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        go();
      }
    },
  };
}

/**
 * Horizontal stacked bars, first row at the top: rounded ends, a 2 px surface gap between parts, value labels
 * where they fit, the bar's total at its end, a highlighted row and a tooltip per part on hover. A part, a bar
 * label or a bar's end figure opens the list of its invoices.
 */
function StackedBars({
  rows,
  series,
  labelMin,
  fmtLabel,
  end,
  avatars,
  partHref,
  rowHref,
  endHref,
}: {
  rows: Row[];
  series: Series[];
  labelMin: number;
  fmtLabel: (v: number) => string;
  end: (s: Split) => string;
  avatars?: boolean;
  partHref: (r: Row, s: Series) => string;
  rowHref: (r: Row) => string;
  endHref: (r: Row) => string;
}) {
  const router = useRouter();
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
  const [tip, setTip] = useState<{ x: number; y: number; row: number; s: Series | null } | null>(null);
  const [hot, setHot] = useState<number | null>(null);

  const maxChars = 26;
  const labelW = Math.min(avatars ? 190 : 220, Math.max(...rows.map((r) => Math.min(r.label.length, maxChars))) * 7.2 + (avatars ? 44 : 16));
  const endW = Math.min(230, Math.max(...rows.map((r) => end(r.split).length)) * 6.4 + 14);
  const plotW = Math.max(120, width - labelW - endW);
  const tot = (r: Row) => series.reduce((t, s) => t + s.get(r.split), 0);
  const ts = ticks(Math.max(...rows.map(tot)));
  const top = ts[ts.length - 1] || 1;
  const x = (v: number) => (v / top) * plotW;
  const height = rows.length * ROW_H + AXIS_H;
  const tipAt = (e: React.MouseEvent, row: number, s: Series | null) => {
    const b = box.current!.getBoundingClientRect();
    setTip({ x: e.clientX - b.left, y: e.clientY - b.top, row, s });
  };

  return (
    <div ref={box} className="relative" onMouseLeave={() => (setTip(null), setHot(null))}>
      <svg width={width} height={height} role="group" aria-label="Stacked bar chart; each part opens its invoices. Use Show table for the figures." className="block">
        {series.filter((s) => s.hatch).map((s) => (
          <Hatch key={s.name} id={`${uid}-h`} color={s.color} />
        ))}
        <defs>
          {rows.map((r, i) => (
            <clipPath key={i} id={`${uid}-c${i}`}>
              <rect x={labelW} y={i * ROW_H + (ROW_H - BAR_H) / 2} width={Math.max(x(tot(r)), 1)} height={BAR_H} rx={5} />
            </clipPath>
          ))}
        </defs>
        {hot != null && <rect x={0} y={hot * ROW_H + 2} width={width} height={ROW_H - 4} rx={8} fill="var(--accent-soft)" opacity={0.6} />}
        <g transform={`translate(${labelW},0)`}>
          {ts.map((t) => (
            <g key={t} transform={`translate(${x(t)},0)`}>
              <line y1={0} y2={rows.length * ROW_H} stroke="var(--line)" strokeWidth={1} strokeDasharray={t ? "3 4" : undefined} />
              <text y={rows.length * ROW_H + 16} textAnchor="middle" fontSize={11} fill="var(--muted)">
                {axisFmt(t, top)}
              </text>
            </g>
          ))}
        </g>
        {rows.map((r, i) => {
          const y = i * ROW_H + (ROW_H - BAR_H) / 2;
          const cy = y + BAR_H / 2;
          const dim = hot != null && hot !== i;
          let acc = 0;
          const endText = end(r.split);
          return (
            <g key={r.label + i} opacity={dim ? 0.45 : 1} style={{ transition: "opacity 150ms" }} onMouseEnter={() => setHot(i)}>
              <g {...linkProps(() => router.push(rowHref(r)), `${r.label}: list all its invoices`)} onMouseMove={(e) => tipAt(e, i, null)}>
                <rect x={0} y={y - 4} width={labelW - 4} height={BAR_H + 8} fill="transparent" />
                {avatars && (
                  <g>
                    <circle cx={14} cy={cy} r={12} fill="var(--accent-soft)" />
                    <text x={14} y={cy + 4} textAnchor="middle" fontSize={10.5} fontWeight={600} fill="var(--accent)">
                      {initials(r.label)}
                    </text>
                  </g>
                )}
                <text x={avatars ? 32 : labelW - 10} y={cy + 4} textAnchor={avatars ? "start" : "end"} fontSize={12.5} fontWeight={hot === i ? 600 : 400} fill="var(--ink)">
                  {clip(r.label, maxChars)}
                </text>
              </g>
              <g clipPath={`url(#${uid}-c${i})`} className="dash-grow" style={{ animationDelay: `${i * 40}ms` }}>
                {series.map((s) => {
                  const v = s.get(r.split);
                  if (v <= 0) return null;
                  const x0 = labelW + x(acc);
                  const w = x(v);
                  acc += v;
                  const text = fmtLabel(v);
                  const fits = v >= labelMin && w >= text.length * 6.6 + 10;
                  return (
                    <g
                      key={s.name}
                      {...linkProps(() => router.push(partHref(r, s)), `${r.label}, ${s.name}: LKR ${money(v)}, ${r.split.n[s.part]} invoices. Open the list.`)}
                      onMouseMove={(e) => tipAt(e, i, s)}
                    >
                      <rect x={x0} y={y} width={Math.max(w, 1)} height={BAR_H} fill={s.hatch ? `url(#${uid}-h)` : s.color} stroke="var(--surface)" strokeWidth={2} />
                      {fits && (
                        <text x={x0 + w / 2} y={cy + 4} textAnchor="middle" fontSize={11} fontWeight={600} fill={s.hatch ? "var(--ink)" : "#fff"} pointerEvents="none">
                          {text}
                        </text>
                      )}
                    </g>
                  );
                })}
              </g>
              {endText && (
                <g {...linkProps(() => router.push(endHref(r)), `${r.label}: ${endText}. Open the list.`)} onMouseMove={() => setTip(null)}>
                  <text x={labelW + x(tot(r)) + 8} y={cy + 4} fontSize={11.5} fill="var(--muted)" className="tabular-nums dash-endlabel">
                    {endText}
                  </text>
                </g>
              )}
            </g>
          );
        })}
      </svg>
      {tip && (
        <div className="dash-tip" style={{ left: Math.max(8, Math.min(tip.x + 14, width - 260)), top: tip.y + 14 }} role="status">
          <div className="font-semibold mb-0.5">{rows[tip.row].label}</div>
          {tip.s ? (
            <>
              <div className="flex items-center gap-1.5">
                <span className="inline-block w-2.5 h-2.5 rounded-sm" style={{ background: tip.s.color }} />
                {tip.s.name}
              </div>
              <div className="text-[14px] font-semibold tabular-nums mt-0.5">LKR {money(tip.s.get(rows[tip.row].split))}</div>
              <div className="text-muted">
                {rows[tip.row].split.n[tip.s.part].toLocaleString("en-LK")} invoices · {share(tip.s.get(rows[tip.row].split), tot(rows[tip.row]))} of LKR{" "}
                {money(tot(rows[tip.row]))}
              </div>
            </>
          ) : (
            <div className="text-muted">
              {rows[tip.row].split.count.toLocaleString("en-LK")} invoices · LKR {money(tot(rows[tip.row]))}
            </div>
          )}
          <div className="text-accent mt-1">Click to list the invoices</div>
        </div>
      )}
    </div>
  );
}
