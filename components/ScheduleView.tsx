"use client";

import { useEffect, useMemo, useState } from "react";
import { useApp } from "./AppShell";
import UploadPanel from "./UploadPanel";
import { ClearFilters, FilterRow, useColumnFilters, type ColumnSpec } from "./ColumnFilters";
import { fmt, mLabel, monthKey, sum } from "@/lib/format";
import { cm, findByRef, invoiceOfLine, rm } from "@/lib/reports";
import { reloadInvoice, reloadScheduleLine } from "@/lib/data";
import { LEDGER_AVAILABILITY_LABEL, type Invoice, type LedgerAvailability, type ScheduleLine } from "@/lib/types";

const AVAILABILITY_OPTIONS = Object.keys(LEDGER_AVAILABILITY_LABEL) as LedgerAvailability[];

/** Filter boxes under the column headings, in column order. */
const COLUMNS: ColumnSpec[] = [
  { key: "serial_no", label: "Serial" },
  { key: "invoice_date", label: "Invoice date" },
  { key: "tax_invoice_no", label: "Tax invoice no." },
  { key: "supplier_tin", label: "Supplier TIN" },
  { key: "supplier_name", label: "Supplier" },
  { key: "description", label: "Description" },
  { key: "purchase_value", label: "Value of purchase", num: true, className: "num" },
  { key: "vat_amount", label: "VAT amount", num: true, className: "num" },
  { key: "ledger_invoice_no", label: "Ledger invoice" },
  { key: "ledger_availability", label: "Ledger availability" },
  { key: "ledger_reference", label: "Ledger reference" },
  { key: "listing_month", label: "Claim month in invoice listing" },
];

/** Claim month of a line's ledger invoice in the invoice listing, for the column and its filter. */
function listingState(r: ScheduleLine, invoices: Invoice[]) {
  const inv = invoiceOfLine(r, invoices);
  if (!inv) {
    if (r.ledger_reference) return { inv, kind: "missing" as const, text: "Ref. not in ledger list" };
    return { inv, kind: "none" as const, text: "—" };
  }
  const m = cm(inv);
  if (!m) return { inv, kind: "unclaimed" as const, text: "Not claimed" };
  if (m === rm(r)) return { inv, kind: "same" as const, text: "✓ " + mLabel(m) };
  return { inv, kind: "other" as const, text: mLabel(m) };
}

export default function ScheduleView() {
  const { supabase, company, months, data, loading, perm, user, patchScheduleLine, patchInvoice, flash } = useApp();
  const p = perm("schedule");
  const canClaim = perm("invoices").edit;
  const [month, setMonth] = useState<string>("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const cf = useColumnFilters(COLUMNS);

  // Default to the latest month that has a schedule, else the first month of the year.
  useEffect(() => {
    if (month && months.includes(month)) return;
    const withData = months.filter((k) => data.schedule.some((s) => rm(s) === k));
    setMonth(withData[withData.length - 1] ?? months[0]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [months, data.schedule, company?.id]);

  const k = month || months[0];
  const rows = useMemo(
    () =>
      cf.apply(
        data.schedule.filter((s) => rm(s) === k),
        (r) => ({
          serial_no: r.serial_no,
          invoice_date: r.invoice_date,
          tax_invoice_no: r.tax_invoice_no,
          supplier_tin: r.supplier_tin,
          supplier_name: r.supplier_name,
          description: r.description,
          purchase_value: r.purchase_value,
          vat_amount: r.vat_amount,
          ledger_invoice_no: r.ledger_invoice_no ?? "Not in ledger list",
          ledger_availability: LEDGER_AVAILABILITY_LABEL[r.ledger_availability ?? "none"],
          ledger_reference: r.ledger_reference,
          listing_month: listingState(r, data.invoices).text,
        }),
      ),
    [data.schedule, data.invoices, k, cf.apply],
  );
  const matched = rows.filter((r) => r.ledger_invoice_no).length;
  const value = sum(rows, (r) => r.purchase_value);
  const vat = sum(rows, (r) => r.vat_amount);
  const countFor = (m: string) => data.schedule.filter((s) => rm(s) === m).length;

  async function update(line: ScheduleLine, patch: Partial<Pick<ScheduleLine, "ledger_availability" | "ledger_reference">>, keepBusy = false): Promise<boolean> {
    setBusyId(line.id);
    const { error } = await supabase
      .from("schedule_lines")
      .update({ ...patch, updated_by: user.id, updated_at: new Date().toISOString() })
      .eq("id", line.id);
    if (error) {
      flash("Could not save: " + error.message, true);
      setBusyId(null);
      return false;
    }
    try {
      patchScheduleLine(await reloadScheduleLine(supabase, line.id));
      flash(null);
    } catch (e) {
      flash(e instanceof Error ? e.message : "Saved, but the row could not be refreshed.", true);
    }
    if (!keepBusy) setBusyId(null);
    return true;
  }

  const setAvailability = (line: ScheduleLine, v: string) =>
    update(line, { ledger_availability: AVAILABILITY_OPTIONS.includes(v as LedgerAvailability) ? (v as LedgerAvailability) : "none" });

  /** The ledger invoice a reference names: from the loaded invoices, else looked up (an invoice of another year). */
  async function findInvoice(ref: string): Promise<Invoice | undefined> {
    const local = findByRef(ref, data.invoices);
    if (local || !company) return local;
    const q = ref.trim().replace(/"/g, "");
    const { data: rows, error } = await supabase
      .from("invoice_claim_status")
      .select("*")
      .eq("company_id", company.id)
      .or(`invoice_no.eq."${q}",external_doc_no.eq."${q}"`)
      .order("posting_date")
      .limit(5);
    if (error) return undefined;
    return findByRef(ref, (rows ?? []) as Invoice[]);
  }

  /** Sets (or clears, with null) the claim month of a ledger invoice in the invoice listing. */
  async function setInvoiceClaim(inv: Invoice, month: string | null) {
    const { error } = await supabase
      .from("ledger_invoices")
      .update({ manual_claim_month: month, manual_not_claimed: false, updated_by: user.id, updated_at: new Date().toISOString() })
      .eq("id", inv.id);
    if (error) throw new Error(error.message);
    patchInvoice(await reloadInvoice(supabase, inv.id));
  }

  /**
   * Saves the ledger reference and claims the ledger invoice it names in this return month in the invoice listing
   * (asking first when the listing has it claimed in another month). A claim month set this way for the previous
   * reference is cleared, so that invoice goes back to its automatic claim month.
   */
  async function setReference(line: ScheduleLine, v: string) {
    const next = v.trim() || null;
    if (next === (line.ledger_reference ?? null)) return;
    const month = rm(line);
    setBusyId(line.id);
    const prev = line.ledger_reference ? await findInvoice(line.ledger_reference) : undefined;
    const inv = next ? await findInvoice(next) : undefined;
    let claim = false;
    if (inv && canClaim) {
      const cur = cm(inv);
      if (cur !== month)
        claim =
          !cur ||
          window.confirm(
            `${inv.invoice_no} is claimed in ${mLabel(cur)} in the invoice listing.\n\nOK: change its claim month to ${mLabel(month)} (this schedule)\nCancel: keep ${mLabel(cur)}`,
          );
    }
    const patch: Partial<Pick<ScheduleLine, "ledger_availability" | "ledger_reference">> = { ledger_reference: next };
    if (inv && (line.ledger_availability ?? "none") === "none") patch.ledger_availability = "available";
    if (!(await update(line, patch, true))) return;
    const notes: string[] = [];
    try {
      if (canClaim && prev && prev.id !== inv?.id && prev.manual_claim_month && monthKey(prev.manual_claim_month) === month) {
        await setInvoiceClaim(prev, null);
        notes.push(`${prev.invoice_no}: claim month set back to automatic`);
      }
      if (claim && inv) {
        await setInvoiceClaim(inv, month + "-01");
        notes.push(`${inv.invoice_no} is now claimed in ${mLabel(month)} in the invoice listing`);
      }
      if (next && !inv) notes.push(`no ledger invoice ${next} found in the invoice listing, so no claim month was set`);
      if (inv && !canClaim) notes.push(`you cannot edit the invoice listing, so the claim month of ${inv.invoice_no} was not changed`);
      if (notes.length) flash(`Ledger reference saved: ${notes.join("; ")}.`, !!next && (!inv || !canClaim));
    } catch (e) {
      flash("Ledger reference saved, but the invoice listing could not be updated: " + (e instanceof Error ? e.message : String(e)), true);
    }
    setBusyId(null);
  }

  return (
    <>
      {p.upload && (
        <UploadPanel
          kind="schedule"
          month={k}
          onMonthChange={setMonth}
          existingCount={countFor}
          canReplace={p.delete}
          onSaved={setMonth}
        />
      )}

      <div className="bar">
        <label className="field">
          Return month
          <select className="control" value={k} onChange={(e) => setMonth(e.target.value)}>
            {months.map((m) => (
              <option key={m} value={m}>
                {mLabel(m)}
                {countFor(m) ? ` · ${countFor(m)} lines` : ""}
              </option>
            ))}
          </select>
        </label>
        <ClearFilters state={cf} />
        <span className="note pb-1.5">
          {rows.length} lines · purchases <span className="font-mono tabular-nums">{fmt(value)}</span> · VAT{" "}
          <span className="font-mono tabular-nums">{fmt(vat)}</span> · {matched} matched to ledger invoices
        </span>
      </div>

      <div className="scroll">
        <table className="tbl">
          <thead>
            <tr>
              <th>Serial</th>
              <th>Invoice date</th>
              <th>Tax invoice no.</th>
              <th>Supplier TIN</th>
              <th>Supplier</th>
              <th>Description</th>
              <th className="num">Value of purchase</th>
              <th className="num">VAT amount</th>
              <th>Ledger invoice</th>
              <th>Ledger availability</th>
              <th>Ledger reference</th>
              <th title="Claim month of the line's ledger invoice (matched, or named in Ledger reference) in the Invoice listing">
                Claim month in invoice listing
              </th>
            </tr>
            <FilterRow state={cf} />
          </thead>
          <tbody>
            {loading && !data.schedule.length ? (
              <tr>
                <td colSpan={12} className="note">
                  Loading records…
                </td>
              </tr>
            ) : !rows.length ? (
              <tr>
                <td colSpan={12} className="note">
                  {cf.active ? (
                    "No lines match the column filters."
                  ) : (
                    <>
                      No schedule saved for {mLabel(k)}.
                      {p.upload ? " Upload the month’s input schedule above." : ""}
                    </>
                  )}
                </td>
              </tr>
            ) : (
              <>
                {rows.map((r) => {
                  const busy = busyId === r.id;
                  return (
                    <tr key={r.id} className={busy ? "opacity-60" : undefined}>
                      <td>{r.serial_no}</td>
                      <td>{r.invoice_date}</td>
                      <td>{r.tax_invoice_no}</td>
                      <td>{r.supplier_tin}</td>
                      <td className="wrapc">{r.supplier_name}</td>
                      <td className="wrapc">{r.description}</td>
                      <td className="num">{fmt(r.purchase_value)}</td>
                      <td className="num">{fmt(r.vat_amount)}</td>
                      <td>
                        {r.ledger_invoice_no ? (
                          <span className="pill pill-good">{r.ledger_invoice_no}</span>
                        ) : (
                          <span className="pill pill-info">Not in ledger list</span>
                        )}
                      </td>
                      <td>
                        {p.edit ? (
                          <select
                            className="control"
                            value={r.ledger_availability ?? "none"}
                            disabled={busy}
                            aria-label={`Ledger availability for ${r.tax_invoice_no}`}
                            onChange={(e) => setAvailability(r, e.target.value)}
                          >
                            {AVAILABILITY_OPTIONS.map((o) => (
                              <option key={o} value={o}>
                                {LEDGER_AVAILABILITY_LABEL[o]}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <AvailabilityText v={r.ledger_availability} />
                        )}
                      </td>
                      <td>
                        {p.edit ? (
                          <ReferenceInput
                            key={r.id + ":" + (r.ledger_reference ?? "")}
                            value={r.ledger_reference ?? ""}
                            disabled={busy}
                            label={`Ledger reference for ${r.tax_invoice_no}`}
                            onCommit={(v) => void setReference(r, v)}
                          />
                        ) : (
                          <span className={r.ledger_reference ? "" : "text-muted"}>{r.ledger_reference ?? "—"}</span>
                        )}
                      </td>
                      <td>
                        <ListingCell r={r} invoices={data.invoices} />
                      </td>
                    </tr>
                  );
                })}
                <tr className="total">
                  <td colSpan={6}>Total</td>
                  <td className="num">{fmt(value)}</td>
                  <td className="num">{fmt(vat)}</td>
                  <td colSpan={4}></td>
                </tr>
              </>
            )}
          </tbody>
        </table>
      </div>
      <div className="note">
        A line is matched when its tax invoice number equals a ledger invoice’s external document number, ignoring
        case and spaces. The ledger invoice is then shown as claimed in this return month. Ledger availability and
        ledger reference are entered by hand; availability stays “None” until someone sets it. Both are kept when the
        month’s schedule is uploaded again, matched by tax invoice number. Entering a ledger invoice no. (or its
        external document no.) as the ledger reference sets that invoice’s claim month in the Invoice listing to this
        return month (you are asked first if it is claimed in another month); clearing or changing the reference sets
        it back to automatic. Claim month in invoice listing shows where the line’s ledger invoice is claimed: green
        ✓ when it is this month, amber when it is another month or not claimed.
      </div>
    </>
  );
}

function ListingCell({ r, invoices }: { r: ScheduleLine; invoices: Invoice[] }) {
  const s = listingState(r, invoices);
  if (s.kind === "none") return <span className="text-muted">—</span>;
  const cls = s.kind === "same" ? "pill-good" : s.kind === "missing" ? "pill-info" : "pill-warn";
  const title =
    s.kind === "same"
      ? `${s.inv!.invoice_no} is claimed in this return month in the invoice listing`
      : s.kind === "other"
        ? `${s.inv!.invoice_no} is claimed in another month in the invoice listing`
        : s.kind === "unclaimed"
          ? `${s.inv!.invoice_no} is not claimed in the invoice listing`
          : "No ledger invoice with this reference in the invoice listing";
  return (
    <span className={"pill " + cls} title={title}>
      {s.text}
      {s.inv && s.kind !== "same" ? ` · ${s.inv.invoice_no}` : ""}
    </span>
  );
}

function AvailabilityText({ v }: { v: LedgerAvailability | null }) {
  const key: LedgerAvailability = v ?? "none";
  if (key === "none") return <span className="text-muted">{LEDGER_AVAILABILITY_LABEL.none}</span>;
  return (
    <span className={"pill " + (key === "available" ? "pill-good" : "pill-warn")}>{LEDGER_AVAILABILITY_LABEL[key]}</span>
  );
}

/** Text box that saves on blur or Enter, and restores the saved value on Escape. */
function ReferenceInput({
  value,
  disabled,
  label,
  onCommit,
}: {
  value: string;
  disabled: boolean;
  label: string;
  onCommit: (v: string) => void;
}) {
  const [draft, setDraft] = useState(value);
  return (
    <input
      className="control min-w-[140px]"
      type="text"
      value={draft}
      disabled={disabled}
      placeholder="Ledger ref."
      aria-label={label}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => onCommit(draft)}
      onKeyDown={(e) => {
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
        if (e.key === "Escape") setDraft(value);
      }}
    />
  );
}
