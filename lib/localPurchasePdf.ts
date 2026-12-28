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

/** Fields of a line that the CusDec gives: on a line already held, these are filled in from the PDF. */
export const PDF_FIELDS = ["entry_date", "invoice_no", "supplier", "hs_code", "description", "uom", "quantity", "value_lkr", "duty_suspended"] as const;
type PdfField = (typeof PDF_FIELDS)[number];

export interface LpChange {
  field: PdfField;
  from: string | number | null;
  to: string | number | null;
}
export interface LpMerged {
  /** The row to save: the held line with the PDF's fields filled in, or a new line. */
  row: LpRow;
  /** The held line it updates (none: a new line). */
  heldId: string | null;
  /** Set when the held line's invoice no. is blank and the PDF gives one: the line is re-keyed first. */
  rekey: { id: string; invoice: string } | null;
  changes: LpChange[];
}

const same = (a: unknown, b: unknown) =>
  typeof a === "number" || typeof b === "number" ? Math.abs(Number(a ?? 0) - Number(b ?? 0)) < 0.005 && (a == null) === (b == null) : (a ?? "") === (b ?? "");

/**
 * Matches the lines read from CusDec PDFs to the lines already held, so uploading the entry fills in the
 * columns of the line the listing gave (invoice no., supplier, value, duty …) rather than adding it again.
 *
 * A read line matches the held line with the same entry, invoice and item no.; else the held line of the same
 * entry and item with no invoice no. (the listing's), which takes the PDF's invoice no.; else, when the PDF gives
 * no invoice no., the only held line of that entry and item. The PDF's value of each field it gives wins; the
 * listing's group, sub group, expiry, balance, liability and remarks are kept.
 */
export function mergePdfRows(read: LpRow[], held: (LpRow & { id: string })[]): LpMerged[] {
  const used = new Set<string>();
  const out: LpMerged[] = [];
  for (const r of read) {
    const sameItem = held.filter((h) => h.entry_no === r.entry_no && h.item_no === r.item_no && !used.has(h.id));
    const h =
      sameItem.find((x) => x.invoice_no === r.invoice_no) ??
      (r.invoice_no ? sameItem.find((x) => !x.invoice_no) : sameItem.length === 1 ? sameItem[0] : undefined);
    if (!h) {
      out.push({ row: r, heldId: null, rekey: null, changes: [] });
      continue;
    }
    used.add(h.id);
    const row: LpRow = { ...h, file_name: r.file_name, src: r.src };
    delete (row as Partial<LpRow & { id: string }>).id;
    for (const k of ["company_id", "created_at", "created_by", "updated_at", "updated_by"]) delete (row as Record<string, unknown>)[k];
    const changes: LpChange[] = [];
    for (const f of PDF_FIELDS) {
      const v = r[f];
      if (v == null || v === "") continue;
      if (!same(h[f], v)) changes.push({ field: f, from: h[f] ?? null, to: v });
      (row as Record<string, unknown>)[f] = v;
    }
    const rekey = r.invoice_no && h.invoice_no !== r.invoice_no ? { id: h.id, invoice: r.invoice_no } : null;
    out.push({ row, heldId: h.id, rekey, changes });
  }
  return out;
}
