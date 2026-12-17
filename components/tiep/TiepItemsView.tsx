"use client";

import { Fragment, useMemo, useState, type ChangeEvent, type ReactNode } from "react";
import * as XLSX from "xlsx";
import { useApp } from "../AppShell";
import { useTiep } from "./TiepProvider";
import { Modal, Tiles } from "./ui";
import {
  allProducts,
  downloadCsv,
  normP,
  pkHeadingOf,
  pkHeadings,
  r4,
  SKU_NONE,
  skuTarget,
  skuUnmapped,
  skuYield,
  stdList,
  stdShort,
  toCsv,
  type PkHeading,
  type SkuItem,
  type Standard,
} from "@/lib/tiep/model";

const STATUS_LABEL: Record<SkuItem["status"], string> = { confident: "Matched", review: "To review", none: "No TIEP item" };
const fx0 = (v: number) => v.toLocaleString("en-US", { maximumFractionDigits: 0 });
const fx1 = (v: number) => v.toLocaleString("en-US", { maximumFractionDigits: 1 });
/** "2024/25" from a standard's short name or name, to find its columns in the Item Master sheet. */
const periodOf = (s: Standard) => /(\d{4})\s*[/-]\s*(\d{2})/.exec(`${s.short ?? ""} ${s.name}`);
const periodKey = (s: Standard) => {
  const m = periodOf(s);
  return m ? `${m[1]} ${m[2]}` : normP(stdShort(s));
};

/** Settings › System items & mapping (tab "sys") and Settings › TIEP items (tab "tiep"). */
export default function TiepItemsView({ tab }: { tab: "sys" | "tiep" }) {
  const { supabase, company, user, flash } = useApp();
  const { skus, standards, perm, reload, invoices } = useTiep();
  const w = (tab === "tiep" ? perm.tiepItems.edit : perm.items.edit);
  const sts = useMemo(() => stdList(standards), [standards]);
  const prods = useMemo(() => allProducts(standards), [standards]);
  const [q, setQ] = useState("");
  const [st, setSt] = useState("");
  const [tp, setTp] = useState("");
  const [recentOnly, setRecentOnly] = useState(false);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [bulkTo, setBulkTo] = useState("");
  const [edit, setEdit] = useState<SkuItem | "new" | null>(null);
  const [editTiep, setEditTiep] = useState<string | "new" | null>(null);
  const [busy, setBusy] = useState(false);
  /** Item nos. (or ids) of confirmed items opened for editing with Edit. */
  const [unlocked, setUnlocked] = useState<Set<string>>(new Set());

  const isConf = (x: SkuItem) => !!x.confirmed;   // confirmation is per line (system item row)
  const confKey = (x: SkuItem) => "i:" + x.id;
  /** A confirmed item's dropdowns stay locked until Edit is pressed. */
  const locked = (x: SkuItem) => isConf(x) && !unlocked.has(confKey(x));
  const cnt = { confident: 0, review: 0, none: 0, unmapped: 0 };
  for (const x of skus) {
    if (skuUnmapped(x)) cnt.unmapped++;
    else cnt[x.status]++;
  }
  const missing = skus.filter((x) => x.tiep && sts.some((s) => skuYield(x, s) == null)).length;
  const tieps = [...new Set(skus.flatMap((x) => sts.map((s) => skuTarget(x, s))).filter(Boolean))].sort();

  /** Export invoices of the last 12 months per system item: invoices and kg sold. */
  const recent = useMemo(() => {
    const from = new Date();
    from.setFullYear(from.getFullYear() - 1);
    const f = from.toISOString().slice(0, 10);
    const m = new Map<string, { inv: Set<string>; kg: number }>();
    for (const t of invoices) {
      if (t.inv.type !== "Export" || t.inv.void_ref || !t.inv.invoice_date || t.inv.invoice_date < f) continue;
      for (const l of t.calc.lines) {
        if (!l.sysItem) continue;
        const k = normP(l.sysItem);
        const e = m.get(k) ?? { inv: new Set<string>(), kg: 0 };
        e.inv.add(t.inv.id);
        e.kg += Number(l.qty) || 0;
        m.set(k, e);
      }
    }
    return m;
  }, [invoices]);
  const recentOf = (x: SkuItem) => recent.get(normP(x.item));

  /** Export kg per system item in each of the last three financial years (April to March, the current one last), from the
   *  export register (export invoices, voided ones left out). */
  const fys = useMemo(() => {
    const d = new Date(), y = d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1;   // start year of the current F/Y
    return [y - 2, y - 1, y].map((a) => ({ a, label: `${String(a).slice(2)}/${String(a + 1).slice(2)}`, from: `${a}-04-01`, to: `${a + 1}-03-31` }));
  }, []);
  const fyKg = useMemo(() => {
    const m = new Map<string, number[]>();
    for (const t of invoices) {
      const dt = t.inv.invoice_date;
      if (t.inv.type !== "Export" || t.inv.void_ref || !dt) continue;
      const i = fys.findIndex((f) => dt >= f.from && dt <= f.to);
      if (i < 0) continue;
      for (const l of t.calc.lines) {
        if (!l.sysItem) continue;
        const k = normP(l.sysItem);
        const e = m.get(k) ?? fys.map(() => 0);
        e[i] += Number(l.qty) || 0;
        m.set(k, e);
      }
    }
    return m;
  }, [invoices, fys]);
  const fyOf = (x: SkuItem) => fyKg.get(normP(x.item));

  /** Column sort of the system items table: key of the column and direction. Default: description A–Z. */
  const [sort, setSort] = useState<{ k: string; asc: boolean }>({ k: "item", asc: true });
  const NUMERIC = /^(fy|no|yield):/;
  const toggleSort = (k: string) =>
    setSort((p) => (p.k === k ? { k, asc: !p.asc } : { k, asc: !NUMERIC.test(k) }));   // figures start largest first
  /** The value a row is sorted by for a column key ("" = blank, sorted last). */
  const sortVal = (k: string): ((x: SkuItem) => string | number) => {
    const [kind, id] = k.split(":");
    const s = id ? sts.find((z) => String(z.id) === id) : undefined;
    switch (kind) {
      case "fy":
        return (x) => fyKg.get(normP(x.item))?.[Number(id)] || "";
      case "code":
        return (x) => x.code ?? "";
      case "item":
        return (x) => x.item;
      case "status":
        return (x) => (skuUnmapped(x) ? "Not mapped" : STATUS_LABEL[x.status]);
      case "no":
        return (x) => {
          const t = s && skuTarget(x, s);
          const i = t ? s.yields.findIndex((y) => normP(y.product) === normP(t)) : -1;
          return i >= 0 ? i + 1 : "";
        };
      case "used":
        return (x) => (s && skuTarget(x, s)) || "";
      case "pack":
        return (x) => {
          if (!s || !skuTarget(x, s)) return "";
          const key = x.pack?.[s.id] ?? "";
          return pkHeadingOf(s, key)?.label ?? key;
        };
      case "yield":
        return (x) => {
          const y = s && skuTarget(x, s) ? skuYield(x, s) : null;
          return y == null ? "" : y;
        };
      case "conf":
        return (x) => (skuUnmapped(x) ? "" : x.confirmed ? "1 Confirmed" : "2 Not confirmed");
      case "notes":
        return (x) => x.notes ?? "";
      default:
        return (x) => x.item;
    }
  };
  /** A sortable column heading. */
  const th = (k: string, children: ReactNode, className?: string, title?: string) => {
    const on = sort.k === k;
    return (
      <th
        key={k}
        className={(className ? className + " " : "") + "cursor-pointer select-none hover:text-ink"}
        title={(title ? title + ". " : "") + "Click to sort"}
        aria-sort={on ? (sort.asc ? "ascending" : "descending") : "none"}
        onClick={() => toggleSort(k)}
      >
        {children}
        <span className={"ml-1 text-[10px] " + (on ? "" : "opacity-30")}>{on ? (sort.asc ? "▲" : "▼") : "↕"}</span>
      </th>
    );
  };

  const rows = useMemo(() => {
    const s = normP(q);
    const out = skus
      .filter(
        (x) =>
          (!st ||
            (st === "conf"
              ? isConf(x)
              : st === "notconf"
                ? !skuUnmapped(x) && !isConf(x)
                : st === "unmapped"
                  ? skuUnmapped(x)
                  : !skuUnmapped(x) && x.status === st)) &&
          (!tp || (tp === "__none" ? !sts.some((s) => skuTarget(x, s)) : sts.some((s) => normP(skuTarget(x, s)) === normP(tp)))) &&
          (!recentOnly || !!recentOf(x)) &&
          (!s || normP(`${x.code ?? ""} ${x.item} ${x.tiep ?? ""}`).includes(s)),
      );
    const val = sortVal(sort.k);
    const dir = sort.asc ? 1 : -1;
    return out.sort((a, b) => {
      const va = val(a), vb = val(b);
      const ea = va === "" || va == null, eb = vb === "" || vb == null;
      if (ea || eb) return ea && eb ? a.item.localeCompare(b.item) : ea ? 1 : -1;   // blanks always last
      const c = typeof va === "number" && typeof vb === "number" ? va - vb : String(va).localeCompare(String(vb), undefined, { numeric: true, sensitivity: "base" });
      return c ? c * dir : a.item.localeCompare(b.item);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [skus, q, st, tp, recentOnly, recent, sts, sort, fyKg]);

  const stamp = () => ({ updated_at: new Date().toISOString(), updated_by: user.id });

  async function run(label: string, fn: () => PromiseLike<{ error: { message: string } | null }>[]) {
    setBusy(true);
    const results = await Promise.all(fn());
    setBusy(false);
    const err = results.find((r) => r.error)?.error;
    if (err) flash("Could not save: " + err.message, true);
    else flash(label);
    await reload();
  }

  /** Save a mapping change. Any change clears the confirmation of that line. */
  function change(x: SkuItem, patch: Record<string, unknown>, label: string) {
    if (locked(x)) return;
    const was = isConf(x);
    void run(label + (was ? " Confirmation cleared: confirm it again." : ""), () => [
      supabase.from("tiep_skumap").update({ ...patch, confirmed: false, ...stamp() }).eq("id", x.id),
    ]);
  }

  /** The item used under one standard (a product of that standard, or SKU_NONE = not claimed under it). This is what the
   *  export calculations use; it is stored for the standard itself. An item with no TIEP item yet takes the first item
   *  chosen as its TIEP item (the default for standards with no choice, and what the other TIEP screens read). */
  function setUsed(x: SkuItem, s: Standard, v: string) {
    if (!v) return;
    const alt = { ...(x.alt ?? {}), [s.id]: v };
    const patch: Record<string, unknown> = { alt };
    if (!x.tiep && v !== SKU_NONE) Object.assign(patch, { tiep: v, status: "confident" });
    change(x, patch, `${x.item}: under ${stdShort(s)} ${v === SKU_NONE ? "not claimed (no item used)" : "uses " + v}.`);
  }

  /** The Annexure P01 packing heading under one standard ("" = none). */
  function setPack(x: SkuItem, s: Standard, no: string) {
    const pack = { ...(x.pack ?? {}) };
    if (no) pack[s.id] = no;
    else delete pack[s.id];
    const h = pkHeadingOf(s, no);
    change(x, { pack }, `${x.item}: packing heading under ${stdShort(s)} ${h ? h.label : "cleared"}.`);
  }

  /** Confirmation is per line: only the row confirmed changes. Confirming locks the row again. */
  function confirm(x: SkuItem, on: boolean) {
    const docs = [x];
    setUnlocked((u) => {
      const n = new Set(u);
      n.delete(confKey(x));
      return n;
    });
    void run(`${x.code || x.item} ${on ? "confirmed" : "marked not confirmed"}${docs.length > 1 ? ` (${docs.length} descriptions)` : ""}.`, () =>
      docs.map((y) =>
        supabase
          .from("tiep_skumap")
          .update(on ? { confirmed: true, confirmed_at: new Date().toISOString(), confirmed_by: user.id, ...stamp() } : { confirmed: false, ...stamp() })
          .eq("id", y.id),
      ),
    );
  }
  const setLock = (x: SkuItem, open: boolean) =>
    setUnlocked((u) => {
      const n = new Set(u);
      if (open) n.add(confKey(x));
      else n.delete(confKey(x));
      return n;
    });

  function bulk(kind: "map" | "ok") {
    const picked = [...sel].map((id) => skus.find((x) => x.id === id)).filter(Boolean) as SkuItem[];
    if (!picked.length) return;
    if (kind === "map" && !bulkTo) return flash("Choose the item used.", true);
    const tiep = bulkTo === "__none" ? null : bulkTo;
    const open = picked.filter((x) => !locked(x));
    const skipped = picked.length - open.length;
    void run(`Updated ${open.length} item${open.length === 1 ? "" : "s"}.${skipped ? ` ${skipped} confirmed item${skipped === 1 ? "" : "s"} left as they are (press Edit on the row to change one).` : ""}`, () =>
      open
        .filter((x) => kind === "map" || x.tiep)
        .map((x) =>
          supabase
            .from("tiep_skumap")
            // the same item used under every standard: per-standard choices are cleared so all standards follow it
            .update(kind === "map" ? { tiep, alt: {}, status: tiep ? "confident" : "none", confirmed: false, ...stamp() } : { status: "confident", ...stamp() })
            .eq("id", x.id),
        ),
    ).then(() => setSel(new Set()));
  }

  /**
   * Import a list of system items: any sheet with a Description column, or the "Item Master" sheet of the TIEP item
   * master workbook, whose "Item used under …", "Packing Heading …", "Confirmed" and "Notes" columns are read too.
   * Confirmed items in the register are not changed.
   */
  async function importFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !company) return;
    const wb = XLSX.read(await file.arrayBuffer(), { type: "array", raw: true });
    const sheet = wb.SheetNames.find((n) => normP(n) === "item master") ?? wb.SheetNames[0];
    const A = XLSX.utils.sheet_to_json<string[]>(wb.Sheets[sheet], { header: 1, raw: false, defval: "" });
    if (A.length < 2) return flash("The file needs a header row and at least one item.", true);
    const hdr = A[0].map((h) => normP(h));
    const f = (re: RegExp) => hdr.findIndex((h) => re.test(h));
    const ci = {
      code: f(/^(item )?(no|code|number)$|item no|sku code/),
      item: f(/desc|item name|system item|^item$|product/),
      tiep: f(/^tiep item$/) >= 0 ? f(/^tiep item$/) : f(/tiep/),
      conf: f(/^confirmed$/),
      notes: f(/^notes?$/),
    };
    if (ci.item < 0) return flash("Could not find a Description column.", true);
    const per = sts.map((s) => {
      const k = periodKey(s);
      return { s, used: hdr.findIndex((h) => h.includes("item used") && h.includes(k)), pack: hdr.findIndex((h) => h.includes("packing") && h.includes(k)) };
    });
    const byCode = new Map(skus.filter((x) => x.code).map((x) => [normP(x.code), x]));
    const byItem = new Map(skus.map((x) => [normP(x.item), x]));
    const inserts: Record<string, unknown>[] = [];
    const updates: { id: string; d: Record<string, unknown> }[] = [];
    let skip = 0;
    let kept = 0;
    const unknown = new Set<string>();
    for (const r of A.slice(1)) {
      const item = String(r[ci.item] ?? "").trim();
      const code = ci.code >= 0 ? String(r[ci.code] ?? "").trim() : "";
      const tRaw = ci.tiep >= 0 ? String(r[ci.tiep] ?? "").trim() : "";
      if (!item) {
        skip++;
        continue;
      }
      const tiep = tRaw ? (prods.find((p) => normP(p) === normP(tRaw)) ?? "") : null;
      // Item used and packing heading under each standard, as the sheet gives them.
      const alt: Record<string, string> = {};
      const pack: Record<string, string> = {};
      for (const p of per) {
        const u = p.used >= 0 ? String(r[p.used] ?? "").trim() : "";
        if (u) {
          const y = p.s.yields.find((v) => normP(v.product) === normP(u));
          if (!y) unknown.add(`${u} (${stdShort(p.s)})`);
          else if (!tiep || normP(y.product) !== normP(tiep)) alt[p.s.id] = y.product;
        }
        const h = p.pack >= 0 ? String(r[p.pack] ?? "").trim() : "";
        if (h) {
          const ph = pkHeadingOf(p.s, h);
          if (!ph) unknown.add(`packing heading ${h.split("|")[0].trim()} (${stdShort(p.s)})`);
          else pack[p.s.id] = ph.no;
        }
      }
      const conf = ci.conf >= 0 && /^(yes|y|true|1|confirmed)$/i.test(String(r[ci.conf] ?? "").trim());
      const notes = ci.notes >= 0 ? String(r[ci.notes] ?? "").trim() : "";
      const ex = (code && byCode.get(normP(code))) || byItem.get(normP(item));
      if (ex) {
        if (isConf(ex)) {
          kept++;
          continue;
        }
        const d: Record<string, unknown> = {};
        if (code && !ex.code) d.code = code;
        const t = tiep != null ? tiep || null : ex.tiep;
        if (tiep != null && tiep !== (ex.tiep ?? "")) {
          d.tiep = tiep || null;
          d.status = tiep ? "confident" : normP(tRaw).includes("no") ? "none" : "review";
        }
        if (t && per.some((p) => p.used >= 0)) {
          const a = { ...(ex.alt ?? {}) };
          for (const p of per) if (p.used >= 0) {
            if (alt[p.s.id]) a[p.s.id] = alt[p.s.id];
            else delete a[p.s.id];
          }
          if (JSON.stringify(a) !== JSON.stringify(ex.alt ?? {})) d.alt = a;
        }
        if (per.some((p) => p.pack >= 0)) {
          const k = { ...(ex.pack ?? {}) };
          for (const p of per) if (p.pack >= 0) {
            if (pack[p.s.id]) k[p.s.id] = pack[p.s.id];
            else delete k[p.s.id];
          }
          if (JSON.stringify(k) !== JSON.stringify(ex.pack ?? {})) d.pack = k;
        }
        if (notes && notes !== (ex.notes ?? "")) d.notes = notes;
        if (conf && (t || ex.status === "none" || tiep === "")) Object.assign(d, { confirmed: true, confirmed_at: new Date().toISOString(), confirmed_by: user.id });
        if (Object.keys(d).length) updates.push({ id: ex.id, d: { ...d, ...stamp() } });
        else skip++;
      } else
        inserts.push({
          company_id: company.id,
          code: code || null,
          item,
          tiep: tiep || null,
          alt: tiep ? alt : {},
          pack,
          status: tiep ? "confident" : "review",
          notes: tRaw && !tiep ? `TIEP item in file not recognised: ${tRaw}` : notes || null,
          src: `Item import ${new Date().toISOString().slice(0, 10)}`,
          created_by: user.id,
          ...(conf && tiep ? { confirmed: true, confirmed_at: new Date().toISOString(), confirmed_by: user.id } : {}),
        });
    }
    const extra =
      (kept ? ` ${kept} confirmed item${kept === 1 ? "" : "s"} left as they are.` : "") +
      (unknown.size ? ` Not found in the standards, so left out: ${[...unknown].slice(0, 6).join("; ")}${unknown.size > 6 ? ` and ${unknown.size - 6} more` : ""}.` : "");
    void run(`Items imported: ${inserts.length} added, ${updates.length} updated, ${skip} unchanged.${extra}`, () => [
      ...(inserts.length ? [supabase.from("tiep_skumap").insert(inserts)] : []),
      ...updates.map((u) => supabase.from("tiep_skumap").update(u.d).eq("id", u.id)),
    ]);
  }

  /** Download in the layout of the Item Master sheet. */
  function csv() {
    const out: (string | number)[][] = [
      [
        ...fys.map((f) => `Export kg F/Y ${f.label}`),
        "Item No",
        "System item (invoice description)",
        "TIEP item",
        "Status",
        ...sts.flatMap((s) => [`${stdShort(s)} Item #`, `Item used under ${stdShort(s)}`, `Packing Heading ${stdShort(s)}`]),
        ...sts.map((s) => `Yield % ${stdShort(s)}`),
        "Confirmed",
        "Notes",
      ],
    ];
    for (const x of [...skus].sort((a, b) => a.item.localeCompare(b.item))) {
      const fk = fyOf(x);
      out.push([
        ...fys.map((_, i) => (fk && fk[i] ? Math.round(fk[i] * 100) / 100 : "")),
        x.code ?? "",
        x.item,
        x.tiep ?? "",
        skuUnmapped(x) ? "not mapped" : x.status,
        ...sts.flatMap((s) => {
          const t = skuTarget(x, s);
          const i = t ? s.yields.findIndex((y) => normP(y.product) === normP(t)) : -1;
          return [i >= 0 ? i + 1 : "", t, pkHeadingOf(s, x.pack?.[s.id])?.label ?? ""];
        }),
        ...sts.map((s) => {
          const y = skuYield(x, s);
          return y == null ? "" : r4(y * 100);
        }),
        isConf(x) ? "Yes" : "",
        x.notes ?? "",
      ]);
    }
    downloadCsv(`TIEP_Item_Master_${new Date().toISOString().slice(0, 10)}.csv`, toCsv(out));
  }

  const allSel = rows.length > 0 && rows.every((x) => sel.has(x.id));
  /** "Item used under" dropdown: the products of that standard (section 1). */
  const usedCell = (x: SkuItem, s: Standard, lock: boolean) => {
    const t = skuTarget(x, s);
    const none = x.alt?.[s.id] === SKU_NONE;
    const listed = !t || s.yields.some((y) => normP(y.product) === normP(t));
    if (!w) return t ? <span className={listed ? "" : "text-bad"}>{t}</span> : <span className="text-muted">{none ? "None" : "—"}</span>;
    return (
      <select className={"control max-w-[220px]" + (listed ? "" : " border-bad text-bad")} value={none ? SKU_NONE : t} disabled={lock || busy} onChange={(e) => setUsed(x, s, e.target.value)}>
        {!t && !none && <option value="">— choose —</option>}
        <option value={SKU_NONE}>— none (not claimed) —</option>
        {t && !listed && <option value={t}>{t} (not in {stdShort(s)})</option>}
        {s.yields.map((y, i) => (
          <option key={y.product} value={y.product}>
            {i + 1}. {y.product}
          </option>
        ))}
      </select>
    );
  };

  /** "Packing heading" dropdown: the Annexure P01 specifications of that standard, those of the item used first. */
  const packCell = (x: SkuItem, s: Standard, lock: boolean) => {
    const hs = pkHeadings(s);
    const key = x.pack?.[s.id] ?? "";
    const cur = pkHeadingOf(s, key);
    const t = skuTarget(x, s);
    const other = cur && t && normP(cur.product) !== normP(t);
    if (!w)
      return cur ? (
        <span title={cur.label}>
          {cur.label}
          {other && <span className="chip chip-open ml-1">other product</span>}
        </span>
      ) : (
        <span className="text-muted">{key ? `${key} (not in P01)` : "—"}</span>
      );
    if (!hs.length) return <span className="text-muted text-[12px]">No P01 in {stdShort(s)}</span>;
    const mine = hs.filter((h) => t && normP(h.product) === normP(t));
    const rest = hs.filter((h) => !mine.includes(h));
    const opt = (h: PkHeading) => (
      <option key={h.no} value={h.no}>
        {h.label}
      </option>
    );
    return (
      <>
        <select className="control max-w-[300px]" value={cur?.no ?? key} title={cur?.label} disabled={lock || busy || !t} onChange={(e) => setPack(x, s, e.target.value)}>
          <option value="">— none (local packing) —</option>
          {key && !cur && <option value={key}>{key} (not in P01)</option>}
          {mine.length > 0 && <optgroup label={`For ${t}`}>{mine.map(opt)}</optgroup>}
          {rest.length > 0 && <optgroup label={mine.length ? "Other headings" : "All headings"}>{rest.map(opt)}</optgroup>}
        </select>
        {other && <div className="text-[11px] text-warn">Packs Item {cur.item || "?"} ({cur.product}), not the item used</div>}
      </>
    );
  };

  const cols = 10 + sts.length * 4 + (w ? 1 : 0);

  return (
    <div className="panel">
      <h2 className="text-[15px] font-semibold m-0">{tab === "tiep" ? "TIEP items" : "System items & mapping"}</h2>
      {tab === "tiep" ? (
        <p className="note m-0">
          TIEP items are the products as listed in the TIEP approval, with their yield under each conversion standard. The
          yield converts the quantity sold back to whole (round) fish. Edits apply across all standards.
        </p>
      ) : (
        <p className="note m-0">
          System items are the items on invoices and sales lists (Business Central item no. and description). Under each
          conversion standard each one is mapped to the item used (section 1 of the standard, which gives the yield) and
          the Annexure P01 packing heading it is exported under; the export calculations take these. MUDs claim packing from
          this heading (pieces per kg of its conversion × kg sold) unless another is chosen on an invoice’s Export
          consumption page; with no heading, no packing is claimed. Items with no item used under a standard
          (“none”: by-products, charges, non-fish) are left out of the consumption under it. Once an item is confirmed its dropdowns are
          locked; press <b>Edit</b> on the row to change it, which asks for a new confirmation.
        </p>
      )}
      <Tiles
        items={
          tab === "tiep"
            ? [
                { k: "TIEP items", v: fx0(prods.length) },
                { k: "Not in every standard", v: fx0(missing), tone: missing ? "b" : "" },
              ]
            : [
                { k: "System items", v: fx0(skus.length) },
                { k: "Recent exports", v: fx0(skus.filter((x) => recentOf(x)).length) },
                { k: "Matched", v: fx0(cnt.confident) },
                { k: "To review", v: fx0(cnt.review), tone: cnt.review ? "w" : "" },
                { k: "No TIEP item", v: fx0(cnt.none) },
                { k: "Not mapped yet", v: fx0(cnt.unmapped), tone: cnt.unmapped ? "w" : "" },
                { k: "Lines confirmed", v: fx0(skus.filter(isConf).length) },
              ]
        }
      />

      {tab === "tiep" ? (
        <TiepItems onEdit={setEditTiep} canEdit={w} />
      ) : (
        <>
          <div className="bar">
            <label className="field">
              Search
              <input className="control min-w-[220px]" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Item no., description or TIEP item" />
            </label>
            <label className="field">
              Status
              <select className="control" value={st} onChange={(e) => setSt(e.target.value)}>
                <option value="">All</option>
                <option value="confident">Matched</option>
                <option value="review">To review</option>
                <option value="none">No TIEP item</option>
                <option value="unmapped">Not mapped yet</option>
                <option value="conf">Confirmed</option>
                <option value="notconf">Mapped, not confirmed</option>
              </select>
            </label>
            <label className="field">
              Item used
              <select className="control" value={tp} onChange={(e) => setTp(e.target.value)}>
                <option value="">All</option>
                {tieps.map((t) => (
                  <option key={t}>{t}</option>
                ))}
                <option value="__none">None under any standard</option>
              </select>
            </label>
            <label className="inline-flex gap-1.5 items-center pb-1.5 text-[13px] cursor-pointer">
              <input type="checkbox" checked={recentOnly} onChange={(e) => setRecentOnly(e.target.checked)} />
              Recent exports only
            </label>
            <span className="flex-1" />
            {w && (
              <label className="btn cursor-pointer" title="A list of items, or the Item Master sheet of the TIEP item master workbook">
                Import items (CSV / Excel)
                <input type="file" accept=".csv,.txt,.xlsx,.xls" hidden onChange={importFile} />
              </label>
            )}
            <button className="btn" type="button" onClick={csv}>
              Download CSV
            </button>
            {w && (
              <button className="btn btn-primary" type="button" onClick={() => setEdit("new")}>
                Add system item
              </button>
            )}
          </div>
          {w && sel.size > 0 && (
            <div className="bar">
              <b className="pb-1.5">{sel.size} selected</b>
              <label className="field">
                Item used (all standards) for selected
                <select className="control" value={bulkTo} onChange={(e) => setBulkTo(e.target.value)}>
                  <option value="">Choose…</option>
                  <option value="__none">None (not claimed, exclude)</option>
                  {prods.map((p) => (
                    <option key={p}>{p}</option>
                  ))}
                </select>
              </label>
              <button className="btn btn-primary" type="button" disabled={busy} onClick={() => bulk("map")}>
                Apply
              </button>
              <button className="btn" type="button" disabled={busy} onClick={() => bulk("ok")}>
                Mark as matched
              </button>
              <button className="btn" type="button" onClick={() => setSel(new Set())}>
                Clear selection
              </button>
            </div>
          )}
          <div className="scroll max-h-[68vh]">
            <table className="tbl">
              <thead>
                <tr>
                  {w && (
                    <th>
                      <input
                        type="checkbox"
                        aria-label="Select all shown"
                        checked={allSel}
                        onChange={(e) => setSel(e.target.checked ? new Set(rows.map((x) => x.id)) : new Set())}
                      />
                    </th>
                  )}
                  {fys.map((f, i) =>
                    th(`fy:${i}`, `Export kg F/Y ${f.label}`, "num", `Export kg sold, 1 Apr ${f.a} to 31 Mar ${f.a + 1} (export register)`),
                  )}
                  {th("code", "Item no.")}
                  {th("item", "System item (invoice description)")}
                  {th("status", "Status")}
                  {sts.map((s) => (
                    <Fragment key={s.id}>
                      {th(`no:${s.id}`, `${stdShort(s)} item #`, "num", `Number of the item used in section 1 of ${stdShort(s)}`)}
                      {th(`used:${s.id}`, `Item used under ${stdShort(s)}`)}
                      {th(`pack:${s.id}`, `Packing heading ${stdShort(s)}`)}
                    </Fragment>
                  ))}
                  {sts.map((s) => th(`yield:${s.id}`, `Yield % ${stdShort(s)}`, "num"))}
                  {th("conf", "Confirmed")}
                  {th("notes", "Notes")}
                  {w && <th></th>}
                </tr>
              </thead>
              <tbody>
                {!rows.length ? (
                  <tr>
                    <td colSpan={cols} className="note">
                      {skus.length ? "No items match these filters." : "No items yet. Add them one by one or import a list."}
                    </td>
                  </tr>
                ) : (
                  rows.map((x) => {
                    const fk = fyOf(x);
                    const conf = isConf(x);
                    const lock = locked(x);
                    return (
                      <tr key={x.id} className={conf ? (lock ? "bg-good-soft/40" : "bg-warn-soft/40") : undefined}>
                        {w && (
                          <td>
                            <input
                              type="checkbox"
                              aria-label={`Select ${x.item}`}
                              checked={sel.has(x.id)}
                              onChange={(e) =>
                                setSel((s) => {
                                  const n = new Set(s);
                                  if (e.target.checked) n.add(x.id);
                                  else n.delete(x.id);
                                  return n;
                                })
                              }
                            />
                          </td>
                        )}
                        {fys.map((f, i) => (
                          <td key={f.a} className="num">{fk && fk[i] ? fx1(fk[i]) : ""}</td>
                        ))}
                        <td className="font-mono">{x.code ?? ""}</td>
                        <td className="whitespace-normal min-w-[240px]">{x.item}</td>
                        <td>{skuUnmapped(x) ? <span className="chip chip-bad">Not mapped</span> : <span className={"chip " + (x.status === "confident" ? "chip-done" : x.status === "review" ? "chip-open" : "")}>{STATUS_LABEL[x.status]}</span>}</td>
                        {sts.map((s) => {
                          const t = skuTarget(x, s);
                          const i = t ? s.yields.findIndex((y) => normP(y.product) === normP(t)) : -1;
                          return (
                            <Fragment key={s.id}>
                              <td className="num">{i >= 0 ? i + 1 : ""}</td>
                              <td>{usedCell(x, s, lock)}</td>
                              <td className="whitespace-normal min-w-[200px]">{t ? packCell(x, s, lock) : ""}</td>
                            </Fragment>
                          );
                        })}
                        {sts.map((s) => {
                          if (!skuTarget(x, s)) return <td key={s.id}></td>;
                          const y = skuYield(x, s);
                          return (
                            <td key={s.id} className="num">
                              {y == null ? <span className="chip chip-bad">Not in {stdShort(s)}</span> : `${r4(y * 100)}%`}
                            </td>
                          );
                        })}
                        <td>
                          {skuUnmapped(x) ? (
                            ""
                          ) : conf ? (
                            <span className="inline-flex gap-1.5 items-center">
                              <span className="chip chip-done">Confirmed</span>
                              {w &&
                                (lock ? (
                                  <button className="btn py-0" type="button" disabled={busy} onClick={() => setLock(x, true)} title="Unlock the dropdowns of this line">
                                    Edit
                                  </button>
                                ) : (
                                  <>
                                    <span className="text-[11px] text-warn">editing</span>
                                    <button className="btn py-0" type="button" onClick={() => setLock(x, false)} title="Lock again without changes">
                                      Done
                                    </button>
                                    <button className="btn py-0" type="button" disabled={busy} onClick={() => confirm(x, false)} title="Clear the confirmation of this line only">
                                      Unconfirm
                                    </button>
                                  </>
                                ))}
                            </span>
                          ) : w ? (
                            <button className="btn py-0" type="button" disabled={busy} onClick={() => confirm(x, true)} title="Lock the mapping of this line">
                              Confirm
                            </button>
                          ) : (
                            <span className="text-muted">Not confirmed</span>
                          )}
                        </td>
                        <td className="whitespace-normal max-w-[200px] text-muted">{x.notes}</td>
                        {w && (
                          <td>
                            <button className="btn py-0" type="button" onClick={() => setEdit(x)} title="Item no., description, status, notes; delete">
                              Details
                            </button>
                          </td>
                        )}
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
          <p className="note m-0">
            Showing {rows.length} of {skus.length} system items. Recent exports: export invoices dated in the last 12
            months. Pick the item used and the packing heading under each standard from the dropdowns; the item # and
            yield follow from the item used. Confirm locks that row only; Edit unlocks
            it, and any change then clears the confirmation until it is confirmed again. Details sets the item no.,
            description, status and notes. Import reads a list of items or the Item Master sheet of the TIEP item master
            workbook (confirmed items are not changed).
          </p>
        </>
      )}

      {edit && <SkuEditor item={edit === "new" ? null : edit} onClose={() => setEdit(null)} />}
      {editTiep && <TiepItemEditor name={editTiep === "new" ? null : editTiep} onClose={() => setEditTiep(null)} />}
    </div>
  );
}

function TiepItems({ onEdit, canEdit }: { onEdit: (n: string | "new") => void; canEdit: boolean }) {
  const { skus, standards } = useTiep();
  const sts = stdList(standards);
  const prods = allProducts(standards);
  return (
    <>
      <div className="bar">
        <span className="note">
          TIEP items are the sales products in the conversion standards. A yield left blank means the item is not listed in
          that standard.
        </span>
        <span className="flex-1" />
        {canEdit && sts.length > 0 && (
          <button className="btn btn-primary" type="button" onClick={() => onEdit("new")}>
            Add TIEP item
          </button>
        )}
      </div>
      <div className="scroll">
        <table className="tbl">
          <thead>
            <tr>
              <th>TIEP item</th>
              <th>HS</th>
              {sts.map((s) => (
                <th key={s.id} className="num">
                  Yield · {stdShort(s)}
                </th>
              ))}
              <th className="num">System items mapped</th>
              {canEdit && <th></th>}
            </tr>
          </thead>
          <tbody>
            {!prods.length && (
              <tr>
                <td colSpan={sts.length + 4} className="note">
                  No TIEP items yet. Add a conversion standard first.
                </td>
              </tr>
            )}
            {prods.map((n) => {
              const ys = sts.map((s) => s.yields.find((y) => y.product === n));
              const used = skus.filter((x) => x.tiep === n || Object.values(x.alt ?? {}).includes(n)).length;
              return (
                <tr key={n}>
                  <td className="whitespace-normal">
                    <b>{n}</b>
                  </td>
                  <td className="font-mono">{ys.find(Boolean)?.hs ?? ""}</td>
                  {ys.map((y, i) => (
                    <td key={sts[i].id} className="num">
                      {y ? `${(y.yield * 100).toFixed(0)}%` : <span className="text-muted">not listed</span>}
                    </td>
                  ))}
                  <td className="num">{used}</td>
                  {canEdit && (
                    <td>
                      <button className="btn py-0" type="button" onClick={() => onEdit(n)}>
                        Edit
                      </button>
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}

function SkuEditor({ item: x, onClose }: { item: SkuItem | null; onClose: () => void }) {
  const { supabase, company, user, flash } = useApp();
  const { skus, standards, perm, reload } = useTiep();
  const prods = allProducts(standards);
  // A confirmed item's mapping is changed in the list, after Edit; here only its code, description and notes.
  const conf = !!x && !!x.confirmed;
  const [code, setCode] = useState(x?.code ?? "");
  const [item, setItem] = useState(x?.item ?? "");
  const [tiep, setTiep] = useState(x?.tiep ?? "");
  const [status, setStatus] = useState<SkuItem["status"]>(x?.status ?? "confident");
  const [notes, setNotes] = useState(x?.notes ?? "");
  const [msg, setMsg] = useState<string | null>(null);

  async function save() {
    if (!company) return;
    if (!item.trim()) return setMsg("Enter the item description.");
    const dup = skus.find((o) => o.id !== x?.id && (normP(o.item) === normP(item) || (code && o.code && normP(o.code) === normP(code))));
    if (dup) return setMsg(`That item is already in the master (${dup.item}).`);
    const row = {
      code: code.trim() || null,
      item: item.trim(),
      ...(conf ? {} : { tiep: tiep || null, status: tiep ? status : "none" }),
      notes: notes.trim() || null,
    };
    const res = x
      ? await supabase.from("tiep_skumap").update({ ...row, updated_at: new Date().toISOString(), updated_by: user.id }).eq("id", x.id)
      : await supabase.from("tiep_skumap").insert({ ...row, company_id: company.id, src: "Added in register", created_by: user.id });
    if (res.error) return setMsg("Could not save: " + res.error.message);
    flash(`${x ? "Updated" : "Added"} ${row.item}.`);
    onClose();
    await reload();
  }

  async function remove() {
    if (!x || !window.confirm(`Delete ${x.item}?`)) return;
    const { error } = await supabase.from("tiep_skumap").delete().eq("id", x.id);
    if (error) return setMsg("Could not delete: " + error.message);
    flash(`Deleted ${x.item}.`);
    onClose();
    await reload();
  }

  return (
    <Modal
      title={x ? "Edit system item" : "Add system item"}
      onClose={onClose}
      footer={
        <>
          {x && perm.items.delete && (
            <button className="btn btn-danger mr-auto" type="button" onClick={() => void remove()}>
              Delete
            </button>
          )}
          <button className="btn" type="button" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" type="button" onClick={() => void save()}>
            Save
          </button>
        </>
      }
    >
      <div className="bar">
        <label className="field">
          Item no. (system code)
          <input className="control w-[160px]" value={code} onChange={(e) => setCode(e.target.value)} />
        </label>
        <label className="field flex-1">
          System item (invoice description)
          <input className="control" value={item} onChange={(e) => setItem(e.target.value)} />
        </label>
      </div>
      <div className="bar">
        <label className="field">
          TIEP item
          <select
            className="control"
            value={tiep}
            disabled={conf}
            onChange={(e) => {
              setTiep(e.target.value);
              if (!e.target.value) setStatus("none");
              else if (status === "none") setStatus("confident");
            }}
          >
            <option value="">No TIEP item (excluded)</option>
            {prods.map((p) => (
              <option key={p}>{p}</option>
            ))}
          </select>
        </label>
        <label className="field">
          Status
          <select className="control" value={status} disabled={conf} onChange={(e) => setStatus(e.target.value as SkuItem["status"])}>
            <option value="confident">Matched</option>
            <option value="review">To review</option>
            <option value="none">No TIEP item</option>
          </select>
        </label>
      </div>
      <p className="note m-0">
        {conf
          ? "This line is confirmed: its TIEP item, status, item used and packing heading are locked. Press Edit on its row in the list to change them."
          : "The item used and the packing heading under each standard are chosen in the list."}
      </p>
      <label className="field">
        Notes
        <input className="control" value={notes} onChange={(e) => setNotes(e.target.value)} />
      </label>
      {msg && <div className="msg msg-err">{msg}</div>}
    </Modal>
  );
}

/** A TIEP item is a product in the standards' yield lists: editing it writes its yield into each standard. */
function TiepItemEditor({ name, onClose }: { name: string | null; onClose: () => void }) {
  const { supabase, user, flash } = useApp();
  const { skus, standards, perm, reload } = useTiep();
  const sts = stdList(standards);
  const ys0 = sts.map((s) => (name ? s.yields.find((y) => y.product === name) : undefined));
  const used = name ? skus.filter((x) => x.tiep === name || Object.values(x.alt ?? {}).includes(name)) : [];
  const [nn, setNn] = useState(name ?? "");
  const [hs, setHs] = useState(ys0.find(Boolean)?.hs ?? "");
  const [vals, setVals] = useState<Record<string, string>>(() =>
    Object.fromEntries(sts.map((s, i) => [s.id, ys0[i] ? String(r4(ys0[i]!.yield * 100)) : ""])),
  );
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const stamp = () => ({ updated_at: new Date().toISOString(), updated_by: user.id });

  async function save() {
    const n = nn.trim();
    if (!n) return setMsg("Enter the TIEP item name.");
    if ((!name || normP(n) !== normP(name)) && allProducts(standards).some((p) => normP(p) === normP(n))) return setMsg("That TIEP item already exists.");
    const y: Record<string, number> = {};
    for (const [id, v] of Object.entries(vals)) {
      if (v.trim() === "") continue;
      const f = Number(v) / 100;
      if (!(f > 0 && f <= 1)) return setMsg("Each yield must be between 0 and 100%.");
      y[id] = r4(f);
    }
    if (!Object.keys(y).length) return setMsg("Give a yield for at least one standard.");
    setBusy(true);
    const ops: PromiseLike<{ error: { message: string } | null }>[] = [];
    for (const s of sts) {
      const yl = s.yields.map((v) => ({ ...v }));
      const i = name ? yl.findIndex((v) => v.product === name) : -1;
      if (y[s.id] != null) {
        const row = { product: n, hs: hs.trim(), yield: y[s.id] };
        if (i >= 0) yl[i] = row;
        else yl.push(row);
      } else if (i >= 0) yl.splice(i, 1);
      ops.push(supabase.from("tiep_standards").update({ yields: yl, ...stamp() }).eq("id", s.id));
    }
    // Renaming updates the system items mapped to it.
    if (name && n !== name)
      for (const x of used) {
        const alt = Object.fromEntries(Object.entries(x.alt ?? {}).map(([k, v]) => [k, v === name ? n : v]));
        ops.push(supabase.from("tiep_skumap").update({ tiep: x.tiep === name ? n : x.tiep, alt, ...stamp() }).eq("id", x.id));
      }
    const res = await Promise.all(ops);
    setBusy(false);
    const err = res.find((r) => r.error)?.error;
    if (err) return setMsg("Could not save: " + err.message);
    flash(`${name ? "Updated" : "Added"} ${n}.`);
    onClose();
    await reload();
  }

  async function remove() {
    if (!name) return;
    if (used.length) return setMsg(`Map the ${used.length} system item${used.length === 1 ? "" : "s"} to another TIEP item first.`);
    const res = await Promise.all(
      sts
        .filter((s) => s.yields.some((v) => v.product === name))
        .map((s) => supabase.from("tiep_standards").update({ yields: s.yields.filter((v) => v.product !== name), ...stamp() }).eq("id", s.id)),
    );
    const err = res.find((r) => r.error)?.error;
    if (err) return setMsg("Could not delete: " + err.message);
    flash(`Deleted ${name}.`);
    onClose();
    await reload();
  }

  return (
    <Modal
      title={name ? "Edit TIEP item" : "Add TIEP item"}
      onClose={onClose}
      footer={
        <>
          {name && perm.tiepItems.edit && perm.tiepItems.delete && (
            <button className="btn btn-danger mr-auto" type="button" onClick={() => void remove()}>
              Delete
            </button>
          )}
          <button className="btn" type="button" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" type="button" disabled={busy} onClick={() => void save()}>
            Save
          </button>
        </>
      }
    >
      <label className="field">
        TIEP item (as listed in the approval)
        <input className="control" value={nn} onChange={(e) => setNn(e.target.value)} />
      </label>
      <label className="field">
        HS code
        <input className="control w-[240px]" value={hs} onChange={(e) => setHs(e.target.value)} />
      </label>
      <p className="note m-0">Yield % under each standard. Leave blank if the standard does not list this item.</p>
      <div className="bar">
        {sts.map((s) => (
          <label key={s.id} className="field">
            {stdShort(s)}
            <input
              className="control w-[100px]"
              type="number"
              step="0.01"
              min="0"
              max="100"
              value={vals[s.id] ?? ""}
              onChange={(e) => setVals((v) => ({ ...v, [s.id]: e.target.value }))}
            />
          </label>
        ))}
      </div>
      {name && (
        <p className="note m-0">
          {used.length} system item{used.length === 1 ? "" : "s"} mapped to this. Renaming updates them too.
        </p>
      )}
      {msg && <div className="msg msg-err">{msg}</div>}
    </Modal>
  );
}
