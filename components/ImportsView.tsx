"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { useApp } from "./AppShell";
import CustomsUpload from "./CustomsUpload";
import CellInput, { EditSwitch, parseCellNumber } from "./CellInput";
import {
  CustomsDocHeadings,
  CustomsSearch,
  DOC_FILTER_COLUMNS,
  cusdecFileName,
  docFilterValues,
  searchMatches,
  useCustomsDocs,
} from "./CustomsDocs";
import { ClearFilters, FilterRow, useColumnFilters, type ColumnSpec } from "./ColumnFilters";
import { fmt, mLabel, sum } from "@/lib/format";
import { CUSTOMS_DOC_KINDS } from "@/lib/customsDocs";
import { customsEntryMonth } from "@/lib/matchDocuments";
import { updateCustomsEntry } from "@/lib/data";
import { entryDate, lineKey } from "@/lib/tiep/model";
import { useFeedInvoiceRead } from "./tiep/useFeedInvoiceRead";
import type { CustomsEditable, CustomsEntry } from "@/lib/types";

const UNDATED = "undated";

/** Filter boxes under the column headings, in column order. */
const COLUMNS: ColumnSpec[] = [
  { key: "to_complete", label: "To complete (yes / no)" },
  { key: "file_name", label: "File name" },
  { key: "cusdec_no", label: "Cusdec no" },
  { key: "cusdec_date", label: "Date" },
  { key: "cusdec_month", label: "Month" },
  { key: "invoice_no", label: "Invoice no" },
  { key: "item_no", label: "Item", num: true, className: "num border-l border-line" },
  { key: "hs_code", label: "HS code" },
  { key: "description", label: "Description" },
  { key: "party", label: "Supplier" },
  { key: "uom", label: "UOM" },
  { key: "quantity", label: "Quantity", num: true, className: "num" },
  { key: "currency_type", label: "Currency", className: "border-l border-line" },
  { key: "ex_rate", label: "Ex. rate", num: true, className: "num" },
  { key: "invoice_value", label: "Invoice value", num: true, className: "num" },
  { key: "customs_value", label: "Customs value", num: true, className: "num" },
  { key: "cid_amount", label: "CID", num: true, className: "num border-l border-line" },
  { key: "cid_code", label: "CID code" },
  { key: "pal_amount", label: "PAL", num: true, className: "num" },
  { key: "pal_code", label: "PAL code" },
  { key: "sscl_amount", label: "SSCL", num: true, className: "num" },
  { key: "sscl_code", label: "SSCL code" },
  { key: "vat_base", label: "Value for VAT", num: true, className: "num" },
  { key: "vat_amount", label: "VAT", num: true, className: "num" },
  { key: "vat_type", label: "VAT type" },
  { key: "vat_code", label: "VAT code" },
  { key: "remarks", label: "Remarks", className: "border-l border-line" },
  ...DOC_FILTER_COLUMNS,
];
/** Columns of the register table, for the empty / loading rows. */
const COLS = 27 + CUSTOMS_DOC_KINDS.length;

/** What a declaration tagged "to complete" still lacks: the CusDec file, then the blank fields. */
function missingInfo(e: CustomsEntry): { upload: boolean; fields: string[] } {
  const fields = [
    !e.invoice_no.trim() && "invoice no",
    !e.party?.trim() && "supplier",
    !e.currency_type?.trim() && "currency",
    e.ex_rate == null && "ex. rate",
    e.invoice_value == null && "invoice value",
    e.cid_amount == null && e.pal_amount == null && e.sscl_amount == null && "CID / PAL / SSCL",
    (e.vat_base == null || e.vat_amount == null) && "value for VAT / VAT",
    !e.vat_type?.trim() && "VAT type",
  ].filter((x): x is string => !!x);
  return { upload: !e.doc_path && !e.all_doc_path, fields };
}

/** Quantity with up to three decimals, without trailing zeros. */
const qty = (n: number | null | undefined) =>
  n == null ? "" : Number(n).toLocaleString("en-LK", { maximumFractionDigits: 3 });

/**
 * Import Register: every import customs entry (one line per CusDec item) held for the company,
 * grouped by CusDec month within the selected tax year, with the stored CusDec file. Entries come
 * from the CusDec PDF / spreadsheet upload above the table.
 */
/**
 * The Import Register: import customs entries (CusDec item lines). Registers › Import Register is where they
 * are uploaded; VAT › Import Register shows the same lines for the VAT work and links to Registers to upload.
 */
export default function ImportsView({ mode = "vat" }: { mode?: "vat" | "registers" }) {
  const { supabase, company, months, data, loading, perm, reload, flash, enabledModules } = useApp();
  const p = perm(mode === "registers" ? "reg_imports" : "imports");
  const canUploadInRegisters = enabledModules.includes("registers") && perm("reg_imports").upload;
  // CusDec, commercial invoice, other documents and all documents of each declaration, shared by its item lines.
  const entries = data.importEntries;
  // Registers, with TIEP on: a commercial invoice (or all-documents bundle) is read for fish feed lines as it is
  // kept, and the lines are shown for review with their sub group from the fish feed item map.
  const feedRead = useFeedInvoiceRead(reload);
  const readFeed = mode === "registers" && enabledModules.includes("tiep");
  const docs = useCustomsDocs(
    "import",
    reload,
    readFeed
      ? async (entry, kind, file, path) => {
          if (kind !== "invoice" && kind !== "all") return;
          const cd = (c: string) => c.replace(/\s+/g, "").toLowerCase();
          // The year as the TIEP register reads it (YYYY-MM-DD, DD/MM/YYYY or only the month).
          const yr = (e: CustomsEntry) => (entryDate(e).date ?? "").slice(0, 4);
          const y = yr(entry);
          const same = entries.filter((e) => cd(e.cusdec_no) === cd(entry.cusdec_no) && yr(e) === y);
          const feed = same.some((e) => /feed/i.test(e.description ?? "") || /^2309/.test((e.hs_code ?? "").replace(/\D/g, "")));
          const kg = same.filter((e) => /kg|kilo/i.test(e.uom ?? ""));
          await feedRead.read(
            {
              cusdec: entry.cusdec_no,
              year: y ? +y : null,
              regKeys: same.map((e) => lineKey(e.cusdec_no, e.invoice_no, e.item_no)),
              hs: entry.hs_code ?? "",
              regQty: sum(kg, (e) => e.quantity ?? 0),
              uom: kg.length ? (kg[0].uom ?? "KGM") : "",
            },
            new Uint8Array(await file.arrayBuffer()),
            { path, name: file.name },
            { supplier: entry.party ?? "", loud: feed && kind === "invoice" },
          );
        }
      : undefined,
  );

  // With edit permission users may correct the uploaded data in place; the switch keeps the register read-only otherwise.
  const [editOn, setEditOn] = useState(false);
  const editing = p.edit && editOn;
  const [savingId, setSavingId] = useState<string | null>(null);

  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const cf = useColumnFilters(COLUMNS);
  // Search over file name, CusDec and invoice number; while it is in use the whole tax year is shown.
  const [q, setQ] = useState("");
  const searching = q.trim() !== "";

  /** Entries by month key, in CusDec and item order; entries whose date cannot be read go under UNDATED. */
  const byMonth = useMemo(() => {
    const m = new Map<string, CustomsEntry[]>();
    const sorted = [...entries].sort(
      (a, b) => a.cusdec_no.localeCompare(b.cusdec_no) || a.invoice_no.localeCompare(b.invoice_no) || a.item_no - b.item_no,
    );
    const shown = cf
      .apply(sorted, (e) => ({ ...e, to_complete: !!e.to_complete, file_name: cusdecFileName(e), ...docFilterValues(e) }))
      .filter((e) => searchMatches(q, cusdecFileName(e), e.cusdec_no, e.invoice_no));
    for (const e of shown) {
      const k = customsEntryMonth(e) ?? UNDATED;
      m.set(k, [...(m.get(k) ?? []), e]);
    }
    return m;
  }, [entries, cf.apply, q]);
  const countFor = (m: string) => byMonth.get(m)?.length ?? 0;

  // Default the view range to the latest month with entries, else the first month of the year.
  useEffect(() => {
    const withData = months.filter((k) => countFor(k));
    const latest = withData[withData.length - 1] ?? months[0];
    if (!from || !months.includes(from)) setFrom(latest);
    if (!to || !months.includes(to)) setTo(latest);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [months, entries, company?.id]);

  const f = from || months[0];
  const tt = to || months[0];
  const lo = f <= tt ? f : tt;
  const hi = f <= tt ? tt : f;
  const groups = useMemo(
    () =>
      months
        .filter((k) => searching || (k >= lo && k <= hi))
        .map((k) => ({ month: k, label: mLabel(k), rows: byMonth.get(k) ?? [] }))
        .filter((g) => g.rows.length),
    [months, lo, hi, byMonth, searching],
  );
  const undated = byMonth.get(UNDATED) ?? [];
  const all = useMemo(() => groups.flatMap((g) => g.rows), [groups]);
  const cusdecs = (rows: CustomsEntry[]) => new Set(rows.map((r) => r.cusdec_no + "|" + r.invoice_no)).size;

  async function save(e: CustomsEntry, patch: Partial<CustomsEditable>) {
    setSavingId(e.id);
    try {
      await updateCustomsEntry(supabase, e, patch);
      await reload();
      flash(null);
    } catch (err) {
      flash("Could not save: " + (err instanceof Error ? err.message : String(err)), true);
    }
    setSavingId(null);
  }
  /** Commit handler for one field: blank clears it, except on the CusDec, invoice and item numbers. */
  const commit = (e: CustomsEntry, field: keyof CustomsEditable, kind: "text" | "int" | "num", places: number) => (v: string) => {
    let next: string | number | null;
    if (kind === "text") next = v.trim() || null;
    else {
      const n = parseCellNumber(v, kind === "int" ? 0 : places);
      if (n === undefined || (kind === "int" && n != null && n < 1)) {
        flash(`“${v}” is not ${kind === "int" ? "an item number" : "a number"}.`, true);
        return;
      }
      next = n;
    }
    if (next === (e[field] ?? null)) return;
    if (next == null && (field === "cusdec_no" || field === "invoice_no" || field === "item_no")) {
      flash("The CusDec, invoice and item numbers cannot be blank.", true);
      return;
    }
    void save(e, { [field]: next });
  };

  const sameDoc = (a: CustomsEntry, b: CustomsEntry | undefined) =>
    !!b && a.cusdec_no === b.cusdec_no && a.invoice_no === b.invoice_no;
  const Row = ({ e, prev }: { e: CustomsEntry; prev?: CustomsEntry }) => {
    const busy = docs.busyId === e.id || savingId === e.id;
    // Header fields print on the first item line of a declaration only; later items repeat them muted.
    const first = !sameDoc(e, prev);
    const hdr = first ? "" : "text-muted";
    /** A field's cell: an input while an admin edits (declaration fields are saved to every line of the CusDec), else the shown value. */
    const cell = (
      field: keyof CustomsEditable,
      shown: ReactNode,
      kind: "text" | "int" | "num" = "text",
      places = 2,
      width = "w-[100px]",
    ) => {
      if (!editing) return shown;
      const raw = e[field];
      const value = raw == null ? "" : String(raw);
      return (
        <CellInput
          key={e.id + ":" + field + ":" + value}
          value={value}
          kind={kind === "text" ? "text" : "num"}
          className={width}
          disabled={busy}
          label={`${field.replace(/_/g, " ")} for CusDec ${e.cusdec_no} item ${e.item_no}`}
          onCommit={commit(e, field, kind, places)}
        />
      );
    };
    const todo = e.to_complete ? missingInfo(e) : null;
    return (
      <tr className={busy ? "opacity-60" : undefined}>
        <td className="wrapc">
          {first && (
            <>
              {todo ? (
                <>
                  <span className="pill pill-warn">To complete</span>
                  <div className="text-xs text-muted mt-0.5 min-w-[150px]">
                    {todo.upload && <div>Upload the CusDec</div>}
                    {todo.fields.length > 0 && <div>Complete: {todo.fields.join(", ")}</div>}
                    {!todo.upload && !todo.fields.length && <div>Check the figures, then mark complete</div>}
                  </div>
                </>
              ) : (
                <span className="text-muted">—</span>
              )}
              {editing && (
                <button
                  className="btn mt-1 block text-xs"
                  type="button"
                  disabled={busy}
                  onClick={() => void save(e, { to_complete: !e.to_complete })}
                >
                  {e.to_complete ? "Mark complete" : "Tag to complete"}
                </button>
              )}
            </>
          )}
        </td>
        <td className={"wrapc " + hdr}>
          {cell("file_name", cusdecFileName(e) || <span className="text-muted">—</span>, "text", 0, "w-[110px]")}
        </td>
        <td className={hdr}>{cell("cusdec_no", e.cusdec_no)}</td>
        <td className={hdr}>{cell("cusdec_date", e.cusdec_date ?? "")}</td>
        <td className={hdr}>{cell("cusdec_month", e.cusdec_month ?? "", "text", 0, "w-[90px]")}</td>
        <td className={hdr}>{cell("invoice_no", e.invoice_no)}</td>
        <td className="num border-l border-line">{cell("item_no", e.item_no, "int", 0, "w-[60px]")}</td>
        <td>{cell("hs_code", e.hs_code ?? "")}</td>
        <td className="wrapc">{cell("description", e.description ?? "", "text", 0, "w-[200px]")}</td>
        <td className={"wrapc " + hdr}>{cell("party", e.party ?? "", "text", 0, "w-[160px]")}</td>
        <td>{cell("uom", e.uom ?? "", "text", 0, "w-[60px]")}</td>
        <td className="num">{cell("quantity", qty(e.quantity), "num", 3)}</td>
        <td className={"border-l border-line " + hdr}>{cell("currency_type", e.currency_type ?? "", "text", 0, "w-[60px]")}</td>
        <td className={"num " + hdr}>{cell("ex_rate", e.ex_rate == null ? "" : String(e.ex_rate), "num", 6)}</td>
        <td className={"num " + hdr}>{cell("invoice_value", fmt(e.invoice_value), "num", 2, "w-[120px]")}</td>
        <td className="num">{cell("customs_value", fmt(e.customs_value), "num", 2, "w-[120px]")}</td>
        <td className="num border-l border-line">{cell("cid_amount", fmt(e.cid_amount), "num")}</td>
        <td className="text-center">{cell("cid_code", e.cid_code ?? "", "text", 0, "w-[60px]")}</td>
        <td className="num">{cell("pal_amount", fmt(e.pal_amount), "num")}</td>
        <td className="text-center">{cell("pal_code", e.pal_code ?? "", "text", 0, "w-[60px]")}</td>
        <td className="num">{cell("sscl_amount", fmt(e.sscl_amount), "num")}</td>
        <td className="text-center">{cell("sscl_code", e.sscl_code ?? "", "text", 0, "w-[60px]")}</td>
        <td className="num">{cell("vat_base", fmt(e.vat_base), "num", 2, "w-[120px]")}</td>
        <td className="num">{cell("vat_amount", fmt(e.vat_amount), "num", 2, "w-[110px]")}</td>
        <td className="text-center">{cell("vat_type", e.vat_type ?? "", "text", 0, "w-[60px]")}</td>
        <td className="text-center">{cell("vat_code", e.vat_code ?? "", "text", 0, "w-[60px]")}</td>
        <td className="wrapc border-l border-line text-xs min-w-[200px]">{cell("remarks", e.remarks ?? "", "text", 0, "w-[220px]")}</td>
        {docs.cells(e)}
      </tr>
    );
  };
  const Totals = ({ rows, label }: { rows: CustomsEntry[]; label: string }) => (
    <tr className="total">
      <td colSpan={15}>
        {label} · {cusdecs(rows)} CusDec{cusdecs(rows) === 1 ? "" : "s"}, {rows.length} item line{rows.length === 1 ? "" : "s"}
      </td>
      <td className="num">{fmt(sum(rows, (r) => r.customs_value ?? 0))}</td>
      <td className="num border-l border-line">{fmt(sum(rows, (r) => r.cid_amount ?? 0))}</td>
      <td></td>
      <td className="num">{fmt(sum(rows, (r) => r.pal_amount ?? 0))}</td>
      <td></td>
      <td className="num">{fmt(sum(rows, (r) => r.sscl_amount ?? 0))}</td>
      <td></td>
      <td className="num">{fmt(sum(rows, (r) => r.vat_base ?? 0))}</td>
      <td className="num">{fmt(sum(rows, (r) => r.vat_amount ?? 0))}</td>
      <td colSpan={3 + CUSTOMS_DOC_KINDS.length}></td>
    </tr>
  );

  return (
    <>
      {feedRead.reading && (
        <div className="msg sticky top-0 z-10" role="status">
          {feedRead.reading}
        </div>
      )}
      {mode === "registers" ? (
        p.upload && <CustomsUpload direction="import" entries={entries} />
      ) : (
        canUploadInRegisters && (
          <div className="note">
            CusDecs are uploaded in{" "}
            <Link href="/registers/imports" className="underline">
              Registers › Import Register
            </Link>
            ; they show here as soon as they are saved.
          </div>
        )
      )}

      <div className="bar">
        <label className="field">
          View from
          <select className="control" value={f} onChange={(e) => setFrom(e.target.value)}>
            {months.map((m) => (
              <option key={m} value={m}>
                {mLabel(m)}
                {countFor(m) ? ` · ${countFor(m)} lines` : ""}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          To
          <select className="control" value={tt} onChange={(e) => setTo(e.target.value)}>
            {months.map((m) => (
              <option key={m} value={m}>
                {mLabel(m)}
                {countFor(m) ? ` · ${countFor(m)} lines` : ""}
              </option>
            ))}
          </select>
        </label>
        <CustomsSearch value={q} onChange={setQ} />
        <ClearFilters state={cf} />
        {p.edit && <EditSwitch on={editOn} onChange={setEditOn} />}
        <span className="note pb-1.5">
          {cusdecs(all)} CusDec{cusdecs(all) === 1 ? "" : "s"}, {all.length} item line{all.length === 1 ? "" : "s"} · value for VAT{" "}
          <span className="font-mono tabular-nums">{fmt(sum(all, (r) => r.vat_base ?? 0))}</span>
          {" · "}VAT as per customs{" "}
          <span className="font-mono tabular-nums">{fmt(sum(all, (r) => r.vat_amount ?? 0))}</span>
          {" · "}
          {cusdecs(all.filter((r) => r.doc_path))} with the CusDec held ·{" "}
          {cusdecs(all.filter((r) => r.invoice_doc_path))} with the commercial invoice ·{" "}
          {cusdecs(all.filter((r) => r.other_doc_path))} with other
          documents · {cusdecs(all.filter((r) => r.all_doc_path))} with all documents
          {all.some((r) => r.to_complete) && (
            <>
              {" · "}
              <span className="text-warn">{cusdecs(all.filter((r) => r.to_complete))} to complete</span>
            </>
          )}
          {undated.length > 0 && (
            <>
              {" · "}
              <span className="text-warn">
                {undated.length} line{undated.length === 1 ? "" : "s"} without a readable date (listed last)
              </span>
            </>
          )}
        </span>
      </div>

      {docs.input}
      {feedRead.dialog}

      <div className="scroll">
        <table className="tbl">
          <thead>
            <tr>
              <th colSpan={6} className="text-center" style={{ position: "static" }}>
                Declaration
              </th>
              <th colSpan={6} className="text-center border-l border-line" style={{ position: "static" }}>
                Item
              </th>
              <th colSpan={4} className="text-center border-l border-line" style={{ position: "static" }}>
                Values
              </th>
              <th colSpan={10} className="text-center border-l border-line" style={{ position: "static" }}>
                Taxes as per customs (amount and MP code)
              </th>
              <th className="text-center border-l border-line" style={{ position: "static" }}>
                Notes
              </th>
              <th colSpan={CUSTOMS_DOC_KINDS.length} className="text-center border-l border-line" style={{ position: "static" }}>
                Documents
              </th>
            </tr>
            <tr>
              <th>To complete</th>
              <th>File name</th>
              <th>Cusdec no</th>
              <th>Date</th>
              <th>Month</th>
              <th>Invoice no</th>
              <th className="num border-l border-line">Item</th>
              <th>HS code</th>
              <th>Description</th>
              <th>Supplier</th>
              <th>UOM</th>
              <th className="num">Quantity</th>
              <th className="border-l border-line">Currency</th>
              <th className="num">Ex. rate customs LKR</th>
              <th className="num">Invoice value as per USD / EUR</th>
              <th className="num">Customs value</th>
              <th className="num border-l border-line">CID</th>
              <th>Code</th>
              <th className="num">PAL</th>
              <th>Code</th>
              <th className="num">SSCL</th>
              <th>Code</th>
              <th className="num">Value for VAT</th>
              <th className="num">VAT</th>
              <th>Type</th>
              <th>Code</th>
              <th className="border-l border-line">Remarks</th>
              <CustomsDocHeadings perm={p} />
            </tr>
            <FilterRow state={cf} />
          </thead>
          <tbody>
            {loading && !entries.length ? (
              <tr>
                <td colSpan={COLS} className="note">
                  Loading records…
                </td>
              </tr>
            ) : !groups.length && !undated.length ? (
              <tr>
                <td colSpan={COLS} className="note">
                  {searching ? (
                    `No lines in the tax year match “${q.trim()}”.`
                  ) : cf.active ? (
                    "No lines match the column filters."
                  ) : (
                    <>
                      No import customs entries for {lo === hi ? mLabel(lo) : `${mLabel(lo)} to ${mLabel(hi)}`}.
                      {p.upload ? " Upload the CusDec PDFs or a spreadsheet of entries above." : ""}
                    </>
                  )}
                </td>
              </tr>
            ) : (
              <>
                {groups.map((g) => (
                  <GroupRows key={g.month} rows={g.rows} label={g.label} Row={Row} Totals={Totals} />
                ))}
                {undated.length > 0 && <GroupRows rows={undated} label="No readable date" Row={Row} Totals={Totals} />}
                {groups.length > 1 && <Totals rows={all} label="Total" />}
              </>
            )}
          </tbody>
        </table>
      </div>
      <div className="note">
        One line per item (HS code line) of each import CusDec, as read from the uploaded CusDec PDFs or spreadsheet,
        under the month of the CusDec date; a declaration with several items has its reference, date, rate and invoice
        repeated on each line. Customs value is the item’s statistical value (box 46). The tax columns are the CID, PAL,
        SSCL and VAT lines of the item’s tax table with their MP codes; Value for VAT is the VAT line’s tax base and feeds
        the imports check on the VAT reconciliation tab. Uploading the same CusDec and invoice number again replaces its
        lines. Each CusDec keeps four files, whether its lines came from the PDFs or a spreadsheet: the CusDec itself,
        the commercial invoice, the other documents (packing list, bill of lading) and all documents as one bundle; upload or open them
        in the Documents columns. A declaration tagged “To complete” was entered from a logbook rather than read from
        its CusDec: the tag lists what is still missing. Uploading its CusDec (PDF or spreadsheet) replaces the tagged
        lines, even when the logbook had no invoice number, and keeps documents already attached; or complete the
        fields by hand and use “Mark complete”. Filter the To complete column with “yes” to list them.
        {p.edit &&
          " With edit permission the uploaded data can be corrected with “Edit uploaded data”: every column of every item line, with a declaration column (CusDec, date, month, invoice, supplier, currency, rate, invoice value) saved to all lines of its CusDec. Uploading that CusDec again replaces the corrections."}
        {readFeed &&
          " A supplier commercial invoice uploaded for a fish feed CusDec (Commercial Invoice or All documents) is read for its fish feed items, quantities and values and shown for review with the sub group from TIEP › Settings › Fish feed item mapping; items not on the map are flagged, and the sub group chosen for them is added to the map for later invoices. A CusDec with both Marine and Hatchery and Nursery feed is split into two lines in the TIEP Import Register and By Customs Entry, with the duty shared by quantity."}
      </div>
    </>
  );
}

function GroupRows({
  rows,
  label,
  Row,
  Totals,
}: {
  rows: CustomsEntry[];
  label: string;
  Row: (p: { e: CustomsEntry; prev?: CustomsEntry }) => React.JSX.Element;
  Totals: (p: { rows: CustomsEntry[]; label: string }) => React.JSX.Element;
}) {
  return (
    <>
      {rows.map((e, i) => (
        <Row key={e.id} e={e} prev={rows[i - 1]} />
      ))}
      <Totals rows={rows} label={label} />
    </>
  );
}
