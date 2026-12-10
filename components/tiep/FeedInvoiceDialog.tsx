"use client";

import { useMemo, useState } from "react";
import { useApp } from "../AppShell";
import { Modal } from "./ui";
import { saveCusdocRead } from "@/lib/tiep/actions";
import type { FeedInvoiceRead } from "@/lib/tiep/feedInvoice";
import { readStatus } from "@/lib/tiep/invoiceRead";
import { FEED_TYPES, HNF, MFF, fk, fmKey, lineKg, normItem, type Cusdoc, type CusdocLine, type FeedMap } from "@/lib/tiep/model";

export interface FeedInvoiceTarget {
  cusdec: string;
  year: number | null;
  /** Import lines of the CusDec: "cusdec|invoice|item". */
  regKeys: string[];
  hs: string;
  /** Register quantity of the CusDec and its unit, to check the invoice against. */
  regQty: number;
  uom: string;
}

const isFeed = (v: string) => (FEED_TYPES as readonly string[]).includes(v);
const f0 = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: n % 1 ? 2 : 0 });

/**
 * The fish feed lines read off a supplier's commercial invoice, to check before they are kept under the CusDec:
 * quantity and value per line, and the sub group from the fish feed item map. Items not on the map are flagged;
 * the sub group chosen for them here is saved to the item map, so the next invoice maps them by itself.
 */
export default function FeedInvoiceDialog({
  target,
  read,
  file,
  existing,
  feedmap,
  onClose,
  onSaved,
}: {
  target: FeedInvoiceTarget;
  read: FeedInvoiceRead;
  file: { path: string; name: string };
  existing: Cusdoc | null;
  feedmap: FeedMap[];
  onClose: () => void;
  onSaved: () => void | Promise<void>;
}) {
  const { supabase, company, user, flash } = useApp();
  const supplier = read.supplier || existing?.supplier || "";
  const mapOf = useMemo(() => new Map(feedmap.map((f) => [f.key, fk(f.sg)])), [feedmap]);
  const mapped = (product: string) => {
    const v = mapOf.get(fmKey(supplier, normItem(product))) ?? "";
    return isFeed(v) ? v : "";
  };
  const [lines, setLines] = useState(() => read.lines.map((l) => ({ ...l, pick: "", valueText: l.value ? String(l.value) : "" })));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const missing = lines.filter((l) => !mapped(l.product));
  const unpicked = missing.filter((l) => !l.pick);
  const valued = lines.filter((l) => Number(l.valueText) > 0);
  const bySg = (key: "kg" | "val") => {
    const m: Record<string, number> = {};
    for (const l of lines) {
      const sg = mapped(l.product) || l.pick;
      if (!sg) continue;
      m[sg] = (m[sg] ?? 0) + (key === "kg" ? lineKg(l) : Number(l.valueText) || 0);
    }
    return m;
  };
  const kg = bySg("kg");
  const both = !!kg[MFF] && !!kg[HNF];
  const totKg = (kg[MFF] ?? 0) + (kg[HNF] ?? 0);

  const set = (i: number, patch: Partial<(typeof lines)[number]>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));

  async function save() {
    if (!company) return;
    setBusy(true);
    setErr(null);
    try {
      // New items to the fish feed item map, with the sub group chosen here.
      const add = new Map<string, { company_id: string; key: string; item: string; supplier: string; sg: string; src: string; updated_at: string; updated_by: string }>();
      for (const l of missing) {
        if (!l.pick) continue;
        const item = normItem(l.product);
        const key = fmKey(supplier, item);
        add.set(key, { company_id: company.id, key, item, supplier, sg: l.pick, src: `invoice ${read.invNo || file.name}`, updated_at: new Date().toISOString(), updated_by: user.id });
      }
      if (add.size) {
        const { error } = await supabase.from("tiep_feedmap").upsert([...add.values()], { onConflict: "company_id,key" });
        if (error) throw new Error("Could not save to the item map: " + error.message);
      }
      const out: CusdocLine[] = lines.map((l) => {
        const o: CusdocLine = { product: l.product, qty: l.qty, unit: l.unit };
        const v = Number(l.valueText);
        if (v > 0) o.value = v;
        if (l.note && !(l.pick && /Not on the item map/.test(l.note))) o.note = l.note.replace(/^Not on the item map yet;?\s*/, "") || undefined;
        if (!o.note) delete o.note;
        return o;
      });
      const totalKg = +out.reduce((a, l) => a + (l.unit === "kg" ? l.qty : 0), 0).toFixed(3);
      const known = lines.filter((l) => mapped(l.product) || l.pick).length;
      const st = readStatus({ lines: out, totalKg, invoiceKg: read.invoiceKg, known }, { fileName: file.name, regQty: target.regQty, uom: target.uom });
      await saveCusdocRead(
        supabase,
        company.id,
        user.id,
        existing,
        { cusdec: target.cusdec, year: target.year, regKeys: target.regKeys, supplier, hs: target.hs, invNo: read.invNo },
        { lines: out, totalKg, ...st },
        file,
      );
      flash(
        `Invoice lines kept under ${target.cusdec}` +
          (add.size ? `; ${add.size} item${add.size === 1 ? "" : "s"} added to the fish feed item map` : "") +
          (unpicked.length ? `; ${unpicked.length} still not mapped` : "") +
          ".",
        unpicked.length > 0,
      );
      await onSaved();
      onClose();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
    setBusy(false);
  }

  return (
    <Modal
      title={`Commercial invoice · ${target.cusdec}${target.year ? " (" + target.year + ")" : ""}`}
      onClose={onClose}
      wide
      footer={
        <>
          <button className="btn" type="button" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button className="btn btn-primary" type="button" onClick={() => void save()} disabled={busy || !lines.length}>
            {busy ? "Saving…" : "Save lines"}
          </button>
        </>
      }
    >
      <div className="text-[13px] mb-2">
        <b>{supplier || "Supplier not read"}</b>
        {read.invNo && <> · Invoice <b>{read.invNo}</b></>} · {file.name}
      </div>
      {!lines.length ? (
        <div className="msg msg-err">
          No fish feed lines could be read from this file. If it is a fish feed invoice, attach it in TIEP › Import
          Register and enter the lines there.
        </div>
      ) : (
        <>
          {missing.length > 0 && (
            <div className="msg msg-err mb-2" role="alert">
              {missing.length} item{missing.length === 1 ? " is" : "s are"} not on the fish feed item map:{" "}
              {missing.map((l) => normItem(l.product)).join(", ")}. Choose the sub group below; it is saved to Settings › Fish
              feed item mapping and used for every later invoice.
            </div>
          )}
          <div className="scroll">
            <table className="tbl">
              <thead>
                <tr>
                  <th>Product on invoice</th>
                  <th className="num">Quantity</th>
                  <th>Unit</th>
                  <th className="num">Value (invoice currency)</th>
                  <th>Sub group</th>
                  <th>Note</th>
                </tr>
              </thead>
              <tbody>
                {lines.map((l, i) => {
                  const m = mapped(l.product);
                  return (
                    <tr key={i} className={!m && !l.pick ? "bg-bad-soft" : undefined}>
                      <td className="whitespace-normal">{l.product}</td>
                      <td className="num">{f0(l.qty)}</td>
                      <td>{l.unit}</td>
                      <td className="num">
                        <input
                          className="control py-0.5 w-[120px] text-right"
                          inputMode="decimal"
                          value={l.valueText}
                          aria-label={`Value of ${l.product}`}
                          onChange={(e) => set(i, { valueText: e.target.value.replace(/[^\d.]/g, "") })}
                        />
                      </td>
                      <td>
                        {m ? (
                          <span title="From the fish feed item map">{m}</span>
                        ) : (
                          <select
                            className="control py-0.5 text-[12.5px]"
                            value={l.pick}
                            aria-label={`Sub group of ${l.product}`}
                            onChange={(e) => set(i, { pick: e.target.value })}
                          >
                            <option value="">Choose (adds to item map)…</option>
                            {FEED_TYPES.map((t) => (
                              <option key={t}>{t}</option>
                            ))}
                          </select>
                        )}
                      </td>
                      <td className="whitespace-normal text-muted">{l.note ?? ""}</td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr>
                  <td>
                    <b>Total</b>
                  </td>
                  <td className="num">
                    <b>{f0(read.totalKg)}</b>
                  </td>
                  <td>kg</td>
                  <td className="num">
                    <b>{valued.length ? f0(valued.reduce((a, l) => a + Number(l.valueText), 0)) : "—"}</b>
                  </td>
                  <td colSpan={2} className="text-muted">
                    Register: {f0(target.regQty)} {target.uom}
                    {read.invoiceKg ? ` · invoice net weight ${f0(read.invoiceKg)} kg` : ""}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
          {both && (
            <div className="text-[12.5px] text-good mt-2">
              Both sub groups on one CusDec: its import line{target.regKeys.length === 1 ? " is" : "s are"} split into a Marine Fish
              Feed part ({f0(kg[MFF])} kg) and a Hatchery and Nursery Feed part ({f0(kg[HNF])} kg) in TIEP › Import Register and
              By Customs Entry, with the duty shared by quantity: Marine {((kg[MFF] / totKg) * 100).toFixed(1)}%, Hatchery and Nursery{" "}
              {((kg[HNF] / totKg) * 100).toFixed(1)}%.
            </div>
          )}
        </>
      )}
      {err && <div className="msg msg-err mt-2">{err}</div>}
    </Modal>
  );
}
