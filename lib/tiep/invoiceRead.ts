/**
 * Reading a supplier's commercial invoice (PDF) for the fish feed lines under a CusDec: text layer first, OCR
 * when the PDF is a scan. Shared by Registers › Import Register (on upload), the TIEP Import Register (Attach
 * invoice) and Settings › Fish feed item mapping (read all).
 */
import { readFeedInvoice, type FeedInvoiceRead, type KnownItem } from "./feedInvoice";

export type ReadProgress = (text: string) => void;

/** Read one PDF. Null when the bytes are not a PDF. */
export async function readInvoicePdf(
  bytes: Uint8Array,
  known: KnownItem[],
  fallbackSupplier = "",
  progress?: ReadProgress,
): Promise<FeedInvoiceRead | null> {
  if (!(bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46)) return null; // %PDF
  const [{ extractTextLayer }, { ocrPdfToTextItems }] = await Promise.all([import("../pdfText"), import("../ocr")]);
  let items = (await extractTextLayer(bytes)).items;
  if (items.length < 20) {
    progress?.("scanned, OCR…");
    items = await ocrPdfToTextItems(bytes, (p) => progress?.(`OCR page ${p.page} of ${p.pages}…`));
  }
  return readFeedInvoice(items, known, fallbackSupplier);
}

const fx = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: n % 1 ? 2 : 0 });

/**
 * Status and check text of a read: `match` when every line is a mapped item and the kg agree with the register
 * (else with the invoice's net weight) within 0.5%; `missing` when nothing was read; else `check`.
 */
export function readStatus(
  r: Pick<FeedInvoiceRead, "lines" | "totalKg" | "invoiceKg" | "known">,
  o: { fileName: string; regQty: number; uom: string; tried?: string[] },
): { status: "match" | "check" | "missing"; check: string } {
  const kgReg = /kg|kilo/i.test(o.uom) ? o.regQty : 0;
  const agrees = (a: number, b: number) => !!a && !!b && Math.abs(a - b) <= Math.max(1, b * 0.005);
  if (!r.lines.length)
    return { status: "missing", check: `No fish feed lines could be read from ${(o.tried ?? [o.fileName]).join(", ")}.` };
  const status = r.known === r.lines.length && (kgReg ? agrees(r.totalKg, kgReg) : agrees(r.totalKg, r.invoiceKg)) ? "match" : "check";
  const valued = r.lines.filter((l) => l.value).length;
  const check =
    `Read from ${o.fileName}: ${r.lines.length} line${r.lines.length === 1 ? "" : "s"}, ${fx(r.totalKg)} kg` +
    (r.invoiceKg ? `; invoice net weight ${fx(r.invoiceKg)} kg` : "") +
    (kgReg ? `; register ${fx(kgReg)} ${o.uom}` : "") +
    (r.known < r.lines.length ? `; ${r.lines.length - r.known} not on the item map` : "") +
    (r.lines.length > 1 && valued < r.lines.length ? `; value read on ${valued} of ${r.lines.length} lines` : "") +
    (status === "match" ? " (agrees)." : ": check against the invoice.");
  return { status, check };
}
