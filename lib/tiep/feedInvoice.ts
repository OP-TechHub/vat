/**
 * Reading fish feed lines off a supplier's commercial invoice (PDF text layer or OCR), for the invoice lines
 * under a CusDec (tiep_cusdocs). Products are matched to the items already on the fish feed item map, so the
 * lines link up with their sub group; quantities are read in kg (bags × bag size when only bags are given).
 * Pure: the caller extracts the text and saves the result.
 */
import type { TextItem } from "../pdfText";
import { cusdecPageKind } from "../cusdec";
import { normItem } from "./model";

export interface KnownItem {
  item: string;
  supplier: string;
}

export interface ReadLine {
  product: string;
  qty: number;
  unit: string;
  /** Line amount in the invoice currency (the Amount / Value column), when read. */
  value?: number;
  note?: string;
}

export interface FeedInvoiceRead {
  /** Supplier as named on the item map, or "" when it could not be told. */
  supplier: string;
  invNo: string;
  lines: ReadLine[];
  /** Kg over the lines read in kg. */
  totalKg: number;
  /** Lines whose product matched an item on the map. */
  known: number;
  /** Net weight printed on the invoice, in kg (0 when none was found): the lines should add up to it. */
  invoiceKg: number;
  /** Lines with an amount read. */
  valued: number;
}

/** Suppliers on the item map and how their name shows on an invoice. Order matters: the first match wins. */
const SUPPLIERS: { name: string; re: RegExp }[] = [
  {
    name: "Skretting (Nutreco Vietnam)",
    re: /nutreco|skretting[\s\S]{0,200}viet\s*nam|viet\s*nam[\s\S]{0,200}skretting/i,
  },
  {
    name: "Skretting France",
    re: /skretting[\s\S]{0,400}france|france[\s\S]{0,400}skretting/i,
  },
  { name: "Growel Feeds (India)", re: /growel/i },
  { name: "ADM (Archer Daniels Midland VN)", re: /archer\s*daniels|\badm\b/i },
  { name: "Reed Mariculture (USA)", re: /reed\s*mariculture/i },
  { name: "Pacific Trading Co. (Japan)", re: /pacific\s*trading/i },
];

/** Brands and product words of fish feed, for products not (yet) on the item map. */
const PRODUCT =
  /\b(stella|nutrila|nutrilis|otohime|ori[\s-]*one|gemma|starter|grower|crumble|micro\s*diet)\b/i;
/** Product words of fish feed lines, for lines not (yet) on the item map. */
const BRAND =
  /\b(stella|nutrila|nutrilis|otohime|ori[\s-]*one|gemma|starter|grower|crumble|larva[le]?|micro\s*diet|fry\s*feed|fish\s*feed)\b/i;
/**
 * Pages of a document bundle ("All documents") that are not the supplier's invoice, by their text (on one line,
 * so words of two lines do not run together) or their heading (first lines): the CusDec and its continuation
 * sheets, the bill of lading, packing lists and certificates. They repeat the products and would count them twice.
 */
const CUSDEC_PAGE =
  /sri[ \t]*lanka[ \t]*cu[s ]?toms|good[s25]?[ \t]*declaration|customs[ \t]*-[ \t]*5[ \t]*3\b|\bcusdec\b|customs[ \t]*reference[ \t]*number/i;
const BL_HEAD =
  /bill[ \t.]*of[ \t.]*lading|\blading\b|\bB[ \t]*\/[ \t]*L[ \t]*No\b|waybill/i;
const PACKING_HEAD = /packing[ \t]*list/i;
const CERT_HEAD = /certificate|phytosanitary/i;
type PageKind = "invoice" | "cusdec" | "bl" | "packing" | "cert" | "other";
/** A forwarder's or agent's bill (charges in rupees with an exchange rate column), an insurance schedule. */
const OTHER_PAGE =
  /ex[ \t-]*rate[\s\S]*charges|charges[\s\S]*ex[ \t-]*rate|takaful|insurance[ \t]*(?:policy|schedule|certificate)|sum[ \t]*covered/i;
function pageKind(lines: Line[]): PageKind {
  const text = lines.map((l) => l.text).join("\n");
  const head = lines
    .slice(0, 10)
    .map((l) => l.text)
    .join("\n");
  if (CUSDEC_PAGE.test(text)) return "cusdec";
  if (BL_HEAD.test(head)) return "bl";
  if (PACKING_HEAD.test(head) && !/invoice/i.test(head)) return "packing";
  if (CERT_HEAD.test(head) && !/invoice/i.test(head)) return "cert";
  if (OTHER_PAGE.test(text)) return "other";
  return "invoice";
}

const NOISE = new Set([
  "kg",
  "kgs",
  "bag",
  "bags",
  "sinking",
  "floating",
  "pellet",
  "pellets",
  "fish",
  "feed",
  "mm",
  "x",
  "per",
  "of",
  "the",
  "size",
]);

/** Decimal commas ("1,5 kg") to points, thousands commas dropped ("12,000" → "12000"). */
const numText = (s: string) =>
  s
    .replace(/[|\[\]]/g, "")
    .replace(/(\d),(\d{3})(?!\d)/g, "$1$2")
    .replace(/(\d),(\d{1,2})(?!\d)/g, "$1.$2");

/** Words and numbers of a text, lower case, numbers in a canonical form ("10.0" → "10"), noise words left out. */
export function tokens(s: string): string[] {
  const out: string[] = [];
  // Scanned product codes: "Stella Bl0" / "BS" / "Otohime Al" are B10 / B5 / A1.
  const fixed = String(s ?? "")
    .toLowerCase()
    .replace(/\bste[l1i]{1,2}\s?a\b/g, "stella")
    .replace(/nutrilis(?=marine)/g, "nutrilis ")
    .replace(/(\d\s*-\s*)s(\s*mm)\b/g, "$15$2")
    .replace(
      /\b(stella|otohime)(\s+[a-z])([0-9lis|o]{1,2})\b/g,
      (_m, b: string, l: string, c: string) =>
        b + l + c.replace(/[li|]/g, "1").replace(/o/g, "0").replace(/s/g, "5"),
    );
  for (const t of numText(fixed).match(/[a-z]+|\d+(?:\.\d+)?/g) ?? []) {
    if (NOISE.has(t)) continue;
    out.push(/^\d/.test(t) ? String(parseFloat(t)) : t);
  }
  return out;
}

/** The tokens that name an item: its name without the pack size in brackets ("(20 kg bag)"). */
export const itemSig = (item: string) =>
  tokens(item.replace(/\([^)]*\)/g, " "));

function findSeq(hay: string[], sig: string[]): number {
  if (!sig.length) return -1;
  outer: for (let i = 0; i + sig.length <= hay.length; i++) {
    for (let j = 0; j < sig.length; j++)
      if (hay[i + j] !== sig[j]) continue outer;
    return i;
  }
  return -1;
}

interface Line {
  page: number;
  y: number;
  items: TextItem[];
  text: string;
}

/** Text runs grouped into lines: same page, baselines within 3 points, left to right. */
export function toLines(items: TextItem[]): Line[] {
  const sorted = [...items]
    .filter((i) => i.s.trim())
    .sort((a, b) => a.page - b.page || b.y - a.y || a.x - b.x);
  const out: Line[] = [];
  for (const i of sorted) {
    const l = out[out.length - 1];
    if (l && l.page === i.page && Math.abs(l.y - i.y) <= 3) l.items.push(i);
    else out.push({ page: i.page, y: i.y, items: [i], text: "" });
  }
  for (const l of out) {
    l.items.sort((a, b) => a.x - b.x);
    l.text = l.items
      .map((i) => i.s.trim())
      .join(" ")
      .replace(/\s+/g, " ");
  }
  return out;
}

type ColKind = "mt" | "kg" | "count" | "qty" | "size" | "amount";
interface Col {
  x0: number;
  x1: number;
  kind: ColKind;
}
const RANK: ColKind[] = ["mt", "kg", "count", "qty"];

/**
 * Quantity columns from the table header of a page, which may run over several text lines: weight in tonnes or
 * kg, bag / carton counts, plain quantity. Header words close together are one column; a column that speaks of
 * the pack ("Packing (kg/bag)", "Pack size in kg") is the bag size, not a quantity, and price columns are left out.
 */
export function headerCols(lines: Line[]): { cols: Col[]; y: number } {
  const anchor = lines.find(
    (l) =>
      /desc|product|designation|goods|particulars|item|price|amount/i.test(
        lines
          .filter((x) => Math.abs(x.y - l.y) <= 25)
          .map((x) => x.text)
          .join(" "),
      ) &&
      /quantity|\b[aoq]ty\b|qty|weight|desc|product|designation|goods/i.test(
        l.text,
      ) &&
      /quantity|\b[aoq]ty\b|qty|weight|bags?\b|kgs?\b|mts?\b/i.test(
        lines
          .filter((x) => Math.abs(x.y - l.y) <= 25)
          .map((x) => x.text)
          .join(" "),
      ),
  );
  if (!anchor) return { cols: [], y: 0 };
  const words = lines
    .filter((l) => Math.abs(l.y - anchor.y) <= 25)
    .flatMap((l) => l.items)
    .filter((i) => !/date/i.test(i.s))
    .sort((a, b) => a.x - b.x);
  const groups: TextItem[][] = [];
  for (const w of words) {
    const g = groups[groups.length - 1];
    if (g && w.x - Math.max(...g.map((x) => x.x)) <= 12) g.push(w);
    else groups.push([w]);
  }
  const cols: Col[] = [];
  for (const g of groups) {
    const t = g
      .map((x) => x.s)
      .join(" ")
      .toLowerCase();
    const kind: ColKind | null =
      /amount|\bvalue\b|line\s*total|total\s*(usd|us\$|eur|price)/.test(t) &&
      !/unit|rate|\bper\b|\/\s*(kg|mt|bag|ton)|pack|size/.test(t)
        ? "amount"
        : /rate|price|amount|value|usd|eur|pack|size|\/\s*bag|per\s*bag/.test(t)
        ? "size"
        : /\bmts?\b|metric|tonnes?|\bton\b/.test(t)
          ? "mt"
          : /net\s*w|weight|\bkgs?\b|kilo/.test(t)
            ? "kg"
            : /\bbags?\b|cartons?|\bctns?\b|packages?|\bpkgs?\b|\bcases?\b|\btins?\b/.test(
                  t,
                )
              ? "count"
              : /quantity|\b[aoq]ty\b/.test(t)
                ? "qty"
                : null;
    if (kind)
      cols.push({
        x0: Math.min(...g.map((x) => x.x)),
        x1: Math.max(...g.map((x) => x.x + Math.max(x.w, 10))),
        kind,
      });
  }
  return { cols, y: anchor.y };
}

const NUM =
  /^[$€£¥]?\s*(\d[\d,]*(?:\.\d+)?)\s*(kgs?|kilos?|bags?|ctns?|cartons?)?\.?$/i;

/** Kg of one bag (tin, carton…) named in a text: "20 kg bag", "25kgs/bag", "(25 kg". 0 when none. */
function bagSize(text: string): number {
  const m =
    /(\d+(?:[.,]\d+)?)\s*kgs?\s*(?:\/\s*|per\s*|net\s*)?(?:bag|tin|can|pail|bucket|ctn|carton|box)/i.exec(
      text,
    ) ?? /\((\d+(?:[.,]\d+)?)\s*kg/i.exec(text);
  return m ? parseFloat(m[1].replace(",", ".")) : 0;
}
function bagsToKg(
  n: number,
  sizeText: string,
): { qty: number; unit: string; note?: string } {
  const size = bagSize(sizeText);
  return size
    ? {
        qty: +(n * size).toFixed(3),
        unit: "kg",
        note: `${n} bags × ${size} kg`,
      }
    : { qty: n, unit: "bag" };
}

/** Quantity of a product line, in kg when it can be told. */
function quantity(
  l: Line,
  extra: Line | null,
  cols: Col[],
  sizeText: string,
  near: Line[] = [],
): { qty: number; unit: string; note?: string; value?: number } | null {
  const fromBags = (n: number) => bagsToKg(n, sizeText);
  let value: number | undefined;
  const withValue = <T extends object>(r: T) =>
    value ? { ...r, value } : r;

  // 1. The table's columns: per column the figure nearest it, on the product line or else a line just above / below.
  if (cols.length) {
    const pick = (lns: Line[]) => {
      const found: Partial<Record<ColKind, { v: number; d: number }>> = {};
      for (const ln of lns)
        for (const i of ln.items) {
          const m = NUM.exec(numText(i.s.trim()));
          if (!m) continue;
          const cx = i.x + i.w / 2;
          let best: { c: Col; d: number } | null = null;
          for (const c of cols) {
            const d = cx < c.x0 ? c.x0 - cx : cx > c.x1 ? cx - c.x1 : 0;
            if (d <= 30 && (!best || d < best.d)) best = { c, d };
          }
          if (!best) continue;
          const v = parseFloat(m[1].replace(/,/g, ""));
          // Nearest row first (a scanned row drifts a few points), then nearest column.
          const d = (ln === l ? 0 : Math.abs(i.y - l.y) * 10) + best.d;
          const cur = found[best.c.kind];
          if (v && (!cur || d < cur.d)) found[best.c.kind] = { v, d };
        }
      return found;
    };
    let found = pick(extra ? [l, extra] : [l]);
    value = found.amount?.v;
    if (!RANK.some((k) => found[k])) {
      found = pick(near);
      value ??= found.amount?.v;
    }
    if (found.mt)
      return withValue({
        qty: +(found.mt.v * 1000).toFixed(3),
        unit: "kg",
        note: `${found.mt.v} MT`,
      });
    if (found.kg) return withValue({ qty: found.kg.v, unit: "kg" });
    if (found.count) return withValue(fromBags(found.count.v));
    if (found.qty) return withValue({ qty: found.qty.v, unit: "kg" });
  }
  // 2. Figures with their unit in the line ("12,000 KGS", "480 bags"); a bag size ("20 kg bag") is not a quantity.
  // The pack size in a product's name ("Ori One 1.5 kg") is not its quantity.
  const own = new Set(
    [...sizeText.matchAll(/(\d+(?:[.,]\d+)?)\s*kgs?\b/gi)]
      .filter((m) =>
        /^[a-z]/i.test(sizeText.slice(0, m.index).trim().slice(-1)),
      )
      .map((m) => parseFloat(m[1].replace(",", "."))),
  );
  const text = numText(
    (extra ? `${l.text} ${extra.text}` : l.text).replace(/\([^)]*\)/g, " "),
  );
  const kgs = [
    ...text.matchAll(
      /(\d+(?:\.\d+)?)\s*(?:kgs?|kilos?)\b(?!\s*(?:\/|per\s)?\s*(?:bag|tin|can|pail|bucket|ctn|carton|box))/gi,
    ),
  ]
    .map((m) => parseFloat(m[1]))
    .filter((v) => !own.has(v));
  if (kgs.length) return withValue({ qty: Math.max(...kgs), unit: "kg" });
  const bags = [
    ...text.matchAll(
      /(\d+(?:\.\d+)?)\s*(?:bags?|ctns?|cartons?|tins?|cans?|pails?|buckets?|boxes)\b/gi,
    ),
  ].map((m) => parseFloat(m[1]));
  if (bags.length) return withValue(fromBags(Math.max(...bags)));
  return null;
}

/** Supplier named on the invoice, else the only supplier of the items found, else "". */
export function supplierOf(text: string): string {
  for (const s of SUPPLIERS) if (s.re.test(text)) return s.name;
  return "";
}

/**
 * Fish feed lines of a commercial invoice. known: the items on the fish feed item map (any supplier);
 * fallbackSupplier: the register's supplier, used only when the invoice names none of the known suppliers.
 */
export function readFeedInvoice(
  items: TextItem[],
  known: KnownItem[],
  fallbackSupplier = "",
): FeedInvoiceRead {
  const all = toLines(items);
  const byPage = new Map<number, Line[]>();
  for (const l of all) byPage.set(l.page, [...(byPage.get(l.page) ?? []), l]);
  const kinds = new Map(
    [...byPage].map(([p, ls]) => [
      p,
      cusdecPageKind(items, p) ? ("cusdec" as PageKind) : pageKind(ls),
    ]),
  );
  // Copies of a page ("Original", "Duplicate", "Triplicate") count once.
  const seen = new Set<string>();
  const isCopy = (p: number) => {
    const sig = (byPage.get(p) ?? [])
      .map((l) => l.text)
      .join(" ")
      .replace(/\b(original|duplicate|triplicate|quadruplicate|copy)\b/gi, "")
      .replace(/\s+/g, " ")
      .trim();
    if (seen.has(sig)) return true;
    seen.add(sig);
    return false;
  };
  const order = [...byPage.keys()]
    .sort((a, b) => a - b)
    .filter((p) => !isCopy(p));
  const invoicePages = order.filter((p) => kinds.get(p) === "invoice");
  const docText = invoicePages
    .flatMap((p) => byPage.get(p)!.map((l) => l.text))
    .join("\n");

  let supplier = supplierOf(docText);
  const invNo =
    /invoice\s*(?:no|number|#)\.?\s*[:\-]?\s*([A-Z0-9][A-Z0-9/\-.\u2013]{2,})/i.exec(
      docText,
    )?.[1] ?? "";

  const sigs = known
    .map((k) => ({ ...k, sig: itemSig(k.item) }))
    .filter((k) => k.sig.length);
  type Out = ReadLine & { sup?: string };

  const best = (toks: string[]) => {
    let hit: (typeof sigs)[number] | null = null;
    for (const k of sigs) {
      if (findSeq(toks, k.sig) < 0) continue;
      const better =
        !hit ||
        k.sig.length > hit.sig.length ||
        (k.sig.length === hit.sig.length &&
          supplier &&
          k.supplier === supplier &&
          hit.supplier !== supplier);
      if (better) hit = k;
    }
    return hit;
  };

  const readPage = (lines: Line[]): Out[] => {
    const out: Out[] = [];
    const used = new Set<number>();
    const hdr = headerCols(lines);
    const pageCols = hdr.cols;
    const rowY: number[] = [];
    const rowText: string[] = [];
    const cols = () => pageCols;
    for (let i = 0; i < lines.length; i++) {
      if (used.has(i)) continue;
      const l = lines[i];
      if (/\btotal\b/i.test(l.text) && !BRAND.test(l.text)) continue;
      const next = lines[i + 1] ?? null;
      let hit = best(tokens(l.text));
      let extra: Line | null = null;
      if (!hit && supplier) {
        // A scan may lose the product name (printed sideways): match the supplier's items by their figures alone
        // ("45/14, 8.0 mm"), when at least two figures are left.
        const toks = tokens(l.text);
        for (const k of sigs) {
          if (k.supplier !== supplier) continue;
          const rest = k.sig.slice(1);
          if (
            rest.filter((t) => /^\d/.test(t)).length < 2 ||
            findSeq(toks, rest) < 0
          )
            continue;
          if (!hit || rest.length > hit.sig.length - 1) hit = k;
        }
      }
      let row = l;
      if (!hit && PRODUCT.test(l.text)) {
        // A scanned row may sit on lines a few points apart ("Stella" / "BS 25 5,800"): read them as one.
        const band = lines.filter((x) => Math.abs(x.y - l.y) <= 6);
        if (band.length > 1) {
          const its = band.flatMap((x) => x.items).sort((a, b) => a.x - b.x);
          const merged: Line = {
            page: l.page,
            y: l.y,
            items: its,
            text: its.map((x) => x.s.trim()).join(" "),
          };
          const h = best(tokens(merged.text));
          if (h) {
            hit = h;
            row = merged;
            band.forEach((x) => used.add(lines.indexOf(x)));
          }
        }
      }
      if (!hit && next && BRAND.test(l.text)) {
        hit = best(tokens(`${l.text} ${next.text}`));
        if (hit) {
          // The product named over two lines ("FISH FEED" / "OTOHIME A1"): one row, at its second line.
          extra = next;
          const its = [...l.items, ...next.items].sort((a, b) => a.x - b.x);
          row = {
            page: l.page,
            y: next.y,
            items: its,
            text: `${l.text} ${next.text}`,
          };
        }
      }
      if (hit) {
        const near = lines.filter(
          (x, j) => j !== i && x !== extra && Math.abs(x.y - row.y) <= 12,
        );
        const q = quantity(row, null, cols(), `${row.text} ${hit.item}`, near);
        if (extra) used.add(i + 1);
        rowY.push(row.y);
        rowText.push(`${row.text} ${hit.item}`);
        out.push({
          product: hit.item,
          qty: q?.qty ?? 0,
          unit: q?.unit ?? "",
          note: q ? q.note : "Quantity not read: check it on the invoice",
          ...(q?.value ? { value: q.value } : {}),
          sup: hit.supplier,
        });
        continue;
      }
      // A fish feed product not on the map: only a table row naming a brand and a size or code, not the
      // container / package wording of shipping documents.
      if (
        pageCols.length &&
        PRODUCT.test(l.text) &&
        /\d/.test(l.text.slice(l.text.search(PRODUCT))) &&
        !/^\s*(description|product|goods)/i.test(l.text) &&
        !/contg|contain|p\/o|consignee|shipper|notify|packages|said\s*to/i.test(
          l.text,
        )
      ) {
        const q = quantity(l, null, cols(), l.text);
        if (!q || !q.qty) continue;
        const name = normItem(
          l.items
            .map((x) => x.s.trim())
            .filter((s) => !NUM.test(numText(s)))
            .join(" ")
            .replace(/\s+/g, " "),
        ).slice(0, 120);
        rowY.push(l.y);
        rowText.push(l.text);
        out.push({
          product: name,
          qty: q.qty,
          unit: q.unit,
          note: ["Not on the item map yet", q.note].filter(Boolean).join("; "),
          ...(q.value ? { value: q.value } : {}),
        });
      }
    }
    sequence(lines, hdr, out, rowY, rowText);
    return out;
  };

  // The invoice pages; a page that gives the same lines as an earlier one (a second copy) counts once. With no
  // invoice page in the document, a packing list stands in for it.
  const pagesRead = (ps: number[]) => {
    const res: Out[] = [];
    const got = new Set<string>();
    for (const p of ps) {
      const r = readPage(byPage.get(p)!);
      if (!r.length) continue;
      const sig = r
        .map((x) => `${x.product}=${x.qty}`)
        .sort()
        .join("|");
      if (got.has(sig)) continue;
      got.add(sig);
      res.push(...r);
    }
    return res;
  };
  let out = pagesRead(invoicePages);
  if (!out.length)
    out = pagesRead(order.filter((p) => kinds.get(p) === "packing"));
  // A product read with a quantity once makes its lines with none (a page's continuation, a rider) redundant.
  out = out.filter(
    (x) =>
      x.qty || !out.some((y) => y !== x && y.product === x.product && y.qty),
  );

  // The invoice's net weight; a scan may read "33,000" as "33.000": when the lines fall short of the net
  // weight and reading such figures in thousands makes them agree, they are taken so.
  const invoiceKg = netWeight(invoicePages.flatMap((p) => byPage.get(p)!));
  const kgSum = (xs: Out[]) =>
    xs.filter((x) => x.unit === "kg").reduce((a, x) => a + x.qty, 0);
  if (invoiceKg && Math.abs(kgSum(out) - invoiceKg) > 1) {
    const small = out
      .map((x, i) => (x.unit === "kg" && x.qty > 0 && x.qty < 1000 ? i : -1))
      .filter((i) => i >= 0);
    if (small.length && small.length <= 10)
      for (let m = 1; m < 1 << small.length; m++) {
        const pick = new Set(small.filter((_, j) => m & (1 << j)));
        const sum = out.reduce(
          (a, x, i) =>
            a + (x.unit === "kg" ? (pick.has(i) ? x.qty * 1000 : x.qty) : 0),
          0,
        );
        if (Math.abs(sum - invoiceKg) <= 1) {
          out = out.map((x, i) =>
            pick.has(i)
              ? {
                  ...x,
                  qty: x.qty * 1000,
                  note: [x.note, `read as ${x.qty.toFixed(3)} on the scan`]
                    .filter(Boolean)
                    .join("; "),
                }
              : x,
          );
          break;
        }
      }
  }

  if (!supplier) {
    const sups = [
      ...new Set(out.map((x) => x.sup).filter(Boolean)),
    ] as string[];
    supplier =
      sups.length === 1
        ? sups[0]
        : supplierOf(fallbackSupplier) || fallbackSupplier;
  }
  // Amounts that cannot be right are dropped: the same amount on lines of different quantity, or a price per
  // unit far from the invoice's other lines (an amount read off the wrong row or column).
  const vals = out.filter((x) => x.value && x.qty);
  const per = vals.map((x) => x.value! / x.qty).sort((a, b) => a - b);
  const med = per.length ? per[Math.floor(per.length / 2)] : 0;
  out = out.map((x) => {
    if (!x.value) return x;
    const twin = vals.some((y) => y !== x && y.value === x.value && y.qty !== x.qty);
    const r = x.qty ? x.value / x.qty / med : 1;
    if (!twin && (vals.length < 2 || (r >= 0.25 && r <= 4))) return x;
    const { value: _v, ...rest } = x;
    void _v;
    return rest;
  });
  const lines2: ReadLine[] = out.map(({ product, qty, unit, note, value }) => {
    const r: ReadLine = { product, qty, unit };
    if (value) r.value = value;
    if (note) r.note = note;
    return r;
  });
  return {
    supplier,
    invNo,
    lines: lines2,
    totalKg: +lines2
      .filter((x) => x.unit === "kg")
      .reduce((a, x) => a + x.qty, 0)
      .toFixed(3),
    known: out.filter((x) => x.sup).length,
    invoiceKg,
    valued: lines2.filter((x) => x.value).length,
  };
}

/** Net weight printed on an invoice ("Net weight … 63,000 kgs", "NET WEIGHT: 54.000 MT"), in kg; 0 when none. */
export function netWeight(lines: Line[]): number {
  for (let i = 0; i < lines.length; i++) {
    if (!/net[ \t.]*w(?:eigh)?t|total[ \t]*net/i.test(lines[i].text)) continue;
    for (const l of lines.slice(i, i + 4)) {
      const m = /(\d[\d,.]*)\s*(kgs?|kilos?|mts?|tonnes?)\b/i.exec(l.text);
      if (!m) continue;
      const t = m[1].replace(/,/g, "");
      const v = /^mt|^ton/i.test(m[2]) ? parseFloat(t) * 1000 : parseFloat(t);
      if (v) return +v.toFixed(3);
    }
  }
  return 0;
}

/**
 * Rows of a table whose figures do not sit on the product's text line (a scan, or a product named over several
 * lines with its figures below): when the quantity column between the header and the first total line holds as
 * many figures as products were read on the page, they are paired in order down the page.
 */
function sequence(
  lines: Line[],
  hdr: { cols: Col[]; y: number },
  out: ReadLine[],
  rowY: number[],
  rowText: string[],
) {
  if (!hdr.cols.length || out.length < 2) return;
  const totalY =
    lines.find(
      (l) =>
        l.y < hdr.y - 3 &&
        /\btotal\b|net[ \t]*w(?:eigh)?t|\bfob\b/i.test(l.text),
    )?.y ?? -Infinity;
  const figs: { kind: ColKind; v: number; y: number }[] = [];
  for (const l of lines) {
    if (l.y >= hdr.y - 3 || l.y <= totalY + 2) continue;
    for (const i of l.items) {
      const m = NUM.exec(numText(i.s.trim()));
      if (!m) continue;
      const cx = i.x + i.w / 2;
      let best: { c: Col; d: number } | null = null;
      for (const c of hdr.cols) {
        const d = cx < c.x0 ? c.x0 - cx : cx > c.x1 ? cx - c.x1 : 0;
        if (d <= 30 && (!best || d < best.d)) best = { c, d };
      }
      const v = parseFloat(m[1].replace(/,/g, ""));
      if (best && v) figs.push({ kind: best.c.kind, v, y: i.y });
    }
  }
  const order = out.map((_, i) => i).sort((a, b) => rowY[b] - rowY[a]);
  // Amounts down the page, one per product row, when the row reading missed some.
  const amts = figs.filter((f) => f.kind === "amount").sort((a, b) => b.y - a.y);
  if (amts.length === out.length && out.some((x) => !x.value))
    order.forEach((oi, k) => (out[oi] = { ...out[oi], value: amts[k].v }));
  for (const kind of RANK) {
    const col = figs.filter((f) => f.kind === kind).sort((a, b) => b.y - a.y);
    if (!col.length) continue;
    if (col.length !== out.length) return;
    order.forEach((oi, k) => {
      const v = col[k].v;
      const r =
        kind === "mt"
          ? { qty: +(v * 1000).toFixed(3), unit: "kg", note: `${v} MT` }
          : kind === "count"
            ? bagsToKg(v, rowText[oi])
            : { qty: v, unit: "kg" };
      const keep =
        out[oi].note && /Not on the item map/.test(out[oi].note!)
          ? "Not on the item map yet"
          : undefined;
      out[oi] = {
        ...out[oi],
        qty: r.qty,
        unit: r.unit,
        note:
          [keep, (r as { note?: string }).note].filter(Boolean).join("; ") ||
          undefined,
      };
      if (!out[oi].note) delete out[oi].note;
    });
    return;
  }
}
