"use client";

import { Fragment, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useApp } from "../AppShell";
import { useTiep } from "./TiepProvider";
import MudDialog, { subjectOfGroup, subjectOfInvoice } from "./MudDialog";
import { fdate, hsD, normP, pkHeadings, pkLabel, stdFor, stdShort, type Standard } from "@/lib/tiep/model";
import { calcInvoice, invoiceRows, lineKey, mudCompute, stdOf, type InvoiceExt, type PkLine } from "@/lib/tiep/invoices";
import { saveInvoiceExt } from "@/lib/tiep/actions";

const fx = (v: number, d: number) => (isFinite(v) ? v.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d }) : "–");
const fq = (v: number) => (v ? fx(v, Math.abs(v) < 10 ? 2 : 0) : "–");

/**
 * TIEP › Exports Register › Export consumption of one invoice, laid out like the Export Consumption sheet:
 * 1 export items (TIEP item and packing heading changeable for this invoice), 2 raw materials and 3 packing
 * materials (ticked = taken to the MUD form), 4 packing by material, 5 packing by HS code. Save keeps the choices
 * on the invoice; MUD form opens the MUD (FIFO import entries) with what is ticked.
 */
export default function ExportConsumptionView({ id }: { id: string }) {
  const { supabase, company, user, flash } = useApp();
  const { invoices, groups, standards, skus, productMap, perm, reload, loading } = useTiep();
  const v = invoices.find((x) => x.inv.id === id);

  const [tov, setTov] = useState<Record<string, string>>({});
  const [pov, setPov] = useState<Record<string, string>>({});
  /** Yield used on this invoice instead of the standard's (TIEP item → yield), as kept on the invoice. */
  const [yov, setYov] = useState<Record<string, number>>({});
  const [excl, setExcl] = useState<Set<string>>(new Set());
  const [stdId, setStdId] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [mudOpen, setMudOpen] = useState(false);
  const [showRm, setShowRm] = useState(false);   // table 1: every raw material of the standard, per line
  const [loadedFor, setLoadedFor] = useState<string | null>(null);

  // Start from what is saved on the invoice (again after a save, once the register has reloaded).
  useEffect(() => {
    if (!v || (loadedFor === v.inv.id && dirty)) return;
    setTov({ ...(v.ext?.tov ?? {}) });
    setPov({ ...(v.ext?.pov ?? {}) });
    setYov({ ...(v.ext?.yov ?? {}) });
    setExcl(new Set(v.ext?.cons_x ?? []));
    setStdId(v.ext?.std_id ?? null);
    setLoadedFor(v.inv.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [v?.inv.id, v?.ext]);

  const ext = useMemo(
    () => (v ? ({ ...(v.ext ?? {}), tov, pov, cons_x: [...excl], std_id: stdId } as InvoiceExt) : null),
    [v, tov, pov, excl, stdId],
  );
  const calc = useMemo(
    () =>
      v && ext
        ? calcInvoice(invoiceRows(v.inv, v.lines, ext), v.inv.invoice_date, { standards, skus, productMap, yov, tov, stdId })
        : null,
    [v, ext, standards, skus, productMap, yov, tov, stdId],
  );
  const st = calc ? (calc.std ?? stdFor(standards, v?.inv.invoice_date ?? null)) : null;
  const M = useMemo(
    () => (calc ? mudCompute(calc, st, Number(v?.ext?.pl?.totBoxes ?? 0), standards, [...excl].filter((x) => x.startsWith("rm:"))) : null),
    [calc, st, v, standards, excl],
  );

  if (!v || !calc || !M)
    return (
      <div className="panel note">
        {loading ? "Loading the invoice…" : "Invoice not found."}{" "}
        <Link href="/tiep/exports" className="underline">
          Back to the Exports Register
        </Link>
      </div>
    );

  const group = v.group ? groups.find((g) => g.mud.id === v.group!.id) : undefined;
  const mudSaved = !!v.mud && v.mud.status !== "draft";
  const editable = perm.exports.edit && v.status !== "void" && !v.group && !mudSaved && !v.ext?.cancelled_via;
  const why = v.status === "void" ? "reversed by credit memo" : v.group ? `in group ${v.group.group_name}` : mudSaved ? "its MUD is saved" : v.ext?.cancelled_via ? "cancelled in the TIEP logbook" : "";
  const stOfLine = (sid: string): Standard | null => standards.find((x) => x.id === sid) ?? st;
  const fcr = M.fcr;

  const touch = () => setDirty(true);
  function setTiep(lk: string, mapped: string, val: string) {
    setTov((t) => {
      const n = { ...t };
      if (!val || normP(val) === normP(mapped)) delete n[lk];
      else n[lk] = val;
      return n;
    });
    touch();
  }
  /** Back to the standard's yield for a TIEP item on this invoice. */
  function resetYield(prod: string) {
    setYov((y) => {
      const n = { ...y };
      delete n[prod];
      return n;
    });
    touch();
  }
  function setPack(lk: string, mapped: string, val: string) {
    setPov((p) => {
      const n = { ...p };
      if (val === mapped) delete n[lk];
      else n[lk] = val;
      return n;
    });
    // The ticks of the old heading's materials no longer apply.
    setExcl((s) => new Set([...s].filter((x) => !x.startsWith(`pk:${lk}#`))));
    touch();
  }
  function tick(keys: string[], on: boolean) {
    setExcl((s) => {
      const n = new Set(s);
      for (const k of keys) {
        if (on) n.delete(k);
        else n.add(k);
      }
      return n;
    });
    touch();
  }
  function changeStd(val: string) {
    setStdId(val || null);
    // Packing headings are numbered per standard: choices made under the old one are cleared.
    setPov({});
    setExcl((s) => new Set([...s].filter((x) => !x.startsWith("pk:"))));
    touch();
  }

  async function save(): Promise<boolean> {
    if (!company) return false;
    setBusy(true);
    try {
      await saveInvoiceExt(supabase, company.id, user.id, v!.inv.id, {
        tov: Object.keys(tov).length ? tov : null,
        pov: Object.keys(pov).length ? pov : null,
        yov: Object.keys(yov).length ? yov : null,
        cons_x: excl.size ? [...excl] : null,
        std_id: stdId,
      });
      setDirty(false);
      flash(`Export consumption of ${v!.inv.invoice_no} saved.`);
      await reload();
      return true;
    } catch (e) {
      flash("Could not save: " + (e as Error).message, true);
      return false;
    } finally {
      setBusy(false);
    }
  }
  function discard() {
    setDirty(false);
    setTov({ ...(v!.ext?.tov ?? {}) });
    setPov({ ...(v!.ext?.pov ?? {}) });
    setYov({ ...(v!.ext?.yov ?? {}) });
    setExcl(new Set(v!.ext?.cons_x ?? []));
    setStdId(v!.ext?.std_id ?? null);
  }
  async function openMud() {
    if (dirty) {
      if (!window.confirm("Save the changes on this page first? The MUD form uses what is saved.")) return;
      if (!(await save())) return;
    }
    setMudOpen(true);
  }

  // Tables 4 and 5: ticked packing by material and by HS code.
  const pkOn = M.pkLines.filter((p) => p.on && p.perKg > 0);
  const byMat = new Map<string, { material: string; size: string; hs: string; qty: number }>();
  for (const p of pkOn) {
    const k = `${normP(p.material)}|${normP(p.size)}|${hsD(p.hs)}`;
    const e = byMat.get(k) ?? { material: p.material, size: p.size, hs: p.hs, qty: 0 };
    e.qty += p.qty;
    byMat.set(k, e);
  }
  const pkClaims = M.claims.filter((c) => c.basis === "packing");
  const pkByLine = new Map<number, PkLine[]>();
  for (const p of M.pkLines) pkByLine.set(p.n, [...(pkByLine.get(p.n) ?? []), p]);
  const okLines = calc.lines.filter((l) => l.status === "OK");
  const noHeading = okLines.filter((l) => !pkByLine.has(l.n));
  const rmTicks = M.rm.map((r) => r.key);
  const pkTicks = M.pkLines.filter((p) => !p.lid).map((p) => p.key);
  const allOn = (keys: string[]) => keys.every((k) => !excl.has(k));
  const totRm = calc.lines.reduce((a, l) => a + (l.status === "OK" ? l.raw * fcr : 0), 0);
  // a raw material for one line: whole fish × its rate (per box: the line's boxes); the lines add up to table 2
  const rmOfLine = (r: (typeof M.rm)[number], l: (typeof calc.lines)[number]) =>
    l.status !== "OK" ? 0 : r.basis === "boxes" ? l.boxes : (l.raw * r.per1000) / 1000;
  const rmCols = showRm ? M.rm : [];

  const ratio = (per1000: number, uom: string) => {
    const r = per1000 / 1000;
    if (!(r > 0)) return "";
    return r >= 1 ? `${fx(r, 2)} ${uom} / 1 kg fish` : `1 ${uom} / ${fx(1 / r, 1 / r < 100 ? 2 : 0)} kg fish`;
  };

  return (
    <>
      <div className="panel">
        <div className="bar">
          <div>
            <h2 className="text-[15px] font-semibold m-0">Export consumption · {v.inv.invoice_no}</h2>
            <div className="note">
              {v.inv.invoice_date ? fdate(v.inv.invoice_date) : "No invoice date"} · {(v.ext?.pl?.consignee as string) || v.inv.customer || ""}
              {v.exportE ? ` · E ${v.exportE}` : ""}
            </div>
          </div>
          <label className="field">
            TIEP period
            {editable ? (
              <select className="control" value={stdId ?? ""} onChange={(e) => changeStd(e.target.value)}>
                <option value="">
                  By date{stdOf(standards, v.inv.invoice_date) ? ` (${stdShort(stdOf(standards, v.inv.invoice_date)!)})` : " (none)"}
                </option>
                {standards.map((x) => (
                  <option key={x.id} value={x.id}>
                    {stdShort(x)}
                  </option>
                ))}
              </select>
            ) : (
              <span className="control">{st ? stdShort(st) : "none"}</span>
            )}
          </label>
          <span className="flex-1" />
          <Link href="/tiep/exports" className="btn no-underline">
            Back to register
          </Link>
          {editable && (
            <>
              <button className="btn" type="button" disabled={!dirty || busy} onClick={discard}>
                Discard changes
              </button>
              <button className="btn btn-primary" type="button" disabled={!dirty || busy} onClick={() => void save()}>
                Save
              </button>
            </>
          )}
          <button className="btn btn-primary" type="button" disabled={busy || (!okLines.length && !group)} onClick={() => void openMud()} title="The MUD form: import entries on FIFO basis">
            {mudSaved || v.status === "cancelled" ? "View MUD" : group ? "Group MUD" : "MUD form"}
          </button>
        </div>
        {!editable && why && <div className="msg msg-warn">Read only: {why}.{v.group ? " The group MUD takes every line of its invoices." : ""}</div>}
        {dirty && <div className="msg msg-warn">Changes not saved yet. Save keeps them on this invoice; the item master is not changed.</div>}
        <p className="note m-0">
          TIEP item and packing heading come from Settings › System items & mapping; change them here for this invoice only.
          Ticked lines of tables 2 and 3 are taken to the MUD form (all are ticked to start with). Packing is claimed
          per packing heading: pieces per kg of its conversion × export kg, totalled per HS code (table 5).
        </p>
      </div>

      {/* 1. Export items */}
      <div className="panel">
        <div className="bar">
          <h3 className="text-[14px] font-semibold m-0">1. Export items (as per invoice)</h3>
          <span className="flex-1" />
          {M.rm.length > 0 && (
            <button className="btn py-0.5" type="button" aria-expanded={showRm} onClick={() => setShowRm((v) => !v)} title="Every raw material of the standard for each line, with totals (as table 2)">
              {showRm ? "▾ Hide full raw material list" : `▸ Show full raw material list (${M.rm.length})`}
            </button>
          )}
        </div>
        <div className="scroll">
          <table className="tbl">
            <thead>
              <tr>
                <th className="num">Line</th>
                <th>Export item (invoice description)</th>
                <th className="num">Quantity (kg)</th>
                <th>TIEP item</th>
                <th className="num">TIEP item #</th>
                <th className="num">Yield</th>
                <th className="num">Quantity in whole (kg)</th>
                <th className="num">Conversion ratio (feed kg per kg fish)</th>
                <th className="num">Raw materials utilized (kg)</th>
                {rmCols.map((r) => (
                  <th key={r.key} className={"num bg-accent-soft/40" + (r.on ? "" : " text-muted")} title={r.on ? undefined : "Not ticked for the MUD (table 2)"}>
                    {r.label} ({r.uom})
                  </th>
                ))}
                <th>Packing heading</th>
                <th>Check</th>
              </tr>
            </thead>
            <tbody>
              {calc.lines.map((l) => {
                const lk = lineKey(l.code, l.desc);
                const ls = stOfLine(l.std);
                const yi = ls ? ls.yields.findIndex((y) => normP(y.product) === normP(l.tiep)) : -1;
                const hs = pkHeadings(ls);
                const fish = l.status !== "Excluded";
                return (
                  <tr key={l.n} className={fish ? undefined : "text-muted"}>
                    <td className="num">{l.n}</td>
                    <td className="whitespace-normal min-w-[260px]">
                      {l.desc}
                      {l.code && <div className="text-[11px] text-muted font-mono">{l.code}</div>}
                    </td>
                    <td className="num">{fx(l.qty, 2)}</td>
                    <td>
                      {editable && fish && ls ? (
                        <>
                          <select className="control max-w-[220px]" value={l.tiep} onChange={(e) => setTiep(lk, l.tiepMapped, e.target.value)}>
                            {!l.tiep && <option value="">— not mapped —</option>}
                            {l.tiep && yi < 0 && <option value={l.tiep}>{l.tiep} (not in {stdShort(ls)})</option>}
                            {ls.yields.map((y, i) => (
                              <option key={y.product} value={y.product}>
                                {i + 1}. {y.product}
                              </option>
                            ))}
                          </select>
                          {l.tov && <div className="text-[11px] text-warn">this invoice · mapped {l.tiepMapped || "—"}</div>}
                        </>
                      ) : (
                        l.tiep || <span className="text-muted">—</span>
                      )}
                    </td>
                    <td className="num">{yi >= 0 ? yi + 1 : ""}</td>
                    <td className="num">
                      {l.yield ? `${Math.round(l.yield * 100)}%` : ""}
                      {l.yov && l.yieldStd != null && (
                        <div className="text-[11px] text-warn whitespace-nowrap" title="Yield kept on this invoice (set on the MUD, or brought over from the old TIEP app) instead of the standard's">
                          this invoice · standard {Math.round(l.yieldStd * 100)}%
                          {editable && (
                            <button type="button" className="underline ml-1" onClick={() => resetYield(l.tiep)}>
                              use standard
                            </button>
                          )}
                        </div>
                      )}
                    </td>
                    <td className="num">{l.raw ? fx(l.raw, 2) : ""}</td>
                    <td className="num">{l.status === "OK" ? fx(fcr, 2) : ""}</td>
                    <td className="num">{l.status === "OK" ? fx(l.raw * fcr, 2) : ""}</td>
                    {rmCols.map((r) => (
                      <td key={r.key} className={"num bg-accent-soft/40" + (r.on ? "" : " text-muted")}>
                        {l.status === "OK" ? fq(rmOfLine(r, l)) : ""}
                      </td>
                    ))}
                    <td className="whitespace-normal min-w-[240px]">
                      {!fish ? (
                        ""
                      ) : editable && hs.length ? (
                        <>
                          <select className="control max-w-[320px]" value={l.pack} title={hs.find((h) => h.no === l.pack)?.label} onChange={(e) => setPack(lk, l.packMapped, e.target.value)}>
                            <option value="">— none (local packing) —</option>
                            {l.pack && !hs.some((h) => h.no === l.pack) && <option value={l.pack}>{l.pack} (not in P01)</option>}
                            {hs.some((h) => normP(h.product) === normP(l.tiep)) && (
                              <optgroup label={`For ${l.tiep}`}>
                                {hs.filter((h) => normP(h.product) === normP(l.tiep)).map((h) => (
                                  <option key={h.no} value={h.no}>
                                    {h.label}
                                  </option>
                                ))}
                              </optgroup>
                            )}
                            <optgroup label="All headings">
                              {hs.filter((h) => normP(h.product) !== normP(l.tiep)).map((h) => (
                                <option key={h.no} value={h.no}>
                                  {h.label}
                                </option>
                              ))}
                            </optgroup>
                          </select>
                          {l.pov && <div className="text-[11px] text-warn">this invoice · item master {l.packMapped ? `#${l.packMapped}` : "none"}</div>}
                        </>
                      ) : (
                        hs.find((h) => h.no === l.pack)?.label || <span className="text-muted">{hs.length ? "none" : `No P01 in ${ls ? stdShort(ls) : "standard"}`}</span>
                      )}
                    </td>
                    <td>
                      {l.status === "OK" ? (
                        <span className="chip chip-done">OK</span>
                      ) : l.status === "Excluded" ? (
                        <span className="chip">Not fish</span>
                      ) : (
                        <span className="chip chip-bad">{l.status}</span>
                      )}
                    </td>
                  </tr>
                );
              })}
              <tr className="total">
                <td></td>
                <td>Total</td>
                <td className="num">{fx(M.qty, 2)}</td>
                <td colSpan={3}></td>
                <td className="num">{fx(M.whole, 2)}</td>
                <td></td>
                <td className="num">{fx(totRm, 2)}</td>
                {rmCols.map((r) => (
                  <td key={r.key} className={"num bg-accent-soft/40" + (r.on ? "" : " text-muted")}>
                    {fq(r.exact)}
                  </td>
                ))}
                <td colSpan={2}></td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      {/* 2. Raw materials */}
      <div className="panel">
        <div className="bar">
          <h3 className="text-[14px] font-semibold m-0">2. Raw material requirement (calculated on whole fish)</h3>
          <span className="note pb-0.5">Whole fish: {fx(M.whole, 2)} kg</span>
          <span className="flex-1" />
          {editable && M.rm.length > 0 && (
            <button className="btn py-0.5" type="button" onClick={() => tick(rmTicks, !allOn(rmTicks))}>
              {allOn(rmTicks) ? "Untick all" : "Tick all"}
            </button>
          )}
        </div>
        <div className="scroll">
          <table className="tbl">
            <thead>
              <tr>
                <th title="Ticked: taken to the MUD form">MUD</th>
                <th className="num">#</th>
                <th>Item description</th>
                <th>Conversion ratio</th>
                <th>HS code</th>
                <th className="num">Quantity usage</th>
                <th>UOM</th>
                <th>Register group</th>
                <th className="num">Per kg fish (rate)</th>
                <th className="num">MUD quantity</th>
              </tr>
            </thead>
            <tbody>
              {!M.rm.length && (
                <tr>
                  <td colSpan={10} className="note">
                    No raw materials: {st ? `the ${stdShort(st)} standard lists none` : "no conversion standard for this invoice"}.
                  </td>
                </tr>
              )}
              {M.rm.map((r, i) => (
                <tr key={r.key} className={r.on ? undefined : "text-muted"}>
                  <td>
                    <input type="checkbox" checked={r.on} disabled={!editable} aria-label={`Take ${r.label} to the MUD`} onChange={(e) => tick([r.key], e.target.checked)} />
                  </td>
                  <td className="num">{String(i + 1).padStart(2, "0")}</td>
                  <td className="whitespace-normal">{r.label}</td>
                  <td>{r.basis === "fish" ? ratio(r.per1000, r.uom) : "per box"}</td>
                  <td className="font-mono">{r.hs}</td>
                  <td className="num">{fq(r.exact)}</td>
                  <td>{r.uom}</td>
                  <td>{r.grp}</td>
                  <td className="num">{r.basis === "fish" ? (r.per1000 / 1000).toPrecision(4) : ""}</td>
                  <td className="num">{r.on ? fx(r.req, 0) : <span className="text-muted">not taken</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* 3. Packing per line */}
      <div className="panel">
        <div className="bar">
          <h3 className="text-[14px] font-semibold m-0">3. Packing materials for each item (calculated on export quantity)</h3>
          <span className="flex-1" />
          {editable && pkTicks.length > 0 && (
            <button className="btn py-0.5" type="button" onClick={() => tick(pkTicks, !allOn(pkTicks))}>
              {allOn(pkTicks) ? "Untick all" : "Tick all"}
            </button>
          )}
        </div>
        {!M.hasPk && <div className="msg">{st ? `The ${stdShort(st)} standard has no Annexure P01 packing.` : "No conversion standard."} No packing is claimed.</div>}
        <div className="scroll">
          <table className="tbl">
            <thead>
              <tr>
                <th title="Ticked: taken to the MUD form">MUD</th>
                <th className="num">Line</th>
                <th>Export item</th>
                <th>Packing heading</th>
                <th>Packing material</th>
                <th>Size</th>
                <th>HS code</th>
                <th>Conversion</th>
                <th className="num">Pieces per kg</th>
                <th className="num">Export (sales) kg</th>
                <th className="num">Quantity required (pcs)</th>
              </tr>
            </thead>
            <tbody>
              {[...pkByLine.entries()].map(([n, ps]) => (
                <Fragment key={n}>
                  {ps.map((p, i) => (
                    <tr key={p.key} className={p.on ? undefined : "text-muted"}>
                      <td>
                        <input
                          type="checkbox"
                          checked={p.on}
                          disabled={!editable || p.lid}
                          title={p.lid ? "Lid of a two-piece carton: only the bottom is claimed" : undefined}
                          aria-label={`Take ${p.material} of line ${p.n} to the MUD`}
                          onChange={(e) => tick([p.key], e.target.checked)}
                        />
                      </td>
                      <td className="num">{i === 0 ? n : ""}</td>
                      <td className="whitespace-normal max-w-[240px]">{i === 0 ? p.desc : ""}</td>
                      <td className="whitespace-normal max-w-[260px]">{i === 0 ? p.heading : ""}</td>
                      <td className="whitespace-normal">
                        {p.material}
                        {p.lid && <span className="chip ml-1.5">lid, not claimed</span>}
                      </td>
                      <td>{p.size}</td>
                      <td className="font-mono">{p.hs}</td>
                      <td>{p.conversion}</td>
                      <td className="num">{p.perKg ? fx(p.perKg, p.perKg < 1 ? 4 : 2) : ""}</td>
                      <td className="num">{fx(p.kg, 2)}</td>
                      <td className="num">{p.on ? fx(Math.round(p.qty), 0) : <span className="text-muted">not taken</span>}</td>
                    </tr>
                  ))}
                </Fragment>
              ))}
              {noHeading.map((l) => (
                <tr key={"nh" + l.n} className="text-muted">
                  <td></td>
                  <td className="num">{l.n}</td>
                  <td className="whitespace-normal max-w-[240px]">{l.desc}</td>
                  <td colSpan={8}>No packing heading: no packing claimed for this line{l.packMapped ? "" : " (none set in the item master)"}.</td>
                </tr>
              ))}
              <tr className="total">
                <td colSpan={10}>Total pieces</td>
                <td className="num">{fx(Math.round(pkOn.reduce((a, p) => a + p.qty, 0)), 0)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      {/* 4 and 5. Packing accumulation */}
      <div className="grid gap-4 grid-cols-[repeat(auto-fit,minmax(420px,1fr))]">
        <div className="panel">
          <h3 className="text-[14px] font-semibold m-0">4. Packing accumulation by material</h3>
          <div className="scroll">
            <table className="tbl">
              <thead>
                <tr>
                  <th className="num">#</th>
                  <th>Packing material</th>
                  <th>Size</th>
                  <th>HS code</th>
                  <th className="num">Total quantity (pcs)</th>
                </tr>
              </thead>
              <tbody>
                {!byMat.size && (
                  <tr>
                    <td colSpan={5} className="note">
                      No packing taken.
                    </td>
                  </tr>
                )}
                {[...byMat.values()].map((m, i) => (
                  <tr key={i}>
                    <td className="num">{i + 1}</td>
                    <td className="whitespace-normal">{m.material}</td>
                    <td>{m.size}</td>
                    <td className="font-mono">{m.hs}</td>
                    <td className="num">{fx(Math.round(m.qty), 0)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
        <div className="panel">
          <h3 className="text-[14px] font-semibold m-0">5. Packing accumulation by HS code (claimed per HS code on the MUD)</h3>
          <div className="scroll">
            <table className="tbl">
              <thead>
                <tr>
                  <th className="num">#</th>
                  <th>HS code</th>
                  <th>Packing type</th>
                  <th className="num">Total quantity (pcs)</th>
                  <th className="num">MUD quantity</th>
                </tr>
              </thead>
              <tbody>
                {!pkClaims.length && (
                  <tr>
                    <td colSpan={5} className="note">
                      No packing claimed.
                    </td>
                  </tr>
                )}
                {pkClaims.map((c, i) => (
                  <tr key={c.hs}>
                    <td className="num">{i + 1}</td>
                    <td className="font-mono">{c.hs}</td>
                    <td>{pkLabel(c.hs).replace(/^Packing: /, "")}</td>
                    <td className="num">{fx(c.exact, 2)}</td>
                    <td className="num">{fx(c.req, 0)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {mudOpen && (group ? <MudDialog subject={subjectOfGroup(group)} onClose={() => setMudOpen(false)} /> : <MudDialog subject={subjectOfInvoice(v)} onClose={() => setMudOpen(false)} />)}
    </>
  );
}
