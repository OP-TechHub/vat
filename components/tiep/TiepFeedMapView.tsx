"use client";

import { useMemo, useState } from "react";
import { useApp } from "../AppShell";
import { useTiep } from "./TiepProvider";
import { FEED_TYPES, HNF, MFF, cdAssign, downloadCsv, fk, fmKey, lineKg, normItem, toCsv, todayISO } from "@/lib/tiep/model";

const fx = (v: number, d: number) => v.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
const entNo = (s: string) => Number(String(s).replace(/\D/g, "")) || 0;
const isFeed = (v: string) => (FEED_TYPES as readonly string[]).includes(v);
const MISSING = "Run supabase/migrations/0031_tiep_cusdocs_feedmap.sql in the Supabase SQL Editor first.";
const errText = (m: string) => (/schema cache|does not exist/i.test(m) ? MISSING : m);

interface FmItem {
  key: string;
  item: string;
  supplier: string;
  ents: Set<string>;
  kg: number;
  lines: number;
  own: number;
  onlyMap: boolean;
  sg: string;
  saved: boolean;
}

/** Settings › Fish feed item mapping: fish feed item (per supplier) → sub group. */
export default function TiepFeedMapView() {
  const { supabase, company, user, flash } = useApp();
  const { cusdocs, feedmap, lines, perm, reload, loading } = useTiep();
  const can = perm.feedmap.edit;
  const [q, setQ] = useState("");
  const [show, setShow] = useState("");
  const [busy, setBusy] = useState(false);

  const all = useMemo(() => {
    // Import lines by key, split parts folded back into the line they were split from.
    type Reg = { key: string; cusdec: string; date: string | null; item: number; qty: number; grp: string; ftype: string | null; desc: string };
    const regs = new Map<string, Reg>();
    for (const r of lines) {
      const k = r.splitOf || r.key;
      const x = regs.get(k);
      if (x) x.qty += r.qty;
      else regs.set(k, { key: k, cusdec: r.cusdec, date: r.date, item: r.item, qty: r.qty, grp: r.grp, ftype: r.splitOf ? null : r.ftype, desc: r.desc });
    }
    const map = new Map(feedmap.map((f) => [f.key, f]));
    const m = new Map<string, FmItem>();
    for (const d of cusdocs) {
      const owner: Record<number, string> = {};
      for (const [rk, ix] of Object.entries(cdAssign(d, (k) => regs.get(k)))) for (const i of ix) owner[i] = rk;
      (d.lines ?? []).forEach((l, i) => {
        const o = regs.get(owner[i]);
        if (!o || o.grp !== "Fish Feed") return;
        const item = normItem(l.product);
        if (!item) return;
        const key = fmKey(d.supplier, item);
        const e = m.get(key) ?? { key, item, supplier: d.supplier ?? "", ents: new Set<string>(), kg: 0, lines: 0, own: 0, onlyMap: false, sg: "", saved: false };
        e.ents.add(d.cusdec);
        e.kg += lineKg(l);
        e.lines++;
        if (isFeed(fk(l.sg))) e.own++;
        m.set(key, e);
      });
    }
    for (const x of feedmap)
      if (!m.has(x.key)) m.set(x.key, { key: x.key, item: x.item, supplier: x.supplier, ents: new Set(), kg: 0, lines: 0, own: 0, onlyMap: true, sg: "", saved: true });
    return [...m.values()]
      .map((e) => {
        const f = map.get(e.key);
        const sg = f ? fk(f.sg) : "";
        return { ...e, sg: isFeed(sg) ? sg : "", saved: !!f };
      })
      .sort((a, b) => a.supplier.localeCompare(b.supplier) || a.item.localeCompare(b.item, undefined, { numeric: true }));
  }, [cusdocs, feedmap, lines]);

  const text = q.trim().toLowerCase();
  const rows = all.filter(
    (e) =>
      (!show || (show === "none" ? !e.sg : e.sg === show)) &&
      (!text || `${e.item} ${e.supplier} ${[...e.ents].join(" ")}`.toLowerCase().includes(text)),
  );
  const nM = all.filter((e) => e.sg === MFF).length;
  const nH = all.filter((e) => e.sg === HNF).length;
  const unsaved = all.filter((e) => !e.saved);

  const rowOf = (e: FmItem, sg: string) => ({
    company_id: company!.id,
    key: e.key,
    item: e.item,
    supplier: e.supplier,
    sg,
    updated_at: new Date().toISOString(),
    updated_by: user.id,
  });

  async function setSg(e: FmItem, v: string) {
    if (!company) return;
    setBusy(true);
    const { error } = await supabase.from("tiep_feedmap").upsert(rowOf(e, v), { onConflict: "company_id,key" });
    setBusy(false);
    if (error) return flash("Could not save: " + errText(error.message), true);
    flash(v ? `${e.item} (${e.supplier}) mapped to ${v}.` : `${e.item} is no longer mapped.`);
    await reload();
  }

  async function saveList() {
    if (!company || !unsaved.length) return;
    setBusy(true);
    const { error } = await supabase.from("tiep_feedmap").upsert(
      unsaved.map((e) => rowOf(e, "")),
      { onConflict: "company_id,key" },
    );
    setBusy(false);
    if (error) return flash("Could not save the list: " + errText(error.message), true);
    flash(`Saved ${unsaved.length} item${unsaved.length === 1 ? "" : "s"} to the list.`);
    await reload();
  }

  function csv() {
    downloadCsv(
      `fish-feed-item-mapping-${todayISO()}.csv`,
      toCsv([
        ["Item", "Supplier", "Sub group", "Entries", "Qty on invoices (kg)", "Entry nos.", "Set per line", "Invoice lines"],
        ...all.map((e) => [
          e.item,
          e.supplier,
          e.sg || "Not mapped",
          e.ents.size,
          +e.kg.toFixed(2),
          [...e.ents].sort((a, b) => entNo(a) - entNo(b)).join(", "),
          e.own,
          e.lines,
        ]),
      ]),
    );
  }

  return (
    <div className="panel">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-[15px] font-semibold m-0">Fish feed item mapping</h2>
        <span className="flex-1" />
        {can && (
          <button className="btn" type="button" disabled={busy || !unsaved.length} onClick={() => void saveList()}>
            {unsaved.length ? `Save item list (${unsaved.length} new)` : "Item list saved"}
          </button>
        )}
        <button className="btn" type="button" disabled={!all.length} onClick={csv}>
          Download CSV
        </button>
      </div>
      <p className="note m-0">
        Every fish feed item on the supplier invoices attached under the CusDecs, by supplier. Choose <b>Marine Fish Feed</b> or{" "}
        <b>Hatchery and Nursery Feed</b> for each item: the choice applies to every invoice line with that item, sets the Sub group of those lines in
        the Import Register and splits an import line that holds both, so MUD claims draw FIFO from the right lines. A choice made on one invoice line
        in the CusDec dropdown overrides the map for that line only. New items appear here as invoices are attached.
      </p>
      <div className="bar">
        <label className="field">
          Search
          <input className="control w-[260px]" type="search" placeholder="Item, supplier or entry no." value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
        <label className="field">
          Show
          <select className="control" value={show} onChange={(e) => setShow(e.target.value)}>
            <option value="">All items</option>
            <option value="none">Not mapped</option>
            <option value={MFF}>{MFF}</option>
            <option value={HNF}>{HNF}</option>
          </select>
        </label>
        <span className="note pb-1.5">
          {all.length} items · {nM} {MFF} · {nH} {HNF} · {all.length - nM - nH} not mapped
        </span>
      </div>
      <div className="scroll max-h-[72vh]">
        <table className="tbl">
          <thead>
            <tr>
              <th>Item</th>
              <th>Supplier</th>
              <th>Sub group</th>
              <th className="num">Entries</th>
              <th className="num">Qty on invoices (kg)</th>
              <th>Entry nos.</th>
              <th className="num" title="Invoice lines with a choice of their own in the CusDec dropdown">
                Set per line
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.length ? (
              rows.map((e) => (
                <tr key={e.key} className={e.sg ? undefined : "bg-warn-soft"}>
                  <td className="whitespace-normal">
                    {e.item}
                    {e.onlyMap && <span className="text-muted text-[11px]"> (not on any invoice now)</span>}
                  </td>
                  <td>{e.supplier}</td>
                  <td>
                    {can ? (
                      <select
                        className="control max-w-[280px]"
                        value={e.sg}
                        disabled={busy}
                        aria-label={`Sub group for ${e.item}`}
                        onChange={(ev) => void setSg(e, ev.target.value)}
                      >
                        <option value="">— Not mapped —</option>
                        <option value={MFF}>{MFF}</option>
                        <option value={HNF}>{HNF}</option>
                      </select>
                    ) : (
                      e.sg || "Not mapped"
                    )}
                  </td>
                  <td className="num">{e.ents.size}</td>
                  <td className="num">{fx(e.kg, e.kg % 1 ? 2 : 0)}</td>
                  <td className="whitespace-normal text-muted text-[12px] max-w-[360px]">
                    {[...e.ents].sort((a, b) => entNo(a) - entNo(b)).join(", ")}
                  </td>
                  <td className="num">{e.own ? `${e.own} of ${e.lines}` : ""}</td>
                </tr>
              ))
            ) : (
              <tr>
                <td colSpan={7} className="note">
                  {loading ? "Loading…" : all.length ? "No item matches." : "No fish feed invoices are attached yet."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <p className="note m-0">
        Items are grouped by supplier and item name as read from the invoices (&quot;Fish feed&quot; and bag sizes left out of the name). Entries named
        only in a CusDec description, with no invoice attached, are not listed: attach their invoices to map them.
      </p>
    </div>
  );
}
