/**
 * Registers › Local Purchase Register (migration 0033): duty-suspended goods bought locally from another TIEP
 * holder, the H-series entries ("H 4069"). Uploaded from the local purchase listing (Excel or CSV, one row per
 * item) or entered by hand. Columns are found by their headings; see LP_COLUMNS for the names each accepts.
 *
 * The TIEP Import Register reads every row as an import line with Line ID "Local" (lpEntries / lpExts below).
 * Pure functions: no DOM, no storage, so they run in the browser and in unit tests.
 */
import * as XLSX from "xlsx";
import { numOrNull, UploadError, xlDate } from "./parse";
import { GROUPS, FEED_TYPES, fk, lineKey, type Group, type ImportExt } from "./tiep/model";
import type { CustomsEntry } from "./types";

/** A local purchase as held (local_purchases). */
export interface LocalPurchase {
  id: string;
  company_id: string;
  entry_no: string;
  entry_date: string | null;
  invoice_no: string;
  item_no: number;
  supplier: string | null;
  hs_code: string | null;
  description: string | null;
  grp: string | null;
  sub_group: string | null;
  uom: string | null;
  quantity: number | null;
  value_lkr: number | null;
  duty_suspended: number | null;
  ex_date: string | null;
  list_bal_qty: number | null;
  list_liability: number | null;
  remarks: string | null;
  file_name: string | null;
  src: string | null;
  created_at?: string;
  updated_at?: string | null;
}

/** The fields a row of the listing gives. */
export type LpRow = Omit<LocalPurchase, "id" | "company_id" | "created_at" | "updated_at">;

type Field = keyof LpRow;

/** Columns of the listing: field, heading in the template, other headings accepted (lower case, spaces collapsed). */
export const LP_COLUMNS: { field: Field; head: string; alias: RegExp; required?: boolean }[] = [
  { field: "entry_no", head: "Entry No", alias: /^(h[- ]?(series)?\s*(no|number)?|entry\s*(no|number)|cus?dec\s*(no)?|local\s*entry(\s*no)?|tiep\s*entry(\s*no)?|h\s*no)\.?$/, required: true },
  { field: "entry_date", head: "Entry Date", alias: /^(entry\s*date|date|h\s*date|purchase\s*date|transfer\s*date|cusdec\s*date)$/ },
  { field: "invoice_no", head: "Invoice No", alias: /^(invoice\s*(no|number)?|inv\.?\s*no|supplier\s*invoice(\s*no)?)\.?$/ },
  { field: "item_no", head: "Item No", alias: /^(item\s*(no|number)?|line\s*(no)?|seq(uence)?)\.?$/ },
  { field: "supplier", head: "Supplier", alias: /^(supplier|vendor|seller|tiep\s*holder|transferor|purchased\s*from|from)$/ },
  { field: "hs_code", head: "HS Code", alias: /^(hs\s*(code)?|hs\s*no|commodity\s*code|tariff\s*code)$/ },
  { field: "description", head: "Description", alias: /^(description|item\s*description|goods|product|material|item\s*name)$/ },
  { field: "grp", head: "Material Group", alias: /^(material\s*group|group|category)$/ },
  { field: "sub_group", head: "Sub Group", alias: /^(sub\s*group|sub\s*category|feed\s*type|type)$/ },
  { field: "uom", head: "UOM", alias: /^(uom|unit|unit\s*of\s*measure|units?)$/ },
  { field: "quantity", head: "Quantity", alias: /^(quantity|qty|purchase\s*qty|qty\s*\(kg\)|quantity\s*\(kg\))$/, required: true },
  { field: "value_lkr", head: "Value (LKR)", alias: /^(value|value\s*\(lkr\)|amount|amount\s*\(lkr\)|cif\s*value|invoice\s*value)$/ },
  { field: "duty_suspended", head: "Duty Suspended", alias: /^(duty\s*suspended|duty|suspended\s*duty|duty\s*\(lkr\)|total\s*duty|duty\s*amount)$/ },
  { field: "ex_date", head: "Expiry Date", alias: /^(expiry(\s*date)?|exp?\.?\s*date|due\s*date|valid\s*(till|until))$/ },
  { field: "list_bal_qty", head: "Balance Qty", alias: /^(balance\s*(qty|quantity)|bal\.?\s*qty|remaining\s*qty|balance)$/ },
  { field: "list_liability", head: "Liability", alias: /^((ite?m\s*)?liability|balance\s*liability|duty\s*liability|outstanding\s*duty)$/ },
  { field: "remarks", head: "Remarks", alias: /^(remarks?|notes?|comments?)$/ },
];

export interface ParsedLp {
  sheet: string;
  rows: LpRow[];
  skipped: number;
  warnings: string[];
}

const MON: Record<string, string> = { jan: "01", feb: "02", mar: "03", apr: "04", may: "05", jun: "06", jul: "07", aug: "08", sep: "09", oct: "10", nov: "11", dec: "12" };

/** A date cell to "YYYY-MM-DD" (Excel serial, dd.mm.yyyy, yyyy-mm-dd, "12 Mar 2025", "12-Mar-25"); null when blank or unreadable. */
export function lpDate(v: unknown): string | null {
  if (v == null || String(v).trim() === "") return null;
  const d = xlDate(v);
  if (/^\d{4}-\d{2}-\d{2}$/.test(d)) return d;
  const m = /^(\d{1,2})[\s\-./]+([a-z]{3})[a-z]*[\s\-./,]+(\d{2,4})$/i.exec(String(v).trim());
  if (m && MON[m[2].toLowerCase()]) {
    const y = m[3].length === 2 ? "20" + m[3] : m[3];
    return `${y}-${MON[m[2].toLowerCase()]}-${m[1].padStart(2, "0")}`;
  }
  return null;
}

/** "H4069", "h-4069", "H 4069" → "H 4069"; other entry numbers trimmed. */
export const normEntry = (s: unknown) => {
  const t = String(s ?? "").trim().replace(/\s+/g, " ");
  const m = /^h\s*[-.]?\s*(\d+)$/i.exec(t);
  return m ? `H ${m[1]}` : t;
};

const groupOf = (v: unknown): string | null => {
  const t = String(v ?? "").trim();
  if (!t) return null;
  return (GROUPS as readonly string[]).find((g) => g.toLowerCase() === t.toLowerCase()) ?? t;
};
const subOf = (v: unknown): string | null => {
  const t = fk(String(v ?? "").trim());
  if (!t) return null;
  return (FEED_TYPES as readonly string[]).find((g) => g.toLowerCase() === String(t).toLowerCase()) ?? String(t);
};

/** Read the local purchase listing: the first sheet with an entry no. and a quantity column. */
export function parseLocalPurchases(buf: ArrayBuffer | Uint8Array, fileName = ""): ParsedLp {
  const wb = XLSX.read(buf, { type: "array", cellDates: false });
  for (const sheet of wb.SheetNames) {
    const grid = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[sheet], { header: 1, defval: "", raw: true });
    // The heading row: the first of the top 15 rows naming the required columns.
    for (let h = 0; h < Math.min(grid.length, 15); h++) {
      const heads = (grid[h] ?? []).map((c) => String(c ?? "").trim().toLowerCase().replace(/\s+/g, " "));
      const col: Partial<Record<Field, number>> = {};
      heads.forEach((t, i) => {
        if (!t) return;
        const c = LP_COLUMNS.find((c) => col[c.field] == null && c.alias.test(t));
        if (c) col[c.field] = i;
      });
      if (col.entry_no == null || col.quantity == null) continue;

      const rows: LpRow[] = [];
      const warnings: string[] = [];
      let skipped = 0;
      const seen = new Map<string, number>();
      for (let r = h + 1; r < grid.length; r++) {
        const row = grid[r] ?? [];
        const get = (f: Field) => (col[f] == null ? "" : row[col[f]!]);
        const entry = normEntry(get("entry_no"));
        if (!entry || /total/i.test(entry)) {
          if (row.some((c) => String(c ?? "").trim())) skipped++;
          continue;
        }
        const inv = String(get("invoice_no") ?? "").trim();
        // Item no.: as given, else numbered within the entry and invoice in the order of the listing.
        const k = `${entry}|${inv}`;
        const given = numOrNull(get("item_no"), 0);
        const item = given && given > 0 ? given : (seen.get(k) ?? 0) + 1;
        seen.set(k, Math.max(item, seen.get(k) ?? 0));
        const date = lpDate(get("entry_date"));
        if (col.entry_date != null && String(get("entry_date") ?? "").trim() && !date) warnings.push(`${entry}: entry date "${get("entry_date")}" not read.`);
        const ex = lpDate(get("ex_date"));
        if (col.ex_date != null && String(get("ex_date") ?? "").trim() && !ex) warnings.push(`${entry}: expiry date "${get("ex_date")}" not read.`);
        const text = (f: Field) => String(get(f) ?? "").trim() || null;
        rows.push({
          entry_no: entry,
          entry_date: date,
          invoice_no: inv,
          item_no: item,
          supplier: text("supplier"),
          hs_code: text("hs_code"),
          description: text("description"),
          grp: groupOf(get("grp")),
          sub_group: subOf(get("sub_group")),
          uom: text("uom"),
          quantity: numOrNull(get("quantity"), 4),
          value_lkr: numOrNull(get("value_lkr")),
          duty_suspended: numOrNull(get("duty_suspended")),
          ex_date: ex,
          list_bal_qty: numOrNull(get("list_bal_qty"), 4),
          list_liability: numOrNull(get("list_liability")),
          remarks: text("remarks"),
          file_name: fileName || null,
          src: "upload",
        });
      }
      const dup = new Set<string>();
      for (const x of rows) {
        const k = `${x.entry_no}|${x.invoice_no}|${x.item_no}`;
        if (dup.has(k)) warnings.push(`${x.entry_no} item ${x.item_no} appears more than once: the last row is kept.`);
        dup.add(k);
      }
      return { sheet, rows: dedupe(rows), skipped, warnings };
    }
  }
  throw new UploadError(
    "No sheet has the columns needed: an entry no. (Entry No / H No) and a Quantity. Download the template to see the headings read.",
  );
}

const dedupe = (rows: LpRow[]) => [...new Map(rows.map((r) => [`${r.entry_no}|${r.invoice_no}|${r.item_no}`, r])).values()];

/** The upload template: the headings read, with one example row. */
export function lpTemplateWorkbook(): XLSX.WorkBook {
  const ws = XLSX.utils.aoa_to_sheet([
    LP_COLUMNS.map((c) => c.head),
    ["H 4069", "2025-03-12", "INV-1021", 1, "Supplier (Pvt) Ltd", "23099010", "Fish feed Stella B5", "Fish Feed", "Marine Fish Feed", "KGM", 5000, 2500000, 450000, "2026-03-11", 5000, 450000, ""],
  ]);
  ws["!cols"] = LP_COLUMNS.map((c) => ({ wch: Math.max(12, c.head.length + 2) }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Local purchases");
  return wb;
}

/** Local purchases as Import Register entries, for the TIEP register (never stored in customs_entries). */
export function lpEntries(lps: LocalPurchase[]): CustomsEntry[] {
  return lps.map((p) => ({
    id: `lp:${p.id}`,
    company_id: p.company_id,
    direction: "import",
    cusdec_no: p.entry_no,
    cusdec_date: p.entry_date,
    cusdec_month: p.entry_date ? p.entry_date.slice(0, 7) : null,
    invoice_no: p.invoice_no ?? "",
    currency_type: "LKR",
    ex_rate: 1,
    invoice_value: p.value_lkr,
    customs_value: p.value_lkr,
    vat_base: null,
    vat_amount: null,
    party: p.supplier,
    description: p.description,
    item_no: p.item_no,
    hs_code: p.hs_code,
    uom: p.uom,
    quantity: p.quantity,
    cid_amount: null,
    cid_code: null,
    pal_amount: null,
    pal_code: null,
    sscl_amount: null,
    sscl_code: null,
    vat_type: null,
    vat_code: null,
    file_name: p.file_name,
  })) as CustomsEntry[];
}

/**
 * TIEP fields of the local purchases: Line ID "Local", the expiry as due date, the listing's balance and
 * liability, the duty suspended, and group / sub group when the listing gives them. A row already in
 * tiep_import_ext for the same key (set in the TIEP Import Register) keeps its own choices; the local purchase
 * fields are filled in where it has none.
 */
export function lpExts(lps: LocalPurchase[], exts: ImportExt[]): ImportExt[] {
  const key = lineKey;
  const have = new Map(exts.map((x) => [key(x.cusdec_no, x.invoice_no, x.item_no), x]));
  const out = exts.map((x) => x);
  for (const p of lps) {
    const k = key(p.entry_no, p.invoice_no, p.item_no);
    const grp = (GROUPS as readonly string[]).includes(p.grp ?? "") ? (p.grp as Group) : null;
    const lp: Partial<ImportExt> = {
      line_id: "Local",
      ex_date: p.ex_date,
      list_bal_qty: p.list_bal_qty,
      list_liability: p.list_liability,
      src: "local purchase",
    };
    const x = have.get(k);
    if (x) {
      const i = out.indexOf(x);
      out[i] = {
        ...x,
        line_id: "Local",
        ex_date: x.ex_date ?? p.ex_date,
        list_bal_qty: x.list_bal_qty ?? p.list_bal_qty,
        list_liability: x.list_liability ?? p.list_liability,
        src: x.src ?? "local purchase",
        grp: x.grp ?? grp,
        ftype: x.ftype ?? (grp === "Fish Feed" ? p.sub_group : null),
        duty_total: x.duty_total ?? p.duty_suspended,
      };
      continue;
    }
    out.push({
      id: `lp:${p.id}`,
      company_id: p.company_id,
      cusdec_no: p.entry_no,
      invoice_no: p.invoice_no ?? "",
      item_no: p.item_no,
      grp,
      ftype: grp === "Fish Feed" ? p.sub_group : null,
      req: "Yes",
      pending: false,
      duty_total: p.duty_suspended,
      remarks: null,
      legacy_id: null,
      ...lp,
    } as ImportExt);
  }
  return out;
}
