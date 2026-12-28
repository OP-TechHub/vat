"use client";

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import * as XLSX from "xlsx";
import { useApp } from "./AppShell";
import UploadPanel from "./UploadPanel";
import ReturnDataUpload from "./ReturnDataUpload";
import SubmissionsUpload from "./SubmissionsUpload";
import CusdecListingUpload, { listingTemplate } from "./CusdecListingUpload";
import CustomsUpload from "./CustomsUpload";
import { ALL_YEARS, mLabel, monthKey, yearLabel } from "@/lib/format";
import { loadCustomsEntries, loadSubmissions } from "@/lib/data";
import { downloadWorkbook } from "@/lib/download";
import { customsTemplateFilename, customsTemplateWorkbook, submissionsWorkbook, templateFilename, templateWorkbook } from "@/lib/parse";
import { customsDataWorkbook, ledgerDataWorkbook, returnsDataWorkbook, scheduleDataWorkbook } from "@/lib/uploadData";
import { listingWorkbook, loadListing, type CusdecRow, type Direction } from "@/lib/cusdecListing";
import { comparePeriods, periodLabel, type ScheduleSubmission } from "@/lib/submissions";
import { customsEntryMonth } from "@/lib/matchDocuments";
import { salesTemplateWorkbook } from "@/lib/sales";
import { customsPerm } from "@/lib/permissions";
import { pm, rm } from "@/lib/reports";
import type { CustomsEntry, ReconDirection } from "@/lib/types";

/** A period of a data set: its key (sortable), label and the rows held for it. */
interface Period {
  key: string;
  label: string;
  count: number;
}

interface DataSet {
  key: string;
  title: string;
  /** Where the data is shown and kept. */
  tab: { label: string; href: string };
  /** What the periods are. */
  periodNote: string;
  /** Periods held, oldest first; null while loading. */
  periods: Period[] | null;
  error?: string | null;
  /** The rows of the periods picked (keys from..to inclusive), in the upload's layout. */
  download?: (keys: Set<string>) => XLSX.WorkBook;
  templates: { label: string; get: () => void }[];
  /** The upload panel, when the user may upload here. */
  upload?: ReactNode;
  /** Uploaded on another page: where. */
  uploadElsewhere?: { label: string; href: string };
}

const NO_DATE = "~"; // sorts after every month key
const n = (v: number) => v.toLocaleString("en-LK");
const stamp = () => new Date().toISOString().slice(0, 10);
const fileSafe = (s: string) => s.replace(/[\\/:*?"<>|]+/g, "-").replace(/\s+/g, " ").trim();

/** Count rows per key into periods, oldest first. */
function periodsOf<T>(rows: T[], keyOf: (r: T) => string, label: (k: string) => string, cmp = (a: string, b: string) => a.localeCompare(b)): Period[] {
  const by = new Map<string, number>();
  for (const r of rows) {
    const k = keyOf(r);
    by.set(k, (by.get(k) ?? 0) + 1);
  }
  return [...by.entries()].sort((a, b) => cmp(a[0], b[0])).map(([key, count]) => ({ key, label: label(key), count }));
}
const monthLabel = (k: string) => (k === NO_DATE ? "No date" : mLabel(k));

/**
 * VAT › Data & uploads: every upload that feeds the VAT tabs in one place. For each, what is held (rows per
 * period), a From / To pick of the periods to download in the upload's own layout (so it can be corrected in Excel
 * and uploaded back), the blank template, and the upload itself (with the tab's upload permission). Only the data
 * sets of tabs the user may view are listed.
 */
export default function DataUploadsView() {
  const { supabase, company, year, months, perm, data, loading } = useApp();
  const can = (t: Parameters<typeof perm>[0]) => perm(t);
  const pInv = can("invoices");
  const pSch = can("schedule");
  const pRet = can("returns");
  const pSub = can("submissions");
  const pCus = can("cusdecs");
  const pCustoms = { export: customsPerm(perm, "export"), import: customsPerm(perm, "import") };

  // Data sets not held in the app's year data, loaded here.
  const [subs, setSubs] = useState<ScheduleSubmission[] | null>(null);
  const [listing, setListing] = useState<CusdecRow[] | null>(null);
  const [customs, setCustoms] = useState<Record<ReconDirection, CustomsEntry[] | null>>({ export: null, import: null });
  const [errors, setErrors] = useState<Record<string, string | null>>({});
  const fail = (k: string) => (e: unknown) => setErrors((x) => ({ ...x, [k]: e instanceof Error ? e.message : String(e) }));

  const loadSubs = useCallback(async () => {
    if (!company || !pSub.view) return setSubs([]);
    await loadSubmissions(supabase, company.id).then(setSubs, (e) => (setSubs([]), fail("subs")(e)));
  }, [supabase, company, pSub.view]);
  const loadList = useCallback(async () => {
    if (!company || !pCus.view) return setListing([]);
    await loadListing(supabase, company.id).then(setListing, (e) => (setListing([]), fail("listing")(e)));
  }, [supabase, company, pCus.view]);
  const loadCustoms = useCallback(
    async (d: ReconDirection) => {
      const set = (rows: CustomsEntry[]) => setCustoms((x) => ({ ...x, [d]: rows }));
      if (!company || !pCustoms[d].view) return set([]);
      await loadCustomsEntries(supabase, d, company.id).then(set, (e) => (set([]), fail("customs_" + d)(e)));
    },
    [supabase, company, pCustoms.export.view, pCustoms.import.view],
  );
  useEffect(() => {
    setErrors({});
    setSubs(null);
    setListing(null);
    setCustoms({ export: null, import: null });
    void loadSubs();
    void loadList();
    void loadCustoms("export");
    void loadCustoms("import");
  }, [loadSubs, loadList, loadCustoms]);

  // Upload months of the monthly uploads.
  const [ledgerMonth, setLedgerMonth] = useState(months[0]);
  const [scheduleMonth, setScheduleMonth] = useState(months[0]);
  useEffect(() => {
    setLedgerMonth((m) => (months.includes(m) ? m : months[0]));
    setScheduleMonth((m) => (months.includes(m) ? m : months[0]));
  }, [months]);

  const invoices = useMemo(() => data.invoices.filter((r) => months.includes(pm(r))), [data.invoices, months]);
  const schedule = useMemo(() => data.schedule.filter((r) => months.includes(rm(r))), [data.schedule, months]);
  const returns = useMemo(() => data.returns.filter((r) => months.includes(monthKey(r.return_month))), [data.returns, months]);
  const yr = year === ALL_YEARS ? "all tax years" : `tax year ${yearLabel(year)}`;
  const name = company?.name ?? "";

  const sets: DataSet[] = [];
  if (pInv.view)
    sets.push({
      key: "ledger",
      title: "Ledger invoice list",
      tab: { label: "Invoice listing", href: "/vat/invoices" },
      periodNote: `Posting month, ${yr}`,
      periods: loading ? null : periodsOf(invoices, pm, mLabel),
      download: (ks) => ledgerDataWorkbook(invoices.filter((r) => ks.has(pm(r)))),
      templates: [{ label: "Template", get: () => downloadWorkbook(templateWorkbook("ledger"), templateFilename("ledger")) }],
      upload: pInv.upload && (
        <UploadPanel
          kind="ledger"
          month={ledgerMonth}
          onMonthChange={setLedgerMonth}
          existingCount={(m) => invoices.filter((r) => pm(r) === m).length}
          canReplace={pInv.delete}
        />
      ),
    });
  if (pSch.view)
    sets.push({
      key: "schedule",
      title: "IRD input schedule",
      tab: { label: "IRD input schedule", href: "/vat/schedule" },
      periodNote: `Return month, ${yr}`,
      periods: loading ? null : periodsOf(schedule, rm, mLabel),
      download: (ks) => scheduleDataWorkbook(schedule.filter((r) => ks.has(rm(r)))),
      templates: [{ label: "Template", get: () => downloadWorkbook(templateWorkbook("schedule"), templateFilename("schedule")) }],
      upload: pSch.upload && (
        <UploadPanel
          kind="schedule"
          month={scheduleMonth}
          onMonthChange={setScheduleMonth}
          existingCount={(m) => schedule.filter((r) => rm(r) === m).length}
          canReplace={pSch.delete}
        />
      ),
    });
  if (pRet.view)
    sets.push({
      key: "returns",
      title: "VAT return data",
      tab: { label: "VAT reconciliation", href: "/vat/returns" },
      periodNote: `Taxable period, ${yr}`,
      periods: loading ? null : periodsOf(returns, (r) => monthKey(r.return_month), mLabel),
      download: (ks) => returnsDataWorkbook(returns.filter((r) => ks.has(monthKey(r.return_month)))),
      templates: [{ label: "Template", get: () => downloadWorkbook(returnsDataWorkbook([]), "VAT Return_Upload template.xlsx") }],
      upload: pRet.upload && <ReturnDataUpload />,
    });
  if (pSub.view)
    sets.push({
      key: "submissions",
      title: "Schedule submissions (DVAT Plan)",
      tab: { label: "Schedule submissions", href: "/vat/submissions" },
      periodNote: "Period code, all periods",
      periods: subs && periodsOf(subs, (r) => r.period_code, periodLabel, comparePeriods),
      error: errors.subs,
      download: (ks) => submissionsWorkbook((subs ?? []).filter((r) => ks.has(r.period_code)).sort((a, b) => comparePeriods(a.period_code, b.period_code)), name),
      templates: [{ label: "Template", get: () => downloadWorkbook(submissionsWorkbook([]), "Schedule submissions template.xlsx") }],
      upload: pSub.upload && (
        <SubmissionsUpload held={new Set((subs ?? []).map((r) => r.period_code))} canReplace={pSub.delete} onSaved={loadSubs} />
      ),
    });
  if (pCus.view) {
    const listingUpload = pCus.upload && <CusdecListingUpload rows={listing ?? []} canReplace={pCus.delete} onSaved={loadList} />;
    for (const d of ["export", "import"] as Direction[]) {
      const rows = listing?.filter((r) => r.direction === d) ?? null;
      sets.push({
        key: "listing_" + d,
        title: `${d === "export" ? "Export" : "Import"} CUSDECs listing (Customs report)`,
        tab: { label: "CusDecs", href: "/vat/cusdecs" },
        periodNote: "CusDec month, all years",
        periods: rows && periodsOf(rows, (r) => monthKey(r.cusdec_date) || NO_DATE, monthLabel),
        error: errors.listing,
        download: (ks) =>
          listingWorkbook(
            d,
            (rows ?? []).filter((r) => ks.has(monthKey(r.cusdec_date) || NO_DATE)).sort((a, b) => a.cusdec_date.localeCompare(b.cusdec_date)),
            name,
          ),
        templates: [{ label: "Template", get: () => listingTemplate(d) }],
        upload: listingUpload,
      });
    }
  }
  for (const d of ["export", "import"] as ReconDirection[]) {
    if (!pCustoms[d].view) continue;
    const rows = customs[d];
    const monthOf = (e: CustomsEntry) => customsEntryMonth(e) ?? NO_DATE;
    const reg = d === "export" ? "/registers/exports" : "/registers/imports";
    sets.push({
      key: "customs_" + d,
      title: `${d === "export" ? "Export" : "Import"} CusDec entries (line by line)`,
      tab: d === "export" ? { label: "Export reconciliation", href: "/vat/exports" } : { label: "Import Register", href: "/vat/imports" },
      periodNote: "CusDec month, all years",
      periods: rows && periodsOf(rows, monthOf, monthLabel),
      error: errors["customs_" + d],
      download: (ks) => customsDataWorkbook(d, (rows ?? []).filter((r) => ks.has(monthOf(r))), customsEntryMonth),
      templates: [{ label: "Template", get: () => downloadWorkbook(customsTemplateWorkbook(d), customsTemplateFilename(d)) }],
      upload: pCustoms[d].upload && <CustomsUpload direction={d} entries={rows ?? []} onDone={() => loadCustoms(d)} />,
    });
    if (d === "export" && perm("reg_exports").view)
      sets.push({
        key: "sales_export",
        title: "Export sales line list (Business Central)",
        tab: { label: "Registers › Export Register", href: "/registers/exports" },
        periodNote: "Kept in Registers",
        periods: [],
        templates: [{ label: "Template", get: () => downloadWorkbook(salesTemplateWorkbook("Export"), "Export sales lines template.xlsx") }],
        uploadElsewhere: { label: "Upload in Registers", href: reg },
      });
  }

  // From / To picked per data set (period keys); unset = the first / last period held.
  const [pick, setPick] = useState<Record<string, { from?: string; to?: string }>>({});
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => {
    setPick({});
    setOpen(null);
  }, [company?.id]);

  const range = (s: DataSet) => {
    const ps = s.periods ?? [];
    const keys = ps.map((p) => p.key);
    let i = keys.indexOf(pick[s.key]?.from ?? "");
    let j = keys.indexOf(pick[s.key]?.to ?? "");
    if (i < 0) i = 0;
    if (j < 0) j = ps.length - 1;
    if (i > j) [i, j] = [j, i];
    const chosen = ps.slice(i, j + 1);
    return { ps, i, j, chosen, rows: chosen.reduce((t, p) => t + p.count, 0), all: chosen.length === ps.length };
  };

  const download = (s: DataSet) => {
    const r = range(s);
    if (!s.download || !r.rows) return;
    const span = r.all ? "all" : r.i === r.j ? r.ps[r.i].label : `${r.ps[r.i].label} to ${r.ps[r.j].label}`;
    downloadWorkbook(s.download(new Set(r.chosen.map((p) => p.key))), fileSafe(`${s.title.replace(/ \(.*\)$/, "")} ${name} ${span} ${stamp()}.xlsx`));
  };

  const openSet = sets.find((s) => s.key === open);

  return (
    <>
      <div className="note">
        Every upload that feeds the VAT tabs. Pick the periods and Download data to get what is held in the upload’s own
        layout: it can be corrected in Excel and uploaded back. Template gives the blank layout. Ledger, schedule and return
        data follow the Tax year chosen above (choose All for every year); the others cover all periods. Documents (returns,
        acknowledgements, credit vouchers, CusDec PDFs) stay on their tabs.
      </div>

      <div className="scroll">
        <table className="tbl">
          <thead>
            <tr>
              <th>Data</th>
              <th>Kept on</th>
              <th className="num">Rows held</th>
              <th>Periods held</th>
              <th>From</th>
              <th>To</th>
              <th className="num">Rows picked</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {sets.map((s) => {
              const r = range(s);
              const held = (s.periods ?? []).reduce((t, p) => t + p.count, 0);
              const sel = (which: "from" | "to", idx: number) => (
                <select
                  className="control"
                  aria-label={`${s.title}: ${which}`}
                  value={r.ps[idx]?.key ?? ""}
                  disabled={!r.ps.length}
                  onChange={(e) => setPick((x) => ({ ...x, [s.key]: { ...x[s.key], [which]: e.target.value } }))}
                >
                  {r.ps.map((p) => (
                    <option key={p.key} value={p.key}>
                      {p.label} · {n(p.count)}
                    </option>
                  ))}
                </select>
              );
              return (
                <tr key={s.key} className={open === s.key ? "bg-accent-soft" : undefined}>
                  <td className="wrapc">
                    <div className="font-medium">{s.title}</div>
                    <div className="text-xs text-muted">{s.periodNote}</div>
                  </td>
                  <td>
                    <Link href={s.tab.href} className="underline">
                      {s.tab.label}
                    </Link>
                  </td>
                  {s.uploadElsewhere ? (
                    <td colSpan={5} className="text-muted">
                      Uploaded and kept in Registers; VAT reads it from there.
                    </td>
                  ) : s.error ? (
                    <td colSpan={5}>
                      <span className="text-bad">Could not load: {s.error}</span>
                    </td>
                  ) : s.periods == null ? (
                    <td colSpan={5} className="text-muted">
                      Loading…
                    </td>
                  ) : !s.periods.length ? (
                    <td colSpan={5} className="text-muted">
                      Nothing held yet.
                    </td>
                  ) : (
                    <>
                      <td className="num">{n(held)}</td>
                      <td>
                        {r.ps.length === 1 ? r.ps[0].label : `${r.ps.length} · ${r.ps[0].label} – ${r.ps[r.ps.length - 1].label}`}
                      </td>
                      <td>{sel("from", r.i)}</td>
                      <td>{sel("to", r.j)}</td>
                      <td className="num">{n(r.rows)}</td>
                    </>
                  )}
                  <td>
                    <div className="flex gap-1.5">
                      {s.download && (
                        <button className="btn" type="button" disabled={!r.rows} onClick={() => download(s)} title="The periods picked, in the upload layout">
                          Download data
                        </button>
                      )}
                      {s.templates.map((t) => (
                        <button key={t.label} className="btn" type="button" onClick={t.get}>
                          {t.label}
                        </button>
                      ))}
                      {s.upload ? (
                        <button
                          className={"btn" + (open === s.key ? " btn-primary" : "")}
                          type="button"
                          aria-expanded={open === s.key}
                          onClick={() => setOpen((o) => (o === s.key ? null : s.key))}
                        >
                          Upload
                        </button>
                      ) : (
                        s.uploadElsewhere && (
                          <Link className="btn" href={s.uploadElsewhere.href}>
                            {s.uploadElsewhere.label}
                          </Link>
                        )
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
            {!sets.length && (
              <tr>
                <td colSpan={8} className="text-muted">
                  You have no access to any VAT data for this company.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {openSet?.upload && (
        <div className="flex flex-col gap-2.5">
          <div className="bar justify-between items-center">
            <h2 className="text-[15px] font-semibold m-0">Upload: {openSet.title}</h2>
            <button className="btn" type="button" onClick={() => setOpen(null)}>
              Close
            </button>
          </div>
          {openSet.upload}
        </div>
      )}
    </>
  );
}
