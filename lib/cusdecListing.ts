/**
 * CusDecs tab (migration 0039): the Sri Lanka Customs "Import/Export Report" listings of the company's import and
 * export CusDecs, as in the "Import CUSDECs" / "Export CUSDECs" workbooks, with whether each CusDec is available.
 * Reading those reports, and writing them back in the same layout (which uploads back unchanged).
 */
import * as XLSX from "xlsx";
import type { Db } from "./supabase/schema";
import { fetchAll } from "./data";
import { MN } from "./format";

export type Direction = "import" | "export";

export interface CusdecRow {
  id: string;
  company_id: string;
  direction: Direction;
  office: string;
  series: string;
  cusdec_no: string;
  cusdec_date: string; // YYYY-MM-DD
  party: string | null;
  value: number | null; // FOB (export) / CIF value (import)
  quantity: number | null;
  duty: number | null;
  vat: number | null;
  vat_exempted: number | null;
  vat_paid: number | null;
  vat_deferred: number | null;
  verified_date: string | null;
  released_date: string | null;
  available: boolean;
  remarks: string | null;
  updated_at?: string;
  updated_by?: string | null;
}

/** The fields a report row gives (available null = not given, keep what is held). */
export type ListingRow = Omit<CusdecRow, "id" | "company_id" | "direction" | "available" | "updated_at" | "updated_by"> & {
  available: boolean | null;
  ord: number;
};

/** "Available", else "Missing" on the export report and "Not Available" on the import report. */
export const availLabel = (d: Direction, on: boolean) => (on ? "Available" : d === "export" ? "Missing" : "Not Available");

/** Financial year April–March, as in the export report: "FY 2018-19". */
export function fyOf(iso: string | null | undefined): string {
  if (!iso) return "";
  const y = +iso.slice(0, 4);
  const start = +iso.slice(5, 7) >= 4 ? y : y - 1;
  return `FY ${start}-${String((start + 1) % 100).padStart(2, "0")}`;
}
/** "Jun 2018". */
export const periodOf = (iso: string | null | undefined) => (iso ? `${MN[+iso.slice(5, 7) - 1]} ${iso.slice(0, 4)}` : "");

export async function loadListing(sb: Db, companyId: string): Promise<CusdecRow[]> {
  const rows = await fetchAll<CusdecRow>((a, b) =>
    sb.from("cusdec_listing").select("*").eq("company_id", companyId).order("cusdec_date", { ascending: false }).order("cusdec_no").range(a, b),
  );
  const n = (v: unknown) => (v == null ? null : Number(v));
  return rows.map((r) => ({
    ...r,
    value: n(r.value),
    quantity: n(r.quantity),
    duty: n(r.duty),
    vat: n(r.vat),
    vat_exempted: n(r.vat_exempted),
    vat_paid: n(r.vat_paid),
    vat_deferred: n(r.vat_deferred),
  }));
}

// ---- Reading the report -----------------------------------------------------------------------------------------

const MON: Record<string, number> = Object.fromEntries(MN.map((m, i) => [m.toLowerCase().slice(0, 3), i + 1]));
const iso = (y: number, m: number, d: number) => {
  if (!(y > 1900 && m >= 1 && m <= 12 && d >= 1 && d <= 31)) return null;
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
};

/** A report date: 20180609 (number or text), an Excel date, 09-Jun-2018, 09/06/2018 or 2018-06-09. */
export function reportDate(v: unknown): string | null {
  if (v == null || v === "") return null;
  if (v instanceof Date) return isNaN(+v) ? null : iso(v.getFullYear(), v.getMonth() + 1, v.getDate());
  const s = String(v).trim();
  let m = /^(\d{4})(\d{2})(\d{2})$/.exec(s);
  if (m) return iso(+m[1], +m[2], +m[3]);
  if (/^\d{5}(\.\d+)?$/.test(s)) {
    const d = XLSX.SSF.parse_date_code(+s);
    return d ? iso(d.y, d.m, d.d) : null;
  }
  m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
  if (m) return iso(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})[-\s/.]([A-Za-z]{3})[A-Za-z]*[-\s/.](\d{2,4})$/.exec(s);
  if (m) return iso(m[3].length === 2 ? 2000 + +m[3] : +m[3], MON[m[2].toLowerCase()] ?? 0, +m[1]);
  m = /^(\d{1,2})[/.](\d{1,2})[/.](\d{4})$/.exec(s);
  if (m) return iso(+m[3], +m[2], +m[1]);
  return null;
}

/** An amount: 136217, "$136,217.00", "$.00", "(1,234)". */
export function reportNumber(v: unknown): number | null {
  if (v == null || v === "") return null;
  if (typeof v === "number") return isFinite(v) ? v : null;
  let s = String(v).trim();
  const neg = /^\(.*\)$/.test(s) || /^-/.test(s);
  s = s.replace(/[()$,\s-]/g, "");
  if (!s) return null;
  if (s.startsWith(".")) s = "0" + s;
  const n = Number(s);
  return isFinite(n) ? (neg ? -n : n) : null;
}

/** Available → true; Missing / Not Available / No → false; blank or anything else → null (kept). */
export function reportAvailable(v: unknown): boolean | null {
  const s = String(v ?? "").trim().toLowerCase();
  if (!s) return null;
  if (/^(available|yes|y|held)$/.test(s)) return true;
  if (/^(missing|not available|n\/a|no|n|not held)$/.test(s)) return false;
  return null;
}

const norm = (v: unknown) => String(v ?? "").toUpperCase().replace(/\s+/g, " ").trim();

/** Columns by heading; the first heading that matches wins. */
const HEADS: [keyof ListingRow | "direction_hint_export" | "direction_hint_import", RegExp][] = [
  ["office", /^OFFICE$/],
  ["series", /^SERIES$/],
  ["cusdec_no", /^CUS ?DEC( NO\.?)?$/],
  ["cusdec_date", /^(CUS ?DEC )?DATE$/],
  ["direction_hint_export", /^EXPORTER$/],
  ["direction_hint_import", /^IMPORTER$/],
  ["value", /^(FOB|CIF)( VALUE)?$/],
  ["quantity", /^QUANTITY$/],
  ["duty", /^DUTY$/],
  ["vat", /^VAT$/],
  ["vat_exempted", /^VAT EXC?EMPTED$/],
  ["vat_paid", /^VAT PAID$/],
  ["vat_deferred", /^VAT DEFERRED$/],
  ["verified_date", /^VERIFIED DATE$/],
  ["released_date", /^RELEASED DATE$/],
  ["available", /^CUS ?DEC AVAILABILITY$|^AVAILABILITY$|^AVAILABLE$/],
  ["remarks", /^REMARKS?$/],
];

export interface ParsedListing {
  direction: Direction;
  rows: ListingRow[];
  skipped: number;
  text: string;
}

/**
 * Reads an Import/Export Report: the heading row (OFFICE … CUSDEC … DATE) within the first 15 rows, columns found
 * by heading, one row per CusDec (rows whose CusDec cell is not a number, such as titles and totals, are passed
 * over). Exporter / FOB makes it an export listing, Importer / CIF an import one.
 */
export function parseListing(buf: ArrayBuffer | Uint8Array, fileName = ""): ParsedListing {
  const wb = XLSX.read(buf, { type: "array", cellDates: true });
  for (const name of wb.SheetNames) {
    const aoa = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[name], { header: 1, defval: "", raw: true });
    for (let h = 0; h < Math.min(15, aoa.length); h++) {
      const heads = aoa[h].map(norm);
      const col: Partial<Record<(typeof HEADS)[number][0], number>> = {};
      heads.forEach((t, i) => {
        for (const [k, re] of HEADS) if (col[k] == null && re.test(t)) col[k] = i;
      });
      if (col.cusdec_no == null || col.cusdec_date == null) continue;
      const isExport =
        col.direction_hint_export != null || heads.some((t) => /^FOB/.test(t)) || (col.quantity != null && col.duty == null);
      const isImport = col.direction_hint_import != null || heads.some((t) => /^CIF/.test(t)) || col.duty != null;
      if (isExport === isImport)
        throw new Error("Could not tell whether this is an import or an export listing: it needs an Importer / CIF or Exporter / FOB column.");
      const partyCol = isExport ? col.direction_hint_export : col.direction_hint_import;
      const at = (r: unknown[], k: keyof typeof col) => (col[k] == null ? "" : r[col[k]!]);
      const rows: ListingRow[] = [];
      let skipped = 0;
      for (let i = h + 1; i < aoa.length; i++) {
        const r = aoa[i];
        const no = String(at(r, "cusdec_no")).trim();
        if (!/^\d+[A-Z]?$/i.test(no)) continue; // titles, blanks, totals
        const date = reportDate(at(r, "cusdec_date"));
        if (!date) {
          skipped++;
          continue;
        }
        rows.push({
          office: String(at(r, "office")).trim(),
          series: String(at(r, "series")).trim(),
          cusdec_no: no,
          cusdec_date: date,
          party: partyCol == null ? null : String(r[partyCol] ?? "").trim() || null,
          value: reportNumber(at(r, "value")),
          quantity: isExport ? reportNumber(at(r, "quantity")) : null,
          duty: isExport ? null : reportNumber(at(r, "duty")),
          vat: isExport ? null : reportNumber(at(r, "vat")),
          vat_exempted: isExport ? null : reportNumber(at(r, "vat_exempted")),
          vat_paid: isExport ? null : reportNumber(at(r, "vat_paid")),
          vat_deferred: isExport ? null : reportNumber(at(r, "vat_deferred")),
          verified_date: reportDate(at(r, "verified_date")),
          released_date: reportDate(at(r, "released_date")),
          available: col.available == null ? null : reportAvailable(at(r, "available")),
          remarks: String(at(r, "remarks") ?? "").trim() || null,
          ord: i,
        });
      }
      const direction: Direction = isExport ? "export" : "import";
      if (!rows.length) throw new Error(`No CusDec rows were found under the headings of ${fileName || "the file"}.`);
      const av = rows.filter((r) => r.available === true).length;
      const no = rows.filter((r) => r.available === false).length;
      return {
        direction,
        rows,
        skipped,
        text:
          `${rows.length} ${direction} CusDecs read from ${fileName || "the file"} (sheet ${name})` +
          (col.available != null ? `: ${av} ${availLabel(direction, true).toLowerCase()}, ${no} ${availLabel(direction, false).toLowerCase()}.` : ". No availability column: availability is kept as held (new CusDecs start not available).") +
          (skipped ? ` ${skipped} row${skipped === 1 ? "" : "s"} without a readable date ${skipped === 1 ? "was" : "were"} left out.` : ""),
      };
    }
  }
  throw new Error("No heading row with CUSDEC and DATE was found in the first 15 rows. Use the Customs Import/Export Report layout.");
}

// ---- Writing it back ----------------------------------------------------------------------------------------------

const ymd = (d: string | null) => (d ? d.replace(/-/g, "") : "");

/** Headings of the workbook written for a direction (the report's own, plus Period, FY, availability and remarks). */
export function listingHead(d: Direction): string[] {
  return d === "export"
    ? ["OFFICE", "SERIES", "CUSDEC", "DATE", "EXPORTER", "FOB", "QUANTITY", "VERIFIED DATE", "RELEASED DATE", "Period", "FY", "CusDec Availability", "Remarks"]
    : ["OFFICE", "SERIES", "CUS DEC", "DATE", "IMPORTER", "CIF VALUE", "DUTY", "VAT", "VAT EXCEMPTED", "VAT PAID", "VAT DEFERRED", "RELEASED DATE", "Period", "FY", "CUSDEC AVAILABILITY", "Remarks"];
}

/** The listing in the report's layout (the template when `rows` is empty); it uploads back unchanged. */
export function listingWorkbook(d: Direction, rows: CusdecRow[], company = ""): XLSX.WorkBook {
  const data = rows.map((r) =>
    d === "export"
      ? [r.office, r.series, r.cusdec_no, ymd(r.cusdec_date), r.party, r.value, r.quantity, ymd(r.verified_date), ymd(r.released_date),
          periodOf(r.cusdec_date), fyOf(r.cusdec_date), availLabel(d, r.available), r.remarks]
      : [r.office, r.series, r.cusdec_no, ymd(r.cusdec_date), r.party, r.value, r.duty, r.vat, r.vat_exempted, r.vat_paid, r.vat_deferred,
          ymd(r.released_date), periodOf(r.cusdec_date), fyOf(r.cusdec_date), availLabel(d, r.available), r.remarks],
  );
  const head = listingHead(d);
  const ws = XLSX.utils.aoa_to_sheet([
    ["SRI LANKA CUSTOMS"],
    [`${company ? company + " — " : ""}${d === "export" ? "Export" : "Import"} CusDecs (Import/Export Report)`],
    [],
    head,
    ...data.map((r) => r.map((c) => (c == null ? "" : c))),
  ]);
  ws["!cols"] = head.map((h) => ({ wch: h === "Remarks" ? 36 : Math.max(10, h.length + 2) }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, d === "export" ? "Report_EX" : "Report_IM");
  return wb;
}
