/**
 * Data already uploaded, written back in the layout of its upload template (VAT › Data & uploads), so a download
 * can be corrected in Excel and uploaded again unchanged. Each writer takes the rows to write; picking the
 * periods is the caller's job.
 */
import * as XLSX from "xlsx";
import { customsTemplateWorkbook, templateWorkbook, type XlRow } from "./parse";
import { mLabel, monthKey } from "./format";
import { RETURN_FIELDS } from "./reports";
import { CAGES, type CustomsEntry, type Invoice, type ReconDirection, type ScheduleLine, type VatReturn } from "./types";

/** Ledger invoice list (Invoice listing upload), oldest posting first. */
export function ledgerDataWorkbook(rows: Invoice[]): XLSX.WorkBook {
  const sorted = [...rows].sort((a, b) => a.posting_date.localeCompare(b.posting_date) || a.invoice_no.localeCompare(b.invoice_no));
  return templateWorkbook(
    "ledger",
    sorted.map((r) => [r.invoice_no, r.posting_date, r.user_id, r.vendor_name, r.external_doc_no, r.description, r.amount_lcy, r.source_amount]),
  );
}

/** IRD input schedule, by return month then serial number. The Month column holds the return month ("Apr 2026"). */
export function scheduleDataWorkbook(rows: ScheduleLine[]): XLSX.WorkBook {
  const serial = (s: string | null) => (s && /^\d+$/.test(s) ? s.padStart(8, "0") : (s ?? ""));
  const sorted = [...rows].sort(
    (a, b) => a.return_month.localeCompare(b.return_month) || serial(a.serial_no).localeCompare(serial(b.serial_no)),
  );
  return templateWorkbook(
    "schedule",
    sorted.map((r) => [
      mLabel(monthKey(r.return_month)),
      r.serial_no,
      r.invoice_date,
      r.tax_invoice_no,
      r.supplier_tin,
      r.supplier_name,
      r.description,
      r.purchase_value,
      r.vat_amount,
    ]),
  );
}

/** Customs entries (Registers › Import / Export Register upload), by CusDec date, number and item. */
export function customsDataWorkbook(direction: ReconDirection, rows: CustomsEntry[], monthOf: (e: CustomsEntry) => string | null): XLSX.WorkBook {
  const sorted = [...rows].sort(
    (a, b) =>
      (monthOf(a) ?? "9999").localeCompare(monthOf(b) ?? "9999") ||
      a.cusdec_no.localeCompare(b.cusdec_no, undefined, { numeric: true }) ||
      a.invoice_no.localeCompare(b.invoice_no) ||
      a.item_no - b.item_no,
  );
  const data: XlRow[] = sorted.map((r) => [
    r.file_name,
    r.cusdec_no,
    r.cusdec_date,
    r.invoice_no,
    r.item_no,
    r.hs_code,
    r.description,
    r.uom,
    r.quantity,
    r.currency_type,
    r.ex_rate,
    r.invoice_value,
    r.customs_value,
    ...(direction === "import"
      ? [r.cid_amount, r.cid_code, r.pal_amount, r.pal_code, r.sscl_amount, r.sscl_code, r.vat_base, r.vat_amount, r.vat_code, r.vat_type]
      : []),
    r.party,
    ...(direction === "import" ? [r.to_complete ? "Yes" : "", r.remarks] : []),
  ]);
  return customsTemplateWorkbook(direction, data);
}

const SHEET = "VAT Return_Upload";

/**
 * The "VAT Return_Upload" workbook read by `parseReturnWorkbook`: column A the line, column B the cage code, then
 * one column per taxable period (oldest first) with the period's first day in the "Taxable period" row and the
 * acknowledgement date in the "Date of submission" row. With no returns it is the blank template.
 */
export function returnsDataWorkbook(returns: VatReturn[]): XLSX.WorkBook {
  const label = new Map<string, string>(RETURN_FIELDS.filter(([id]) => id !== "sec").map(([id, l]) => [id, l]));
  const ps = [...returns].sort((a, b) => a.return_month.localeCompare(b.return_month));
  const A: XlRow[] = [
    ["Taxable period", "", ...ps.map((r) => r.return_month.slice(0, 10))],
    ["Date of submission", "", ...ps.map((r) => r.submitted_on ?? "")],
    ...CAGES.map(([field, code]): XlRow => [
      label.get(field) ?? field,
      code,
      ...ps.map((r) => (r as unknown as Record<string, number | null | undefined>)[field] ?? 0),
    ]),
  ];
  const ws = XLSX.utils.aoa_to_sheet(A.map((r) => r.map((c) => (c == null ? "" : c))));
  ws["!cols"] = [{ wch: 44 }, { wch: 8 }, ...ps.map(() => ({ wch: 14 }))];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, SHEET);
  return wb;
}
