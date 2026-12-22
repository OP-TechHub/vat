/**
 * Local purchases from H-series CusDec PDFs (Sri Lanka Customs goods declaration, "Boi Office Local Transfers"):
 * each item of the declaration becomes a Local Purchase Register line. The CusDec is read as on the Import
 * Register (text layer, else OCR), so any printout of the same form works.
 *
 * - Entry no and date: the customs reference number ("H 19493", 10/12/2026).
 * - Supplier: box 9, Person Responsible for Financial Settlement (the TIEP holder selling the goods).
 * - Item, HS code, description, UOM and quantity: boxes 32, 33, 31 and 41.
 * - Value (LKR): the statistical value (box 46), else invoice value × rate.
 * - Duty suspended: the CID, PAL and SSCL of the item's tax table. Nothing is paid on a local transfer, so the
 *   printed amounts are 0 and each is the tax base × rate (as the reader works it out).
 * - Expiry, group and sub group are left blank: the TIEP Import Register works out the due date and guesses the
 *   group from the HS code; both can be set by hand.
 */
import { readCusdecs, type ReadProgress } from "./cusdecRead";
import { normEntry, type LpRow } from "./localPurchases";

export interface LpPdfRead {
  rows: LpRow[];
  warnings: string[];
  /** True when OCR read the file (figures need checking). */
  scanned: boolean;
}

/** "10/12/2026" → "2026-12-10". */
const isoOf = (d: string) => {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(d.trim());
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
};
const r2 = (n: number) => Math.round(n * 100) / 100;

export async function readLocalPurchasePdf(
  data: ArrayBuffer | Uint8Array,
  fileName: string,
  onProgress?: (p: ReadProgress) => void,
): Promise<LpPdfRead> {
  const read = await readCusdecs(data, "import", onProgress);
  const rows: LpRow[] = [];
  const warnings: string[] = [];
  for (const res of read.results) {
    const head = res.row;
    const entry = normEntry(head.cusdec_no);
    const label = entry || fileName;
    if (!entry) {
      warnings.push(`${fileName}: the customs reference number (H …) was not found; this declaration is left out.`);
      continue;
    }
    if (!/^H \d+$/.test(entry)) warnings.push(`${label}: not an H-series local transfer; check it belongs on this register.`);
    for (const w of res.warnings) {
      // On a local transfer the duty is suspended: a 0 amount worked out from base × rate is expected.
      if (/computed from tax base × rate/.test(w)) continue;
      warnings.push(`${label}: ${w}`);
    }
    const supplier = res.responsible || head.party || null;
    if (!res.responsible) warnings.push(`${label}: supplier (box 9) not found${supplier ? `; “${supplier}” taken from box 2` : ""}.`);
    for (const it of res.items) {
      const parts = [it.cid_amount, it.pal_amount, it.sscl_amount].filter((v): v is number => v != null);
      rows.push({
        entry_no: entry,
        entry_date: isoOf(it.cusdec_date || head.cusdec_date),
        invoice_no: (it.invoice_no || head.invoice_no || "").trim(),
        item_no: it.item_no,
        supplier,
        hs_code: it.hs_code,
        description: it.description || null,
        grp: null,
        sub_group: null,
        uom: it.uom,
        quantity: it.quantity,
        value_lkr: it.customs_value,
        duty_suspended: parts.length ? r2(parts.reduce((t, v) => t + v, 0)) : null,
        ex_date: null,
        list_bal_qty: null,
        list_liability: null,
        remarks: null,
        file_name: fileName,
        src: read.scanned ? "pdf (ocr)" : "pdf",
      });
    }
  }
  if (read.scanned && rows.length) warnings.push(`${fileName}: read by OCR from a scan; check the figures before saving.`);
  if (!read.results.length) warnings.push(`${fileName}: no CusDec was found in this PDF.`);
  return { rows, warnings, scanned: read.scanned };
}
