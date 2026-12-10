"use client";

import { useMemo, useState } from "react";
import { useApp } from "./AppShell";
import { Modal } from "./tiep/ui";
import { fmt, mLabel, mShort } from "@/lib/format";
import {
  claimRecon,
  matrix,
  monthWise,
  RECON_LABEL,
  returnVsLedger,
  tiles,
  type ClaimRecon,
  type MonthRow,
  type ReconKind,
  type ReturnRow,
} from "@/lib/reports";

function Stat({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="stat">
      <span className="label">{label}</span>
      <b className="value">{value}</b>
      <div className="note">{sub}</div>
    </div>
  );
}

export default function SummaryView() {
  const { months, data, yearInvoices, loading, perm } = useApp();

  const t = useMemo(() => tiles(yearInvoices), [yearInvoices]);
  const mw = useMemo(() => monthWise(yearInvoices, months), [yearInvoices, months]);
  const rv = useMemo(
    () => returnVsLedger(yearInvoices, data.invoices, data.schedule, data.returns, months),
    [yearInvoices, data.invoices, data.schedule, data.returns, months],
  );
  const mx = useMemo(() => matrix(yearInvoices, months, data.schedule), [yearInvoices, months, data.schedule]);
  const recon = useMemo(
    () => Object.fromEntries(mx.columns.map((c) => [c, claimRecon(yearInvoices, data.invoices, data.schedule, c)])),
    [mx.columns, yearInvoices, data.invoices, data.schedule],
  );
  const reconTotal = mx.columns.reduce((t, c) => t + recon[c].diff, 0);
  const [openRecon, setOpenRecon] = useState<ClaimRecon | null>(null);

  if (loading && !data.invoices.length) return <div className="panel note">Loading records…</div>;
  if (!yearInvoices.length && !data.schedule.length && !data.returns.length)
    return (
      <div className="panel note">
        No records for this tax year yet.
        {perm("invoices").upload ? " Start by uploading a month’s ledger invoice list on the Invoice listing tab." : ""}
      </div>
    );

  const MonthTr = ({ r, total }: { r: MonthRow; total?: boolean }) => (
    <tr className={total ? "total" : undefined}>
      <td>{total ? "Total" : mLabel(r.month)}</td>
      <td className="num">{r.invoices}</td>
      <td className="num">{fmt(r.total)}</td>
      <td className="num">{r.claimedCount}</td>
      <td className="num">{fmt(r.claimedAmount)}</td>
      <td className="num">{r.unclaimedCount}</td>
      <td className="num">{fmt(r.unclaimedAmount)}</td>
      <td className="num">{r.originalHeld}</td>
    </tr>
  );
  const ReturnTr = ({ r, total }: { r: ReturnRow; total?: boolean }) => (
    <tr className={total ? "total" : undefined}>
      <td>{total ? "Total" : mLabel(r.month)}</td>
      <td className="num">{r.lines}</td>
      <td className="num">{fmt(r.scheduleVat)}</td>
      <td className="num">{r.localTax == null ? <span className="diff0">not entered</span> : fmt(r.localTax)}</td>
      <td className="num">{fmt(r.ledgerPosted)}</td>
      <td className="num">{fmt(r.claimedFromLedger)}</td>
      <td className="num">{fmt(r.notInLedger)}</td>
    </tr>
  );

  return (
    <>
      <div className="grid gap-3 grid-cols-[repeat(auto-fit,minmax(190px,1fr))]">
        <Stat label="Ledger input VAT" value={fmt(t.total.amount)} sub={`${t.total.count} invoices`} />
        <Stat label="Claimed" value={fmt(t.claimed.amount)} sub={`${t.claimed.count} invoices`} />
        <Stat label="Not claimed" value={fmt(t.notClaimed.amount)} sub={`${t.notClaimed.count} invoices`} />
        <Stat
          label="Unclaimed, original held"
          value={fmt(t.originalHeld.amount)}
          sub={`${t.originalHeld.count} ready to claim`}
        />
      </div>

      <div className="panel">
        <h2 className="text-[15px] font-semibold m-0">Month-wise summary by posting date</h2>
        <div className="scroll">
          <table className="tbl">
            <thead>
              <tr>
                <th>Month</th>
                <th className="num">Invoices</th>
                <th className="num">Total input VAT</th>
                <th className="num">Claimed inv.</th>
                <th className="num">Claimed amount</th>
                <th className="num">Unclaimed inv.</th>
                <th className="num">Unclaimed amount</th>
                <th className="num">Original held</th>
              </tr>
            </thead>
            <tbody>
              {mw.rows.map((r) => (
                <MonthTr key={r.month} r={r} />
              ))}
              <MonthTr r={mw.total} total />
            </tbody>
          </table>
        </div>
      </div>

      <div className="panel">
        <h2 className="text-[15px] font-semibold m-0">VAT return against ledger</h2>
        <div className="note">
          VAT return is the input schedule total for the return month. Claimed from ledger is the ledger value of
          invoices matched to that month’s schedule.
        </div>
        <div className="scroll">
          <table className="tbl">
            <thead>
              <tr>
                <th>Return month</th>
                <th className="num">Schedule lines</th>
                <th className="num">VAT return (schedule)</th>
                <th className="num">Local purchases tax per return</th>
                <th className="num">Ledger balance posted</th>
                <th className="num">Claimed from ledger</th>
                <th className="num">Schedule not in ledger</th>
              </tr>
            </thead>
            <tbody>
              {rv.rows.map((r) => (
                <ReturnTr key={r.month} r={r} />
              ))}
              <ReturnTr r={rv.total} total />
            </tbody>
          </table>
        </div>
      </div>

      <div className="panel">
        <h2 className="text-[15px] font-semibold m-0">Posting month by claimed month</h2>
        <div className="scroll">
          <table className="tbl">
            <thead>
              <tr>
                <th>Posting month</th>
                {mx.columns.map((c) => (
                  <th key={c} className="num">
                    Claimed {mShort(c)}
                  </th>
                ))}
                <th className="num">Not claimed</th>
                <th className="num">Total</th>
              </tr>
            </thead>
            <tbody>
              {[...mx.rows, mx.total].map((r, i) => {
                const total = i === mx.rows.length;
                return (
                  <tr key={r.month} className={total ? "total" : undefined}>
                    <td>{total ? "Total" : mLabel(r.month)}</td>
                    {mx.columns.map((c) => (
                      <td key={c} className="num">
                        {r.byClaimMonth[c] || total ? fmt(r.byClaimMonth[c]) : ""}
                      </td>
                    ))}
                    <td className="num">{fmt(r.notClaimed)}</td>
                    <td className="num">{fmt(r.total)}</td>
                  </tr>
                );
              })}
              <tr className="bg-warn-soft">
                <td title="VAT return (schedule) of the month less the ledger claimed in it. Click an amount for the breakdown.">
                  In VAT return, not claimed from ledger
                </td>
                {mx.columns.map((c) => {
                  const d = recon[c].diff;
                  return (
                    <td key={c} className="num">
                      {Math.abs(d) >= 0.005 ? (
                        <button type="button" className="underline decoration-dotted font-mono" title="Show the breakdown" onClick={() => setOpenRecon(recon[c])}>
                          {fmt(d)}
                        </button>
                      ) : (
                        fmt(0)
                      )}
                    </td>
                  );
                })}
                <td></td>
                <td className="num">{fmt(reconTotal)}</td>
              </tr>
              <tr className="total">
                <td>VAT return (schedule)</td>
                {mx.columns.map((c) => (
                  <td key={c} className="num">
                    {fmt(recon[c].scheduleVat)}
                  </td>
                ))}
                <td></td>
                <td className="num">{fmt(mx.columns.reduce((t, c) => t + recon[c].scheduleVat, 0))}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <div className="note">
          Total is the ledger claimed in each month. The amber line is the rest of that month’s VAT return (schedule), so the last line agrees
          with VAT return (schedule) above. Click an amount for the invoices behind it.
        </div>
      </div>
      {openRecon && <ReconDialog r={openRecon} onClose={() => setOpenRecon(null)} />}
    </>
  );
}

const KINDS: ReconKind[] = ["notInLedger", "otherMonth", "outsideYear", "notInSchedule", "amountDiff"];

/** Breakdown of a return month's VAT return (schedule) not claimed from the ledger, by document number. */
function ReconDialog({ r, onClose }: { r: ClaimRecon; onClose: () => void }) {
  const [only, setOnly] = useState<ReconKind | null>(null);
  const groups = KINDS.map((k) => ({ k, items: r.items.filter((x) => x.kind === k) })).filter((g) => g.items.length);
  const shown = groups.filter((g) => !only || g.k === only);
  return (
    <Modal title={`In VAT return, not claimed from ledger · ${mLabel(r.month)}`} onClose={onClose} wide>
      <div className="scroll">
        <table className="tbl">
          <tbody>
            <tr>
              <td>VAT return (schedule)</td>
              <td className="num">{fmt(r.scheduleVat)}</td>
            </tr>
            <tr>
              <td>Less: claimed from ledger (invoices posted this tax year)</td>
              <td className="num">{fmt(-r.ledgerClaimed)}</td>
            </tr>
            {groups.map((g) => (
              <tr key={g.k} className={only === g.k ? "bg-warn-soft" : undefined}>
                <td className="pl-6">
                  <button type="button" className="underline decoration-dotted text-left" onClick={() => setOnly(only === g.k ? null : g.k)}>
                    {RECON_LABEL[g.k]}
                  </button>{" "}
                  <span className="text-muted">({g.items.length})</span>
                </td>
                <td className="num">{fmt(g.items.reduce((t, x) => t + x.diff, 0))}</td>
              </tr>
            ))}
            <tr className="total">
              <td>Difference</td>
              <td className="num">{fmt(r.diff)}</td>
            </tr>
          </tbody>
        </table>
      </div>
      {only && (
        <div className="note">
          Showing only “{RECON_LABEL[only]}”.{" "}
          <button type="button" className="underline" onClick={() => setOnly(null)}>
            Show all
          </button>
        </div>
      )}
      <div className="scroll">
        <table className="tbl">
          <thead>
            <tr>
              <th>Tax invoice no.</th>
              <th>Supplier</th>
              <th className="num">VAT return (schedule)</th>
              <th className="num">Claimed from ledger</th>
              <th className="num">Difference</th>
              <th>Ledger invoice / note</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((g) => (
              <Group key={g.k} label={RECON_LABEL[g.k]} items={g.items} />
            ))}
          </tbody>
        </table>
      </div>
    </Modal>
  );
}

function Group({ label, items }: { label: string; items: ClaimRecon["items"] }) {
  return (
    <>
      <tr>
        <td colSpan={6} className="font-semibold bg-warn-soft">
          {label} ({items.length})
        </td>
      </tr>
      {items.map((x, i) => (
        <tr key={label + i}>
          <td className="font-mono">{x.docNo || "—"}</td>
          <td className="whitespace-normal">{x.supplier}</td>
          <td className="num">{x.lines.length ? fmt(x.scheduleVat) : ""}</td>
          <td className="num">{x.ledgerAmount ? fmt(x.ledgerAmount) : ""}</td>
          <td className="num">{fmt(x.diff)}</td>
          <td className="whitespace-normal text-[12px] text-muted">{x.note}</td>
        </tr>
      ))}
      <tr className="total">
        <td colSpan={4}>Subtotal</td>
        <td className="num">{fmt(items.reduce((t, x) => t + x.diff, 0))}</td>
        <td></td>
      </tr>
    </>
  );
}
