/** Writes used by the TIEP invoice screens (RLS: TIEP Exports / Local Sales edit). */
import type { Db } from "../supabase/schema";
import { BUCKET } from "../documents";
import type { DocRef, InvoiceExt, Mud } from "./invoices";
import type { Cusdoc, CusdocLine } from "./model";

/** Update an invoice's TIEP fields, creating the row on first use. */
export async function saveInvoiceExt(sb: Db, companyId: string, userId: string, invoiceId: string, patch: Partial<InvoiceExt>) {
  const { error } = await sb.from("tiep_invoice_ext").upsert(
    { sales_invoice_id: invoiceId, company_id: companyId, ...patch, updated_at: new Date().toISOString(), updated_by: userId },
    { onConflict: "sales_invoice_id" },
  );
  if (error) throw new Error(error.message);
}

/** The MUD row of an invoice, created (as a draft) when it does not exist yet. */
export async function ensureInvoiceMud(sb: Db, companyId: string, userId: string, invoiceId: string, type: "Export" | "Local", existing?: Mud) {
  if (existing) return existing.id;
  const { data, error } = await sb
    .from("tiep_muds")
    .upsert({ company_id: companyId, kind: "invoice", type, sales_invoice_id: invoiceId, created_by: userId }, { onConflict: "sales_invoice_id" })
    .select("id")
    .single();
  if (error) throw new Error(error.message);
  return (data as { id: string }).id;
}

export async function updateMud(sb: Db, userId: string, mudId: string, patch: Partial<Mud>) {
  const { error } = await sb
    .from("tiep_muds")
    .update({ ...patch, updated_at: new Date().toISOString(), updated_by: userId })
    .eq("id", mudId);
  if (error) throw new Error(error.message);
}

const ACCEPT = /^(application\/pdf|image\/(png|jpeg|webp|gif))$/;

/** Upload a document (PDF or image) under <company>/tiep/<folder>/<owner>/. */
export async function uploadTiepDoc(sb: Db, companyId: string, folder: "invoices" | "muds" | "documents" | "cusdocs", owner: string, kind: string, file: File): Promise<DocRef> {
  const type = file.type && ACCEPT.test(file.type) ? file.type : /\.pdf$/i.test(file.name) ? "application/pdf" : /\.png$/i.test(file.name) ? "image/png" : /\.jpe?g$/i.test(file.name) ? "image/jpeg" : "";
  if (!type) throw new Error("Attach a PDF or an image (PNG / JPG).");
  const safe = file.name.replace(/[^\w.\- ]+/g, "_");
  const path = `${companyId}/tiep/${folder}/${owner}/${kind}-${Date.now()}-${safe}`;
  const { error } = await sb.storage.from(BUCKET).upload(path, file, { contentType: type, upsert: false });
  if (error) throw new Error(error.message);
  return { path, name: file.name, size: file.size, at: new Date().toISOString() };
}

/** Open a stored document in a new tab (signed link, 5 minutes). */
export async function openTiepDoc(sb: Db, path: string) {
  const w = window.open("", "_blank");
  const { data, error } = await sb.storage.from(BUCKET).createSignedUrl(path, 300);
  if (error || !data) {
    w?.close();
    throw new Error(error?.message ?? "Could not open the document.");
  }
  if (w) w.location.href = data.signedUrl;
  else window.location.href = data.signedUrl;
}

/** Save the invoice lines of a cusdoc (e.g. a sub group chosen for one line). RLS: Import Register edit. */
export async function saveCusdocLines(sb: Db, userId: string, docId: string, lines: CusdocLine[]) {
  const { error } = await sb
    .from("tiep_cusdocs")
    .update({ lines, updated_at: new Date().toISOString(), updated_by: userId })
    .eq("id", docId);
  if (error) throw new Error(error.message);
}

/**
 * Save the lines read off a CusDec's commercial invoice: update its cusdoc (keeping the sub groups chosen on lines
 * of the same product, and the files already attached) or create it. RLS: Import Register edit.
 */
export async function saveCusdocRead(
  sb: Db,
  companyId: string,
  userId: string,
  existing: Cusdoc | null,
  head: { cusdec: string; year: number | null; regKeys: string[]; supplier: string; hs?: string; invNo?: string },
  read: { lines: CusdocLine[]; totalKg: number; status: "match" | "check" | "missing"; check: string },
  file: { path: string; name: string },
) {
  const now = new Date().toISOString();
  const src = "commercial invoice (Import Register)";
  if (existing) {
    // Keep what was set by hand on a line of the same product: its sub group, and a value the new read did not give.
    const own = new Map(existing.lines.filter((l) => l.sg).map((l) => [l.product, l.sg]));
    const val = new Map(existing.lines.filter((l) => l.value).map((l) => [l.product, l.value]));
    const lines = read.lines.map((l) => ({
      ...l,
      ...(own.has(l.product) ? { sg: own.get(l.product) } : {}),
      ...(!l.value && val.has(l.product) ? { value: val.get(l.product) } : {}),
    }));
    const files = (existing.files ?? []).some((f) => f.path === file.path) ? existing.files : [...(existing.files ?? []), { ...file, at: now, src }];
    const { error } = await sb
      .from("tiep_cusdocs")
      .update({
        lines,
        supplier: head.supplier || existing.supplier,
        inv_no: existing.inv_no || head.invNo || null,
        reg_keys: [...new Set([...(existing.reg_keys ?? []), ...head.regKeys])],
        total_kg: read.totalKg || null,
        total_unit: read.totalKg ? "kg" : null,
        status: read.status,
        check: read.check,
        files,
        updated_at: now,
        updated_by: userId,
      })
      .eq("id", existing.id);
    if (error) throw new Error(error.message);
    return;
  }
  const { error } = await sb.from("tiep_cusdocs").insert({
    company_id: companyId,
    cusdec: head.cusdec,
    year: head.year,
    reg_keys: head.regKeys,
    supplier: head.supplier || null,
    inv_no: head.invNo || null,
    hs: head.hs || null,
    lines: read.lines,
    total_kg: read.totalKg || null,
    total_unit: read.totalKg ? "kg" : null,
    status: read.status,
    check: read.check,
    files: [{ ...file, at: now, src }],
    src: "read from commercial invoice",
    added_from: "Import Register",
    created_by: userId,
  });
  if (error) throw new Error(error.message);
}

/**
 * Attach invoice files under a CusDec: append them to its cusdoc (adding the import lines to it), or create the
 * cusdoc for the CusDec and year.
 */
export async function attachCusdocFiles(
  sb: Db,
  companyId: string,
  userId: string,
  existing: Cusdoc | null,
  head: { cusdec: string; year: number | null; regKeys: string[]; supplier?: string; hs?: string },
  files: DocRef[],
) {
  const add = files.map((f) => ({ path: f.path, name: f.name, size: f.size, at: f.at, src: "upload" }));
  const now = new Date().toISOString();
  if (existing) {
    const { error } = await sb
      .from("tiep_cusdocs")
      .update({
        files: [...(existing.files ?? []), ...add],
        reg_keys: [...new Set([...(existing.reg_keys ?? []), ...head.regKeys])],
        updated_at: now,
        updated_by: userId,
      })
      .eq("id", existing.id);
    if (error) throw new Error(error.message);
    return;
  }
  const { error } = await sb.from("tiep_cusdocs").insert({
    company_id: companyId,
    cusdec: head.cusdec,
    year: head.year,
    reg_keys: head.regKeys,
    supplier: head.supplier || null,
    hs: head.hs || null,
    lines: [],
    files: add,
    status: "missing",
    src: "upload",
    added_from: "Import Register",
    created_by: userId,
  });
  if (error) throw new Error(error.message);
}
