"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type ReactNode } from "react";
import { useApp } from "./AppShell";
import CellInput, { EditSwitch, parseCellNumber } from "./CellInput";
import { ClearFilters, FilterRow, useColumnFilters, type ColumnSpec } from "./ColumnFilters";
import { Modal } from "./tiep/ui";
import { MN } from "@/lib/format";
import { isMissingTable } from "@/lib/documents";
import { downloadWorkbook } from "@/lib/download";
import {
  availLabel,
  fyOf,
  listingWorkbook,
  loadListing,
  parseListing,
  periodOf,
  reportDate,
  type CusdecRow,
  type Direction,
  type ParsedListing,
} from "@/lib/cusdecListing";

/** Amount with thousands separators and the given decimals. */
const fmt = (n: number | null | undefined, places = 2) =>
  n == null || isNaN(n) ? "" : n.toLocaleString("en-LK", { minimumFractionDigits: places, maximumFractionDigits: places });
/** "2018-06-09" -> "09 Jun 2018". */
const fmtDate = (d: string | null) => (d ? `${d.slice(8, 10)} ${MN[+d.slice(5, 7) - 1]} ${d.slice(0, 4)}` : "");

type Show = "" | "available" | "missing";
type Field = Exclude<keyof CusdecRow, "id" | "company_id" | "direction" | "updated_at" | "updated_by">;

/** One column of a direction's table: heading, field, how it is shown and edited. */
interface Col {
  key: string;
  label: string;
  field?: Field;
  kind?: "text" | "num" | "date";
  places?: number;
  num?: boolean;
  total?: boolean;
}

const EXPORT_COLS: Col[] = [
  { key: "office", label: "Office", field: "office", kind: "text" },
  { key: "series", label: "Series", field: "series", kind: "text" },
  { key: "cusdec_no", label: "CusDec", field: "cusdec_no", kind: "text" },
  { key: "cusdec_date", label: "Date", field: "cusdec_date", kind: "date" },
  { key: "party", label: "Exporter", field: "party", kind: "text" },
  { key: "value", label: "FOB", field: "value", kind: "num", places: 2, num: true, total: true },
  { key: "quantity", label: "Quantity", field: "quantity", kind: "num", places: 3, num: true, total: true },
  { key: "verified_date", label: "Verified date", field: "verified_date", kind: "date" },
  { key: "released_date", label: "Released date", field: "released_date", kind: "date" },
  { key: "period", label: "Period" },
  { key: "fy", label: "FY" },
  { key: "available", label: "CusDec availability", field: "available" },
  { key: "remarks", label: "Remarks", field: "remarks", kind: "text" },
];
const IMPORT_COLS: Col[] = [
  { key: "office", label: "Office", field: "office", kind: "text" },
  { key: "series", label: "Series", field: "series", kind: "text" },
  { key: "cusdec_no", label: "CusDec", field: "cusdec_no", kind: "text" },
  { key: "cusdec_date", label: "Date", field: "cusdec_date", kind: "date" },
  { key: "party", label: "Importer", field: "party", kind: "text" },
  { key: "value", label: "CIF value", field: "value", kind: "num", places: 2, num: true, total: true },
  { key: "duty", label: "Duty", field: "duty", kind: "num", places: 2, num: true, total: true },
  { key: "vat", label: "VAT", field: "vat", kind: "num", places: 2, num: true, total: true },
  { key: "vat_exempted", label: "VAT exempted", field: "vat_exempted", kind: "num", places: 2, num: true, total: true },
  { key: "vat_paid", label: "VAT paid", field: "vat_paid", kind: "num", places: 2, num: true, total: true },
  { key: "vat_deferred", label: "VAT deferred", field: "vat_deferred", kind: "num", places: 2, num: true, total: true },
  { key: "released_date", label: "Released date", field: "released_date", kind: "date" },
  { key: "period", label: "Period" },
  { key: "fy", label: "FY" },
  { key: "available", label: "CusDec availability", field: "available" },
  { key: "remarks", label: "Remarks", field: "remarks", kind: "text" },
];
const colsOf = (d: Direction) => (d === "export" ? EXPORT_COLS : IMPORT_COLS);
const specs = (cols: Col[]): ColumnSpec[] => cols.map((c) => ({ key: c.key, label: c.label, num: c.num, className: c.num ? "num" : undefined }));
const EXPORT_SPECS = specs(EXPORT_COLS);
const IMPORT_SPECS = specs(IMPORT_COLS);

const valueOf = (r: CusdecRow, c: Col): string | number | boolean | null => {
  if (c.key === "period") return periodOf(r.cusdec_date);
  if (c.key === "fy") return fyOf(r.cusdec_date);
  if (c.key === "available") return availLabel(r.direction, r.available);
  return r[c.field!] as string | number | null;
};
const keyOf = (r: { office: string; series: string; cusdec_no: string; cusdec_date: string }) =>
  [r.office, r.series, r.cusdec_no, r.cusdec_date].join("|");

const DIR_KEY = "vat.cusdecs.direction";

interface Draft {
  office: string;
  series: string;
  cusdec_no: string;
  cusdec_date: string;
  party: string;
  value: string;
  available: boolean;
  remarks: string;
}
const blankDraft = (d: Direction): Draft => ({
  office: "",
  series: d === "export" ? "E" : "I",
  cusdec_no: "",
  cusdec_date: new Date().toISOString().slice(0, 10),
  party: "",
  value: "",
  available: false,
  remarks: "",
});

/**
 * CusDecs: the Customs Import/Export Report listings of the company's import and export CusDecs (the "Import
 * CUSDECs" / "Export CUSDECs" workbooks), with whether each CusDec is available. One click switches between import
 * and export. Availability is toggled by clicking its pill; every field can be changed in place, and CusDecs added
 * or deleted, with edit permission; or the report is uploaded again. Download Excel gives the same layout back.
 */
export default function CusdecsView() {
  const { supabase, company, user, perm, flash } = useApp();
  const p = perm("cusdecs");
  const [rows, setRows] = useState<CusdecRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dir, setDirState] = useState<Direction>("export");
  const [show, setShow] = useState<Show>("");
  const [fy, setFy] = useState("");
  const [editOn, setEditOn] = useState(false);
  const editing = p.edit && editOn;
  const [busy, setBusy] = useState<string | null>(null);
  const cfExport = useColumnFilters(EXPORT_SPECS);
  const cfImport = useColumnFilters(IMPORT_SPECS);
  const cf = dir === "export" ? cfExport : cfImport;
  const cols = colsOf(dir);

  useEffect(() => {
    const d = window.localStorage.getItem(DIR_KEY);
    if (d === "import" || d === "export") setDirState(d);
  }, []);
  const setDir = (d: Direction) => {
    setDirState(d);
    setFy("");
    window.localStorage.setItem(DIR_KEY, d);
  };

  // Upload: the parsed report waiting for Save.
  const fileRef = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState<ParsedListing | null>(null);
  const [parseError, setParseError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Add a CusDec.
  const [draft, setDraft] = useState<Draft | null>(null);

  const load = useCallback(async () => {
    if (!company) {
      setRows([]);
      return;
    }
    try {
      setRows(await loadListing(supabase, company.id));
      setError(null);
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Could not load the CusDecs.";
      setError(isMissingTable(e) ? `${msg}. Run supabase/migrations/0039_cusdec_listing.sql in the Supabase SQL Editor.` : msg);
      setRows([]);
    }
  }, [supabase, company]);

  useEffect(() => {
    setRows(null);
    setPending(null);
    void load();
  }, [load]);

  const ofDir = useMemo(() => (rows ?? []).filter((r) => r.direction === dir), [rows, dir]);
  const counts = useMemo(() => {
    const c = { export: 0, import: 0 };
    for (const r of rows ?? []) c[r.direction]++;
    return c;
  }, [rows]);
  const years = useMemo(() => [...new Set(ofDir.map((r) => fyOf(r.cusdec_date)))].sort().reverse(), [ofDir]);
  const shown = useMemo(() => {
    let r = ofDir;
    if (fy) r = r.filter((x) => fyOf(x.cusdec_date) === fy);
    if (show === "available") r = r.filter((x) => x.available);
    else if (show === "missing") r = r.filter((x) => !x.available);
    return cf.apply(r, (x) => Object.fromEntries(cols.map((c) => [c.key, valueOf(x, c)])));
  }, [ofDir, fy, show, cf.apply, cols]);
  const scope = useMemo(() => (fy ? ofDir.filter((x) => fyOf(x.cusdec_date) === fy) : ofDir), [ofDir, fy]);
  const avail = scope.filter((r) => r.available).length;

  async function save(row: CusdecRow, patch: Partial<CusdecRow>) {
    setBusy(row.id);
    const { error: err } = await supabase
      .from("cusdec_listing")
      .update({ ...patch, updated_by: user.id, updated_at: new Date().toISOString() })
      .eq("id", row.id);
    if (err) flash("Could not save: " + (/cusdec_listing_key/.test(err.message) ? "another CusDec already has that office, series, number and date." : err.message), true);
    else {
      flash(null);
      setRows((rs) => (rs ?? []).map((r) => (r.id === row.id ? { ...r, ...patch } : r)));
    }
    setBusy(null);
  }

  async function remove(row: CusdecRow) {
    if (!window.confirm(`Delete ${dir} CusDec ${row.series} ${row.cusdec_no} of ${fmtDate(row.cusdec_date)}?`)) return;
    setBusy(row.id);
    const { error: err } = await supabase.from("cusdec_listing").delete().eq("id", row.id);
    if (err) flash("Could not delete: " + err.message, true);
    else {
      flash(`Deleted CusDec ${row.cusdec_no}.`);
      setRows((rs) => (rs ?? []).filter((r) => r.id !== row.id));
    }
    setBusy(null);
  }

  async function add() {
    if (!company || !draft) return;
    const no = draft.cusdec_no.trim();
    const date = reportDate(draft.cusdec_date);
    const value = draft.value.trim() ? parseCellNumber(draft.value, 2) : null;
    if (!no) return flash("Enter the CusDec number.", true);
    if (!date) return flash("Enter the CusDec date.", true);
    if (value === undefined) return flash(`“${draft.value}” is not a number.`, true);
    setBusy("add");
    const { error: err } = await supabase.from("cusdec_listing").insert({
      company_id: company.id,
      direction: dir,
      office: draft.office.trim().toUpperCase(),
      series: draft.series.trim().toUpperCase(),
      cusdec_no: no,
      cusdec_date: date,
      party: draft.party.trim() || null,
      value,
      available: draft.available,
      remarks: draft.remarks.trim() || null,
      updated_by: user.id,
    });
    setBusy(null);
    if (err) {
      flash("Could not add: " + (/cusdec_listing_key|duplicate/.test(err.message) ? "that CusDec (office, series, number and date) is already held." : err.message), true);
      return;
    }
    flash(`Added ${dir} CusDec ${no}.`);
    setDraft(null);
    await load();
  }

  function onFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setParseError(null);
    setPending(null);
    const rd = new FileReader();
    rd.onload = () => {
      try {
        setPending(parseListing(rd.result as ArrayBuffer, file.name));
      } catch (err) {
        setParseError(err instanceof Error ? err.message : "Could not read the file.");
      }
    };
    rd.onerror = () => setParseError("Could not read the file.");
    rd.readAsArrayBuffer(file);
  }

  const heldKeys = useMemo(() => {
    if (!pending) return new Set<string>();
    return new Set((rows ?? []).filter((r) => r.direction === pending.direction).map(keyOf));
  }, [rows, pending]);
  const pendingKeys = useMemo(() => (pending ? new Set(pending.rows.map(keyOf)) : new Set<string>()), [pending]);
  const replacing = pending ? [...pendingKeys].filter((k) => heldKeys.has(k)).length : 0;
  const blocked = replacing > 0 && !p.delete;

  async function saveUpload() {
    if (!pending || !company || blocked) return;
    setSaving(true);
    const { error: err } = await supabase.rpc("upload_cusdec_listing", {
      p_company: company.id,
      p_direction: pending.direction,
      p_rows: pending.rows,
    });
    setSaving(false);
    if (err) {
      flash(
        "Could not save: " + err.message + (/function|schema cache/i.test(err.message) ? ". Run supabase/migrations/0039_cusdec_listing.sql first." : ""),
        true,
      );
      return;
    }
    flash(`Saved ${pendingKeys.size} ${pending.direction} CusDecs.`);
    setDir(pending.direction);
    setPending(null);
    if (fileRef.current) fileRef.current.value = "";
    await load();
  }

  function cancelUpload() {
    setPending(null);
    setParseError(null);
    if (fileRef.current) fileRef.current.value = "";
  }

  const label = dir === "export" ? "Export" : "Import";
  const stamp = () => new Date().toISOString().slice(0, 10);
  const download = () =>
    downloadWorkbook(
      listingWorkbook(dir, [...shown].sort((a, b) => a.cusdec_date.localeCompare(b.cusdec_date)), company?.name ?? ""),
      `${label} CUSDECs ${company?.name ?? ""} ${fy} ${stamp()}.xlsx`.replace(/\s+/g, " "),
    );
  const template = () => downloadWorkbook(listingWorkbook(dir, []), `${label} CUSDECs template.xlsx`);

  const cell = (r: CusdecRow, c: Col): ReactNode => {
    const rowBusy = busy === r.id;
    if (c.key === "available") {
      const text = availLabel(r.direction, r.available);
      const cls = "pill " + (r.available ? "pill-good" : "pill-bad");
      if (!p.edit) return <span className={cls}>{text}</span>;
      return (
        <button
          type="button"
          className={cls + " border-0 cursor-pointer"}
          disabled={rowBusy}
          title={`Click to mark ${availLabel(r.direction, !r.available)}`}
          aria-label={`CusDec ${r.cusdec_no}: ${text}. Click to mark ${availLabel(r.direction, !r.available)}`}
          onClick={() => void save(r, { available: !r.available })}
        >
          {text}
        </button>
      );
    }
    if (c.key === "period") return periodOf(r.cusdec_date);
    if (c.key === "fy") return fyOf(r.cusdec_date);
    const f = c.field!;
    const v = r[f] as string | number | null;
    if (editing && c.kind) {
      const required = f === "cusdec_no" || f === "cusdec_date";
      return (
        <CellInput
          key={r.id + f + String(v)}
          value={v == null ? "" : String(v)}
          kind={c.kind === "num" ? "num" : "text"}
          className={c.kind === "num" ? "w-[120px]" : c.kind === "date" ? "w-[105px]" : f === "remarks" || f === "party" ? "w-[180px]" : "w-[80px]"}
          disabled={rowBusy}
          label={`${c.label} for CusDec ${r.cusdec_no}`}
          onCommit={(text) => {
            const t = text.trim();
            if (c.kind === "num") {
              const n = parseCellNumber(t, c.places ?? 2);
              if (n === undefined) return flash(`“${text}” is not a number.`, true);
              if (n !== v) void save(r, { [f]: n });
            } else if (c.kind === "date") {
              const d = t ? reportDate(t) : null;
              if (t && !d) return flash(`“${text}” is not a date (use 2026-04-30 or 20260430).`, true);
              if (!d && required) return flash("The CusDec date cannot be blank.", true);
              if (d !== v) void save(r, { [f]: d });
            } else {
              const s = f === "office" || f === "series" ? t.toUpperCase() : t;
              if (!s && required) return flash("The CusDec number cannot be blank.", true);
              const nv = s || (f === "office" || f === "series" ? "" : null);
              if (nv !== v) void save(r, { [f]: nv });
            }
          }}
        />
      );
    }
    if (c.kind === "num") return v == null ? "" : fmt(v as number, c.places);
    if (c.kind === "date") return v ? fmtDate(v as string) : "";
    return v ?? "";
  };

  const total = (c: Col) => shown.reduce((s, r) => s + ((r[c.field!] as number | null) ?? 0), 0);
  const ncols = cols.length + (editing && p.delete ? 1 : 0);

  return (
    <>
      {p.upload && (
        <div className="panel">
          <h2 className="text-[15px] font-semibold m-0">Upload a CusDec listing</h2>
          <div className="note">
            The Customs Import/Export Report (“Import CUSDECs” or “Export CUSDECs”), or a workbook downloaded from this tab:
            the heading row with Office, Series, CusDec, Date and either Exporter / FOB / Quantity (export) or Importer / CIF
            Value / Duty / VAT (import), found by their headings. A CusDec Availability column (Available, Missing / Not
            Available) sets availability; without it, availability is kept as held. Every CusDec in the file is added or has
            its fields replaced (by office, series, number and date); CusDecs not in the file are kept. Replacing CusDecs
            already held needs delete permission.
          </div>
          <div className="bar">
            <label className="field">
              Workbook
              <input
                ref={fileRef}
                className="control file:mr-2 file:border-0 file:bg-transparent file:text-ink file:font-medium"
                type="file"
                accept=".xlsx,.xls,.csv"
                onChange={onFile}
              />
            </label>
            <button className="btn" type="button" onClick={template}>
              Download {dir} template
            </button>
          </div>
          {parseError && <div className="msg msg-err">{parseError}</div>}
          {pending && (
            <>
              <div className="msg">
                {pending.text}{" "}
                {replacing > 0
                  ? `${replacing} are already held and will have their fields replaced; ${pendingKeys.size - replacing} are new.`
                  : "All of them are new."}
                {pendingKeys.size < pending.rows.length &&
                  ` ${pending.rows.length - pendingKeys.size} repeated rows are taken once (the last one).`}
              </div>
              {pending.direction !== dir && (
                <div className="msg">
                  This is an {pending.direction} listing: it will be saved under {pending.direction === "export" ? "Export" : "Import"},
                  and the tab will switch to it.
                </div>
              )}
              {blocked && (
                <div className="msg msg-err">Replacing CusDecs already held needs delete permission on this tab; ask a company admin.</div>
              )}
              <div className="bar">
                <button className="btn btn-primary" type="button" onClick={() => void saveUpload()} disabled={saving || blocked}>
                  {saving ? "Saving…" : `Save ${pendingKeys.size} ${pending.direction} CusDecs`}
                </button>
                <button className="btn" type="button" onClick={cancelUpload} disabled={saving}>
                  Cancel
                </button>
              </div>
            </>
          )}
        </div>
      )}

      <div className="bar">
        <div className="flex gap-1" role="group" aria-label="Import or export">
          {(["export", "import"] as const).map((d) => (
            <button key={d} type="button" className={"btn" + (dir === d ? " btn-primary" : "")} aria-pressed={dir === d} onClick={() => setDir(d)}>
              {d === "export" ? "Export" : "Import"} CusDecs{rows ? ` (${counts[d]})` : ""}
            </button>
          ))}
        </div>
        <label className="field">
          Show
          <select className="control" value={show} onChange={(e) => setShow(e.target.value as Show)}>
            <option value="">All CusDecs</option>
            <option value="available">Available</option>
            <option value="missing">{availLabel(dir, false)}</option>
          </select>
        </label>
        <label className="field">
          Financial year
          <select className="control" value={fy} onChange={(e) => setFy(e.target.value)}>
            <option value="">All years</option>
            {years.map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>
        </label>
        <ClearFilters state={cf} />
        <button className="btn" type="button" onClick={download} disabled={!shown.length}>
          Download Excel
        </button>
        {p.edit && <EditSwitch on={editOn} onChange={setEditOn} />}
        {p.edit && (
          <button className="btn" type="button" onClick={() => setDraft(blankDraft(dir))} disabled={!!busy}>
            Add {dir} CusDec
          </button>
        )}
      </div>

      {rows && (
        <div className="note">
          {label} CusDecs{fy ? ` ${fy}` : ""}: {scope.length} · <span className="pill pill-good">{avail} available</span>{" "}
          <span className="pill pill-bad">
            {scope.length - avail} {availLabel(dir, false).toLowerCase()}
          </span>
          {shown.length !== scope.length && ` · ${shown.length} shown`}
        </div>
      )}

      {error && <div className="msg msg-err">{error}</div>}

      <div className="scroll">
        <table className="tbl">
          <thead>
            <tr>
              {cols.map((c) => (
                <th key={c.key} className={c.num ? "num" : undefined}>
                  {c.label}
                </th>
              ))}
              {editing && p.delete && <th></th>}
            </tr>
            <FilterRow state={cf} />
          </thead>
          <tbody>
            {rows == null ? (
              <tr>
                <td colSpan={ncols} className="note">
                  Loading…
                </td>
              </tr>
            ) : !shown.length ? (
              <tr>
                <td colSpan={ncols} className="note">
                  {ofDir.length
                    ? "No CusDecs match."
                    : `No ${dir} CusDecs held for ${company?.name ?? "this company"} yet.` + (p.upload ? ` Upload the ${label} CUSDECs report above.` : "")}
                </td>
              </tr>
            ) : (
              <>
                {shown.map((r) => (
                  <tr key={r.id} className={busy === r.id ? "opacity-60" : undefined}>
                    {cols.map((c) => (
                      <td
                        key={c.key}
                        className={
                          c.num ? "num" : c.key === "remarks" ? "wrapc text-xs min-w-[160px]" : c.key === "cusdec_no" || c.key === "party" ? "font-mono" : "whitespace-nowrap"
                        }
                      >
                        {cell(r, c)}
                      </td>
                    ))}
                    {editing && p.delete && (
                      <td>
                        <button className="btn text-xs" type="button" disabled={busy === r.id} onClick={() => void remove(r)}>
                          Delete
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
                <tr className="total">
                  {cols.map((c, i) => (
                    <td key={c.key} className={c.num ? "num" : undefined}>
                      {i === 0 ? `${shown.length} CusDecs` : c.total ? fmt(total(c), c.places) : c.key === "available" ? `${shown.filter((r) => r.available).length} available` : ""}
                    </td>
                  ))}
                  {editing && p.delete && <td></td>}
                </tr>
              </>
            )}
          </tbody>
        </table>
      </div>
      <div className="note">
        Amounts are in LKR, as in the Customs report. Period and FY (April to March) come from the CusDec date. The totals
        row follows the filters, and Download Excel gives the rows shown in the report&apos;s layout, which can be edited in
        Excel and uploaded again.
        {p.edit &&
          " Click an availability pill to switch it between Available and " +
            availLabel(dir, false) +
            ". “Edit uploaded data” lets every field be changed in place" +
            (p.delete ? ", and CusDecs be deleted." : ".")}
      </div>

      {draft && (
        <Modal
          title={`Add ${dir} CusDec`}
          onClose={() => setDraft(null)}
          footer={
            <>
              <button className="btn" type="button" onClick={() => setDraft(null)}>
                Cancel
              </button>
              <button className="btn btn-primary" type="button" onClick={() => void add()} disabled={busy === "add"}>
                {busy === "add" ? "Adding…" : "Add"}
              </button>
            </>
          }
        >
          <div className="grid grid-cols-2 gap-3">
            {(
              [
                ["office", "Office (e.g. KTEX1)"],
                ["series", "Series"],
                ["cusdec_no", "CusDec number"],
                ["cusdec_date", "Date"],
                ["party", dir === "export" ? "Exporter" : "Importer"],
                ["value", dir === "export" ? "FOB (LKR)" : "CIF value (LKR)"],
              ] as const
            ).map(([k, l]) => (
              <label key={k} className="field">
                {l}
                <input
                  className="control"
                  type={k === "cusdec_date" ? "date" : "text"}
                  inputMode={k === "value" ? "decimal" : undefined}
                  value={draft[k]}
                  onChange={(e) => setDraft({ ...draft, [k]: e.target.value })}
                />
              </label>
            ))}
            <label className="field col-span-2">
              Remarks
              <input className="control" value={draft.remarks} onChange={(e) => setDraft({ ...draft, remarks: e.target.value })} />
            </label>
            <label className="flex items-center gap-2 col-span-2">
              <input type="checkbox" checked={draft.available} onChange={(e) => setDraft({ ...draft, available: e.target.checked })} />
              CusDec available
            </label>
          </div>
          <div className="note mt-2">Other fields can be filled in afterwards with “Edit uploaded data”.</div>
        </Modal>
      )}
    </>
  );
}
