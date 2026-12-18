/**
 * Documents and item ticks of a taxable period (migration 0038), and the return figures shown in the period
 * pop-up and the VAT return viewer. Period documents live in the vat-claims bucket under
 * <company>/<YYYY-MM>/period/<imp|exp|gen|other>/<timestamp>_<name>; access follows the IRD status tab.
 */
import * as XLSX from "xlsx";
import type { Db } from "./supabase/schema";
import { BUCKET, storedName } from "./documents";
import { mLabel, periodCode } from "./format";
import { RETURN_FIELDS, retCalc } from "./reports";
import type { ReturnDocument, ReturnField, VatReturn } from "./types";

export type PeriodDocKind = "imp" | "exp" | "gen" | null;
export type ItemKey = "deferred" | "sch1" | "sch2" | "sch3" | "sch4" | "sch6" | "sch7" | "svat" | "rmi" | "ret" | "cus";

export interface PeriodDocument {
  id: string;
  company_id: string;
  period: string; // YYYY-MM
  kind: PeriodDocKind;
  item: ItemKey | null;
  file_name: string;
  storage_path: string;
  mime_type: string | null;
  size_bytes: number | null;
  uploaded_at: string;
  uploaded_by: string | null;
}

/** Labels of the Submissions items, as on the Schedule submissions tab. */
export const ITEM_LABEL: Record<ItemKey, string> = {
  deferred: "Deferred input VAT",
  sch1: "Sch 1 Output",
  sch2: "Sch 2 Input VAT",
  sch3: "Sch 3 Import VAT",
  sch4: "Sch 4 Credit/Debit Notes",
  sch6: "Sch 6 Article Export",
  sch7: "Sch 7 Service Export",
  svat: "SVAT 06",
  rmi: "RMI",
  ret: "Return availability",
  cus: "CusDecs availability",
};

export const MAX_BYTES = 32 * 1024 * 1024;
const EXT = ["pdf", "png", "jpg", "jpeg", "webp", "xlsx", "xls", "xlsm", "docx", "doc", "csv", "txt"];
export const PERIOD_DOC_ACCEPT = EXT.map((e) => "." + e).join(",");
export const extOf = (name: string) => (/\.([a-z0-9]+)$/i.exec(name)?.[1] ?? "").toLowerCase();
/** PDFs and images open in a new tab; other files download. */
export const opensInTab = (name: string) => ["pdf", "png", "jpg", "jpeg", "webp"].includes(extOf(name));

/** The content type stored with a file, from its extension (browsers differ, e.g. .csv as text/csv or
 *  application/vnd.ms-excel, or none at all); every one is allowed by the bucket (migration 0040). */
const MIME: Record<string, string> = {
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  xlsm: "application/vnd.ms-excel.sheet.macroEnabled.12",
  xls: "application/vnd.ms-excel",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  doc: "application/msword",
  csv: "text/csv",
  txt: "text/plain",
};
export const mimeOf = (file: File) => MIME[extOf(file.name)] ?? "application/octet-stream";

/** Why a file cannot be attached, or null when it can. */
export function fileProblem(file: File): string | null {
  if (!EXT.includes(extOf(file.name))) return "Attach a PDF, image, Excel, Word, CSV or text file.";
  if (file.size > MAX_BYTES) return "The file is over 32 MB.";
  return null;
}

/** Every period document of the company (all periods), oldest first. */
export async function loadPeriodDocuments(sb: Db, companyId: string): Promise<PeriodDocument[]> {
  const { data, error } = await sb
    .from("period_documents")
    .select("*")
    .eq("company_id", companyId)
    .order("uploaded_at")
    .range(0, 9999);
  if (error) throw new Error(error.message);
  return (data ?? []) as PeriodDocument[];
}

export async function uploadPeriodDocument(
  sb: Db,
  companyId: string,
  period: string,
  kind: PeriodDocKind,
  item: ItemKey | null,
  file: File,
): Promise<PeriodDocument> {
  const problem = fileProblem(file);
  if (problem) throw new Error(problem);
  const path = `${companyId}/${period}/period/${kind ?? "other"}/${storedName(file)}`;
  const up = await sb.storage.from(BUCKET).upload(path, file, { contentType: mimeOf(file) });
  if (up.error) throw new Error(up.error.message);
  const { data, error } = await sb
    .from("period_documents")
    .insert({
      company_id: companyId,
      period,
      kind,
      item,
      file_name: file.name,
      storage_path: path,
      mime_type: mimeOf(file),
      size_bytes: file.size,
    })
    .select("*")
    .single();
  if (error) throw new Error(error.message);
  return data as PeriodDocument;
}

/** Removes the record; its file is archived and deleted from storage by housekeeping after 30 days (undo window). */
export async function removePeriodDocument(sb: Db, doc: PeriodDocument): Promise<void> {
  const { error } = await sb.from("period_documents").delete().eq("id", doc.id);
  if (error) throw new Error(error.message);
}

/** Signed link: `download` saves under the original name; otherwise the file opens in the browser. */
export async function fileUrl(sb: Db, path: string, name: string, download: boolean, seconds = 300): Promise<string> {
  const { data, error } = await sb.storage.from(BUCKET).createSignedUrl(path, seconds, download ? { download: name } : undefined);
  if (error || !data?.signedUrl) throw new Error(error?.message ?? "No link returned.");
  return data.signedUrl;
}

/** Opens (PDF / image) or downloads (anything else, or when `download`) a stored file. */
export async function openFile(sb: Db, path: string, name: string, download = false) {
  const save = download || !opensInTab(name);
  const url = await fileUrl(sb, path, name, save);
  if (save) {
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
  } else window.open(url, "_blank", "noopener");
}

export const openReturnDoc = (sb: Db, d: ReturnDocument, download = false) => openFile(sb, d.path, d.filename, download);

/** Saves the item ticks of a period (upserting its IRD status row, which sets Last updated). */
export async function saveTicks(sb: Db, companyId: string, userId: string, period: string, done: Record<string, boolean>) {
  const { error } = await sb.from("ird_status").upsert(
    { company_id: companyId, return_month: period + "-01", done, updated_by: userId, updated_at: new Date().toISOString() },
    { onConflict: "company_id,return_month" },
  );
  if (error) throw new Error(error.message);
}

// ---- Return figures ---------------------------------------------------------------------------------------------

/** One return's figures and its submission date, or null when none is held for the month. */
export async function loadReturn(sb: Db, companyId: string, month: string): Promise<VatReturn | null> {
  const { data, error } = await sb.from("vat_returns").select("*").eq("company_id", companyId).eq("return_month", month + "-01").maybeSingle();
  if (error) throw new Error(error.message);
  return (data as VatReturn | null) ?? null;
}

export interface FigureRow {
  /** "sec" for a section heading. */
  kind: "sec" | "line" | "calc";
  line: string;
  cage: string;
  amount: number | null;
}

const cageOf = (label: string) => /\(([^()]+)\)\s*$/.exec(label)?.[1] ?? "";
const lineOf = (label: string) => label.replace(/\s*\([^()]+\)\s*$/, "");

/**
 * The return's figures in form order under its section headings (the ledger section left out), with the worked
 * lines 7, 9, 9 + 10, 13 and 14 added.
 */
export function returnFigures(r: VatReturn): FigureRow[] {
  const c = retCalc(r, [], []);
  const out: FigureRow[] = [];
  let inLedger = false;
  for (const [id, label] of RETURN_FIELDS) {
    if (id === "sec") {
      inLedger = /ledger/i.test(label);
      if (!inLedger) out.push({ kind: "sec", line: label, cage: "", amount: null });
      continue;
    }
    if (inLedger) continue;
    out.push({ kind: "line", line: lineOf(label), cage: cageOf(label), amount: +(r[id as ReturnField] ?? 0) || 0 });
    if (id === "local_tax") out.push({ kind: "calc", line: "Total input tax", cage: "7", amount: c.t7 });
    if (id === "disallowed_suspended") out.push({ kind: "calc", line: "Allowable input tax excluding b/f", cage: "9", amount: c.t9 });
    if (id === "brought_forward") out.push({ kind: "calc", line: "Input tax available", cage: "9 + 10", amount: c.avail });
    if (id === "not_group_a") {
      out.push({ kind: "calc", line: "Allowable input tax", cage: "13", amount: c.t13 });
      out.push({ kind: "calc", line: "Unabsorbed excess input tax c/f", cage: "14", amount: c.t14 });
    }
  }
  return out;
}

export const figuresFileName = (month: string) => `VAT return ${periodCode(month)} ${mLabel(month)} figures.xlsx`;

/** "VAT return 2322 May 2023 figures.xlsx": one sheet "VAT return 2322" with Line, Cage, Amount (LKR). */
export function figuresWorkbook(month: string, r: VatReturn): XLSX.WorkBook {
  const aoa: (string | number)[][] = [["Line", "Cage", "Amount (LKR)"]];
  for (const f of returnFigures(r)) aoa.push(f.kind === "sec" ? [f.line, "", ""] : [f.line, f.cage, f.amount ?? 0]);
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws["!cols"] = [{ wch: 62 }, { wch: 10 }, { wch: 18 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, `VAT return ${periodCode(month)}`);
  return wb;
}
