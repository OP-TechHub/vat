"use client";

import { useCallback, useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from "react";
import { useApp } from "./AppShell";
import { Modal } from "./tiep/ui";
import { fetchAll } from "@/lib/data";
import { downloadWorkbook } from "@/lib/download";
import { fmt, sum } from "@/lib/format";
import { UploadError } from "@/lib/parse";
import {
  LP_COLUMNS,
  lpTemplateWorkbook,
  normEntry,
  parseLocalPurchases,
  type LocalPurchase,
  type LpRow,
  type ParsedLp,
} from "@/lib/localPurchases";
import { FEED_TYPES, GROUPS } from "@/lib/tiep/model";
import * as XLSX from "xlsx";
import type { LpMerged } from "@/lib/localPurchasePdf";

/** Rows per upsert call. */
const CHUNK = 200;
const keyOf = (r: Pick<LpRow, "entry_no" | "invoice_no" | "item_no">) => `${r.entry_no}|${r.invoice_no ?? ""}|${r.item_no}`;
const NUMS = ["quantity", "value_lkr", "duty_suspended", "list_bal_qty", "list_liability"] as const;

interface Pending {
  fileName: string;
  parsed: ParsedLp;
  existing: number;
  /** CusDec PDFs: each line read, matched to the held line it fills in. */
  merged?: LpMerged[];
}

const FIELD_LABEL: Record<string, string> = {
  entry_date: "Date",
  invoice_no: "Invoice no",
  supplier: "Supplier",
  hs_code: "HS code",
  description: "Description",
  uom: "UOM",
  quantity: "Qty",
  value_lkr: "Value (LKR)",
  duty_suspended: "Duty suspended",
};

const blank: LpRow = {
  entry_no: "",
  entry_date: null,
  invoice_no: "",
  item_no: 1,
  supplier: null,
  hs_code: null,
  description: null,
  grp: null,
  sub_group: null,
  uom: "KGM",
  quantity: null,
  value_lkr: null,
  duty_suspended: null,
  ex_date: null,
  list_bal_qty: null,
  list_liability: null,
  remarks: null,
  file_name: null,
  src: "manual",
};

/**
 * Registers › Local Purchase Register: duty-suspended goods bought locally from another TIEP holder (H-series
 * entries). Uploaded from the listing or entered by hand; the TIEP Import Register shows every row as an import
 * line with Line ID "Local".
 */
export default function LocalPurchasesView() {
  const { supabase, company, user, perm, flash, loading: appLoading } = useApp();
  const p = perm("reg_local_purchases");

  const [rows, setRows] = useState<LocalPurchase[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!company) return;
    setLoading(true);
    setLoadError(null);
    try {
      const data = await fetchAll<LocalPurchase>(
        (from, to) =>
          supabase
            .from("local_purchases")
            .select("*")
            .eq("company_id", company.id)
            .order("entry_date", { ascending: true, nullsFirst: false })
            .order("entry_no")
            .order("item_no")
            .range(from, to) as unknown as PromiseLike<{ data: LocalPurchase[] | null; error: { message: string } | null }>,
      );
      setRows(
        data.map((r) => {
          const x = { ...r };
          for (const k of NUMS) x[k] = r[k] == null ? null : Number(r[k]);
          return x;
        }),
      );
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setLoadError(
        /schema cache|does not exist/i.test(msg)
          ? "Run supabase/migrations/0033_local_purchases.sql in the Supabase SQL Editor first."
          : "Could not load the register: " + msg,
      );
    }
    setLoading(false);
  }, [supabase, company]);

  useEffect(() => {
    void load();
  }, [load]);

  // ---- Upload -------------------------------------------------------------------------------------------
  const [pending, setPending] = useState<Pending | null>(null);
  const [parseError, setParseError] = useState<string | null>(null);
  const [saving, setSaving] = useState<string | null>(null);

  const [reading, setReading] = useState<string | null>(null);

  async function onFile(e: ChangeEvent<HTMLInputElement>) {
    const files = [...(e.target.files ?? [])];
    e.target.value = "";
    if (!files.length) return;
    setParseError(null);
    setPending(null);
    const held = new Set(rows.map(keyOf));
    const isPdf = (f: File) => /\.pdf$/i.test(f.name) || f.type === "application/pdf";
    try {
      // CusDec PDFs (one or more): every item of each declaration becomes a line.
      if (files.some(isPdf)) {
        if (!files.every(isPdf)) throw new UploadError("Choose either CusDec PDFs or one listing (Excel / CSV), not both at once.");
        const { readLocalPurchasePdf, mergePdfRows } = await import("@/lib/localPurchasePdf");
        const all: LpRow[] = [];
        const warnings: string[] = [];
        for (const [i, file] of files.entries()) {
          const tag = files.length > 1 ? `${file.name} (${i + 1} of ${files.length}): ` : `${file.name}: `;
          setReading(tag + "reading…");
          const res = await readLocalPurchasePdf(new Uint8Array(await file.arrayBuffer()), file.name, (p) => setReading(tag + p.text));
          all.push(...res.rows);
          warnings.push(...res.warnings);
        }
        // The same entry and item in two files: the last one read is kept.
        const rowsRead = [...new Map(all.map((r) => [keyOf(r), r])).values()];
        if (!rowsRead.length) throw new UploadError(warnings.join(" ") || "No CusDec items were found in the PDF.");
        // A line already held (from the listing) is filled in from the PDF, not added again.
        const merged = mergePdfRows(rowsRead, rows);
        const parsed: ParsedLp = { sheet: "CusDec PDF", rows: merged.map((m) => m.row), skipped: 0, warnings };
        const name = files.length === 1 ? files[0].name : `${files.length} PDFs`;
        setPending({ fileName: name, parsed, existing: merged.filter((m) => m.heldId).length, merged });
        return;
      }
      if (files.length > 1) throw new UploadError("Choose one listing (Excel / CSV) at a time; several files can be uploaded only as CusDec PDFs.");
      const file = files[0];
      const parsed = parseLocalPurchases(new Uint8Array(await file.arrayBuffer()), file.name);
      if (!parsed.rows.length) throw new UploadError(`No local purchase rows found on sheet “${parsed.sheet}”.`);
      setPending({ fileName: file.name, parsed, existing: parsed.rows.filter((r) => held.has(keyOf(r))).length });
    } catch (err) {
      setParseError(err instanceof UploadError ? err.message : "Could not read the file: " + (err instanceof Error ? err.message : String(err)));
    } finally {
      setReading(null);
    }
  }

  async function save() {
    if (!pending || !company) return;
    const all = pending.parsed.rows;
    const now = new Date().toISOString();
    try {
      // Held lines with no invoice no. take the PDF's: re-keyed with their TIEP links first (migration 0043).
      const rekeys = (pending.merged ?? []).flatMap((m) => (m.rekey ? [m.rekey] : []));
      for (const [i, k] of rekeys.entries()) {
        setSaving(`Filling in invoice no. ${i + 1} of ${rekeys.length}…`);
        const { error } = await supabase.rpc("rekey_local_purchase", { p_id: k.id, p_invoice: k.invoice });
        if (error)
          throw new Error(
            /rekey_local_purchase|schema cache|does not exist/i.test(error.message)
              ? "Run supabase/migrations/0043_local_purchase_rekey.sql in the Supabase SQL Editor first."
              : error.message,
          );
      }
      for (let i = 0; i < all.length; i += CHUNK) {
        setSaving(`Saving ${Math.min(i + CHUNK, all.length)} of ${all.length}…`);
        const { error } = await supabase.from("local_purchases").upsert(
          all.slice(i, i + CHUNK).map((r) => ({ ...r, company_id: company.id, updated_at: now, updated_by: user.id })),
          { onConflict: "company_id,entry_no,invoice_no,item_no" },
        );
        if (error) throw new Error(error.message);
      }
      flash(
        `Saved ${all.length} local purchase line${all.length === 1 ? "" : "s"}: ${all.length - pending.existing} new, ${pending.existing} updated.`,
      );
      setPending(null);
    } catch (err) {
      flash("Could not save: " + (err instanceof Error ? err.message : String(err)), true);
    }
    setSaving(null);
    await load();
  }

  // ---- View ---------------------------------------------------------------------------------------------
  const [q, setQ] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [edit, setEdit] = useState<LocalPurchase | "new" | null>(null);

  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return rows;
    return rows.filter((r) =>
      [r.entry_no, r.invoice_no, r.supplier, r.description, r.hs_code, r.sub_group]
        .filter(Boolean)
        .some((x) => String(x).toLowerCase().includes(s)),
    );
  }, [rows, q]);
  const entries = useMemo(() => new Set(shown.map((r) => r.entry_no)).size, [shown]);
  const today = new Date().toISOString().slice(0, 10);

  async function remove(r: LocalPurchase) {
    if (!window.confirm(`Delete ${r.entry_no} item ${r.item_no}? It is taken off the TIEP Import Register too.`)) return;
    setBusyId(r.id);
    const { error } = await supabase.from("local_purchases").delete().eq("id", r.id);
    if (error) flash("Could not delete: " + error.message, true);
    else flash(`Deleted ${r.entry_no} item ${r.item_no}.`);
    setBusyId(null);
    await load();
  }

  function exportList() {
    const ws = XLSX.utils.aoa_to_sheet([
      LP_COLUMNS.map((c) => c.head),
      ...shown.map((r) => LP_COLUMNS.map((c) => r[c.field] ?? "")),
    ]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Local purchases");
    downloadWorkbook(wb, "Local purchase register.xlsx");
  }

  if (appLoading && !company) return <div className="note">Loading…</div>;
  const COLS = 13;

  return (
    <>
      {p.upload && (
        <div className="panel">
          <h2 className="text-[15px] font-semibold m-0">Upload local purchases</h2>
          <div className="note">
            The listing of duty-suspended goods bought locally from another TIEP holder (H-series entries, e.g. “H 4069”),
            Excel or CSV, one row per item. Columns are found by their headings: Entry No and Quantity are needed; the
            others (date, invoice, supplier, HS code, description, group, sub group, value, duty suspended, expiry,
            balance, liability) are read when present. Rows already held (same entry, invoice and item no.) are updated.
            Every row shows in TIEP › Import Register with Line ID “Local”, due on its expiry date.
          </div>
          <div className="note">
            Or upload the <b>H-series CusDec PDFs</b> themselves (one or several): each item becomes a line with the entry
            no. and date from the customs reference, the supplier from box 9, HS code, description, UOM and quantity, the
            value (statistical value, LKR) and the duty suspended (CID, PAL and SSCL: tax base × rate, as nothing is paid on
            a local transfer). Scanned PDFs are read by OCR. Expiry, group and sub group are left blank (the TIEP register
            works out the due date and guesses the group from the HS code); check the lines before saving. A line already held
            (same entry and item no., e.g. from the listing) is <b>filled in</b> from the PDF rather than added again: its
            invoice no., supplier, HS code, description, quantity, value and duty suspended are taken from the CusDec, and
            its group, sub group, expiry, balance and remarks are kept. The preview lists every value that changes.
          </div>
          <div className="bar">
            <label className="field">
              File (.xlsx, .xls, .csv, or CusDec .pdf)
              <input
                className="control"
                type="file"
                accept=".xlsx,.xls,.csv,.pdf,application/pdf"
                multiple
                onChange={onFile}
                disabled={!!saving || !!reading}
              />
            </label>
            <button className="btn" type="button" onClick={() => downloadWorkbook(lpTemplateWorkbook(), "Local purchases template.xlsx")}>
              Template
            </button>
          </div>
          {reading && (
            <div className="msg" role="status">
              {reading}
            </div>
          )}
          {parseError && <div className="msg msg-err">{parseError}</div>}
          {pending && (
            <PendingSummary
              pending={pending}
              canUpdate={p.edit}
              saving={saving}
              onSave={() => void save()}
              onCancel={() => setPending(null)}
            />
          )}
        </div>
      )}

      <div className="bar">
        <label className="field">
          Search
          <input
            className="control min-w-[220px]"
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Entry, invoice, supplier or item"
          />
        </label>
        <span className="note pb-1.5">
          {entries} entr{entries === 1 ? "y" : "ies"} · {shown.length} line{shown.length === 1 ? "" : "s"} · Qty{" "}
          <span className="font-mono tabular-nums">{fmt(sum(shown, (r) => r.quantity))}</span> · Duty suspended LKR{" "}
          <span className="font-mono tabular-nums">{fmt(sum(shown, (r) => r.duty_suspended))}</span>
        </span>
        <span className="flex-1" />
        {(p.upload || p.edit) && (
          <button className="btn" type="button" onClick={() => setEdit("new")}>
            Add line
          </button>
        )}
        <button className="btn" type="button" onClick={exportList} disabled={!shown.length}>
          Export
        </button>
      </div>

      {loadError && <div className="msg msg-err">{loadError}</div>}

      <div className="scroll">
        <table className="tbl">
          <thead>
            <tr>
              <th>Entry no</th>
              <th>Date</th>
              <th>Invoice no</th>
              <th className="num">Item</th>
              <th>Supplier</th>
              <th>Description</th>
              <th>Group / sub group</th>
              <th className="num">Qty</th>
              <th className="num">Value (LKR)</th>
              <th className="num">Duty suspended</th>
              <th>Expiry</th>
              <th className="num">Balance qty · liability</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={COLS} className="note">
                  Loading local purchases…
                </td>
              </tr>
            ) : !shown.length ? (
              <tr>
                <td colSpan={COLS} className="note">
                  {q.trim() ? `No local purchases match “${q.trim()}”.` : "No local purchases held."}
                  {p.upload && !q.trim() ? " Upload the listing above or add a line." : ""}
                </td>
              </tr>
            ) : (
              <>
                {shown.map((r) => (
                  <tr key={r.id} className={busyId === r.id ? "opacity-60" : undefined}>
                    <td className="font-mono">{r.entry_no}</td>
                    <td>{r.entry_date ?? "—"}</td>
                    <td className="font-mono">{r.invoice_no || "—"}</td>
                    <td className="num">{r.item_no}</td>
                    <td className="whitespace-normal min-w-[150px]">{r.supplier ?? ""}</td>
                    <td className="whitespace-normal min-w-[200px]">
                      {r.description ?? ""}
                      {r.hs_code && <span className="text-muted font-mono"> · {r.hs_code}</span>}
                    </td>
                    <td className="whitespace-normal">
                      {r.grp ?? <span className="text-muted">—</span>}
                      {r.sub_group && <span className="text-muted"> · {r.sub_group}</span>}
                    </td>
                    <td className="num">
                      {fmt(r.quantity)} {r.uom ?? ""}
                    </td>
                    <td className="num">{fmt(r.value_lkr)}</td>
                    <td className="num">{fmt(r.duty_suspended)}</td>
                    <td className={r.ex_date && r.ex_date < today ? "text-bad" : undefined}>{r.ex_date ?? "—"}</td>
                    <td className="num">
                      {r.list_bal_qty != null || r.list_liability != null
                        ? `${fmt(r.list_bal_qty)} · ${fmt(r.list_liability)}`
                        : "—"}
                    </td>
                    <td className="whitespace-nowrap">
                      {p.edit && (
                        <button className="btn py-0" type="button" onClick={() => setEdit(r)}>
                          Edit
                        </button>
                      )}{" "}
                      {p.delete && (
                        <button className="btn btn-danger py-0" type="button" disabled={busyId === r.id} onClick={() => void remove(r)}>
                          Delete
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
                <tr className="total">
                  <td colSpan={7}>Total</td>
                  <td className="num">{fmt(sum(shown, (r) => r.quantity))}</td>
                  <td className="num">{fmt(sum(shown, (r) => r.value_lkr))}</td>
                  <td className="num">{fmt(sum(shown, (r) => r.duty_suspended))}</td>
                  <td></td>
                  <td className="num">
                    {fmt(sum(shown, (r) => r.list_bal_qty))} · {fmt(sum(shown, (r) => r.list_liability))}
                  </td>
                  <td></td>
                </tr>
              </>
            )}
          </tbody>
        </table>
      </div>
      <div className="note">
        Each line is an import line of the TIEP Import Register (Line ID “Local”): it counts towards the material group’s
        balance and is claimed FIFO, and falls due on its expiry date. Group, sub group and cancellation choices made in
        the TIEP Import Register are kept there and are not overwritten by a new upload.
      </div>

      {edit && company && (
        <LineDialog
          row={edit === "new" ? null : edit}
          taken={new Set(rows.filter((r) => edit === "new" || r.id !== edit.id).map(keyOf))}
          onClose={() => setEdit(null)}
          onSave={async (r) => {
            const now = new Date().toISOString();
            const body = { ...r, company_id: company.id };
            const { error } =
              edit === "new"
                ? await supabase.from("local_purchases").insert({ ...body, created_by: user.id })
                : await supabase
                    .from("local_purchases")
                    .update({ ...body, updated_at: now, updated_by: user.id })
                    .eq("id", edit.id);
            if (error) return error.message;
            flash(`Saved ${r.entry_no} item ${r.item_no}.`);
            setEdit(null);
            await load();
            return null;
          }}
        />
      )}
    </>
  );
}

function PendingSummary({
  pending,
  canUpdate,
  saving,
  onSave,
  onCancel,
}: {
  pending: Pending;
  canUpdate: boolean;
  saving: string | null;
  onSave: () => void;
  onCancel: () => void;
}) {
  const { parsed, existing } = pending;
  const dates = parsed.rows.map((r) => r.entry_date).filter((d): d is string => !!d).sort();
  const entries = new Set(parsed.rows.map((r) => r.entry_no)).size;
  const blocked = existing > 0 && !canUpdate;
  return (
    <div className="flex flex-col gap-2">
      <div className="msg" role="status">
        <b>{pending.fileName}</b> ({parsed.sheet === "CusDec PDF" ? "CusDec PDF" : `sheet “${parsed.sheet}”`}): {entries} entr{entries === 1 ? "y" : "ies"}, {parsed.rows.length} line
        {parsed.rows.length === 1 ? "" : "s"}
        {dates.length ? `, ${dates[0]} to ${dates[dates.length - 1]}` : ""}. Qty{" "}
        <span className="font-mono">{fmt(sum(parsed.rows, (r) => r.quantity))}</span>, duty suspended LKR{" "}
        <span className="font-mono">{fmt(sum(parsed.rows, (r) => r.duty_suspended))}</span>.
        {parsed.skipped > 0 && ` ${parsed.skipped} row${parsed.skipped === 1 ? "" : "s"} skipped (totals or no entry no.).`}
        {existing > 0 && ` ${existing} line${existing === 1 ? " is" : "s are"} already held and will be updated.`}
      </div>
      {parsed.warnings.map((w) => (
        <div key={w} className="msg msg-err">
          {w}
        </div>
      ))}
      {blocked && <div className="msg msg-err">Updating lines already held needs edit permission on this tab.</div>}
      {pending.merged && pending.merged.some((m) => m.heldId) && (
        <div className="msg">
          <b>Lines already held, filled in from the CusDec</b> (group, sub group, expiry, balance and remarks are kept):
          <ul className="m-0 mt-1 pl-5">
            {pending.merged
              .filter((m) => m.heldId)
              .slice(0, 50)
              .map((m) => (
                <li key={keyOf(m.row)}>
                  <span className="font-mono">
                    {m.row.entry_no} item {m.row.item_no}
                  </span>
                  :{" "}
                  {m.changes.length
                    ? m.changes.map((c, i) => (
                        <span key={c.field}>
                          {i ? "; " : ""}
                          {FIELD_LABEL[c.field]} {c.from == null || c.from === "" ? <i>blank</i> : <span className="line-through text-muted">{typeof c.from === "number" ? fmt(c.from) : c.from}</span>} →{" "}
                          <b>{typeof c.to === "number" ? fmt(c.to) : c.to}</b>
                        </span>
                      ))
                    : "no changes"}
                </li>
              ))}
          </ul>
        </div>
      )}
      <div className="scroll max-h-[260px]">
        <table className="tbl">
          <thead>
            <tr>
              <th>Entry no</th>
              <th>Date</th>
              <th>Invoice</th>
              <th className="num">Item</th>
              <th>Supplier</th>
              <th>HS code</th>
              <th>Description</th>
              <th className="num">Qty</th>
              <th className="num">Value (LKR)</th>
              <th className="num">Duty suspended</th>
              <th>Expiry</th>
            </tr>
          </thead>
          <tbody>
            {parsed.rows.slice(0, 50).map((r) => (
              <tr key={keyOf(r)}>
                <td className="font-mono">{r.entry_no}</td>
                <td>{r.entry_date ?? "—"}</td>
                <td className="font-mono">{r.invoice_no || "—"}</td>
                <td className="num">{r.item_no}</td>
                <td className="whitespace-normal min-w-[160px]">{r.supplier ?? ""}</td>
                <td className="font-mono">{r.hs_code ?? ""}</td>
                <td className="whitespace-normal min-w-[200px]">{r.description ?? ""}</td>
                <td className="num">
                  {fmt(r.quantity)} {r.uom ?? ""}
                </td>
                <td className="num">{fmt(r.value_lkr)}</td>
                <td className="num">{fmt(r.duty_suspended)}</td>
                <td>{r.ex_date ?? "—"}</td>
              </tr>
            ))}
            {parsed.rows.length > 50 && (
              <tr>
                <td colSpan={11} className="note">
                  … and {parsed.rows.length - 50} more.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <div className="bar">
        <button className="btn btn-primary" type="button" onClick={onSave} disabled={!!saving || blocked}>
          {saving ?? `Save ${parsed.rows.length} line${parsed.rows.length === 1 ? "" : "s"}`}
        </button>
        <button className="btn" type="button" onClick={onCancel} disabled={!!saving}>
          Cancel
        </button>
      </div>
    </div>
  );
}

function LineDialog({
  row,
  taken,
  onClose,
  onSave,
}: {
  row: LocalPurchase | null;
  taken: Set<string>;
  onClose: () => void;
  onSave: (r: LpRow) => Promise<string | null>;
}) {
  const [f, setF] = useState<LpRow>(() => {
    const out = { ...blank };
    if (row) for (const k of Object.keys(blank) as (keyof LpRow)[]) (out as Record<string, unknown>)[k] = row[k] ?? blank[k];
    return out;
  });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof LpRow>(k: K, v: LpRow[K]) => setF((x) => ({ ...x, [k]: v }));
  const txt = (v: string) => (v.trim() ? v.trim() : null);
  const num = (v: string) => (v.trim() === "" || isNaN(Number(v)) ? null : Number(v));

  async function submit(e: FormEvent) {
    e.preventDefault();
    const r: LpRow = { ...f, entry_no: normEntry(f.entry_no), invoice_no: f.invoice_no.trim() };
    if (!r.entry_no) return setErr("Entry no. is needed.");
    if (!(r.item_no > 0)) return setErr("Item no. must be 1 or more.");
    if (r.quantity == null) return setErr("Quantity is needed.");
    if (taken.has(keyOf(r))) return setErr(`${r.entry_no} item ${r.item_no} is already held${r.invoice_no ? ` for invoice ${r.invoice_no}` : ""}.`);
    setBusy(true);
    setErr(await onSave(r));
    setBusy(false);
  }

  const text = (k: keyof LpRow, label: string, extra?: string) => (
    <label className="field">
      {label}
      <input
        className={"control" + (extra ? " " + extra : "")}
        value={(f[k] as string | null) ?? ""}
        onChange={(e) => set(k, (k === "entry_no" || k === "invoice_no" ? e.target.value : txt(e.target.value)) as never)}
      />
    </label>
  );
  const number = (k: (typeof NUMS)[number], label: string) => (
    <label className="field">
      {label}
      <input className="control" inputMode="decimal" value={f[k] ?? ""} onChange={(e) => set(k, num(e.target.value))} />
    </label>
  );
  const date = (k: "entry_date" | "ex_date", label: string) => (
    <label className="field">
      {label}
      <input className="control" type="date" value={f[k] ?? ""} onChange={(e) => set(k, e.target.value || null)} />
    </label>
  );

  return (
    <Modal
      title={row ? `Edit local purchase · ${row.entry_no} item ${row.item_no}` : "Add local purchase line"}
      onClose={onClose}
      wide
      footer={
        <>
          <button className="btn" type="button" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" type="submit" form="lp-line-form" disabled={busy}>
            {busy ? "Saving…" : "Save line"}
          </button>
        </>
      }
    >
      <form id="lp-line-form" onSubmit={submit} className="grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(190px,1fr))]">
        {text("entry_no", "Entry no (e.g. H 4069)")}
        {date("entry_date", "Entry date")}
        {text("invoice_no", "Invoice no")}
        <label className="field">
          Item no
          <input className="control" inputMode="numeric" value={f.item_no} onChange={(e) => set("item_no", Number(e.target.value) || 0)} />
        </label>
        {text("supplier", "Supplier")}
        {text("hs_code", "HS code")}
        {text("description", "Description")}
        <label className="field">
          Material group
          <select className="control" value={f.grp ?? ""} onChange={(e) => set("grp", e.target.value || null)}>
            <option value="">–</option>
            {GROUPS.map((g) => (
              <option key={g}>{g}</option>
            ))}
          </select>
        </label>
        <label className="field">
          Sub group
          <select className="control" value={f.sub_group ?? ""} onChange={(e) => set("sub_group", e.target.value || null)}>
            <option value="">–</option>
            {FEED_TYPES.map((g) => (
              <option key={g}>{g}</option>
            ))}
            {f.sub_group && !(FEED_TYPES as readonly string[]).includes(f.sub_group) && <option>{f.sub_group}</option>}
          </select>
        </label>
        {text("uom", "UOM")}
        {number("quantity", "Quantity")}
        {number("value_lkr", "Value (LKR)")}
        {number("duty_suspended", "Duty suspended (LKR)")}
        {date("ex_date", "Expiry date")}
        {number("list_bal_qty", "Balance qty (listing)")}
        {number("list_liability", "Liability (listing)")}
        {text("remarks", "Remarks")}
      </form>
      {err && <div className="msg msg-err mt-2">{err}</div>}
    </Modal>
  );
}
