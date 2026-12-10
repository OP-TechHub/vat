# Fish Feed Item Mapping: port to the hosted TIEP app

This is a brief for Claude Code. It adds the **Settings → Fish Feed Item Mapping** page from the claude.ai TIEP Import Register, plus the logic that uses it.

The files that come with it hold the current mapping, 28 items:
- `feedmap.json`: in the same shape as the register's "Export all data" (`collections/feedmap.json`).
- `feedmap.csv`
- `feedmap.sql`: a Postgres/Supabase table and an upsert.

## 1. What it does

- Fish feed comes in two sub groups: **Marine Fish Feed** and **Hatchery and Nursery Feed**.
- The page lists every fish feed item that appears on the supplier invoices attached under the CusDecs (the `cusdocs` data), by supplier.
- The user picks a sub group for each item.
- That choice applies to every invoice line with that item, across all CusDecs. It drives:
  1. the **Sub group** shown on invoice lines in the Import Register's CusDec dropdown;
  2. **splitting** an import line into a Hatchery part (`-H`) and a Marine part (`-M`) when its invoice holds both kinds;
  3. **MUD FIFO**: a Hatchery and Nursery Feed claim takes only Hatchery and Nursery lines, and a Marine claim only Marine lines;
  4. the **By Customs Entry** and **By Cancellation Entry** pages, which show fish feed as the two sub groups.

A choice made on one invoice line ("this line only") overrides the map for that line.

## 2. Data

**Table/collection `feedmap`**, one row per item and supplier:

| field | type | notes |
|---|---|---|
| `id` | text, PK | `fmKey(supplier, item)` (below) |
| `item` | text | normalised item name, `normItem(product)` |
| `supplier` | text | as on the cusdoc, e.g. `Skretting (Nutreco Vietnam)` |
| `sg` | text | `''` (not mapped), `'Marine Fish Feed'` or `'Hatchery and Nursery Feed'` |
| `at` / `updated_at` | timestamp | when it was last changed |
| `by` / `updated_by` | text | user |
| `src` | text, optional | where the value came from |

**Invoice lines** (`cusdocs.lines[]`) may carry their own `sg`, which is the per-line override.

**Legacy values:** a stored value of "Hatchery Feed" means Hatchery and Nursery Feed. Normalise it on read with `fk()`.

## 3. Keys and names (must match exactly, or the 28 rows won't link up)

```js
const HNF = "Hatchery and Nursery Feed";
const FEED_TYPES = ["Marine Fish Feed", HNF];
function fk(v){ return /^hatchery feed$/i.test(String(v||"").trim()) ? HNF : v; }

// item name as read from an invoice line's product text
function normItem(p){
  let t = String(p||"").replace(/\s+/g," ").trim();
  t = t.replace(/^fish feed\s+/i,"").replace(/\s*\((hatchery|marine)( fish)? feed\)\s*$/i,"");
  const m = /^otohime\s+([a-z]\d)\b/i.exec(t);
  if (m) t = "Otohime " + m[1].toUpperCase();
  return t.trim();
}
// "Fish feed Stella B2-1" -> "Stella B2-1";  "Otohime B1, 2 kg bag" -> "Otohime B1"

function fmKey(supplier, item){
  return "FM-" + (String(supplier||"") + "-" + String(item||"")).toLowerCase()
    .replace(/[^a-z0-9]+/g,"-").replace(/^-+|-+$/g,"").slice(0,140);
}
```

## 4. Sub group of an invoice line, in order of precedence

```js
// fmap: Map(id -> feedmap row)
function fmSg(cusdoc, line){
  const x = fmap.get(fmKey(cusdoc.supplier, normItem(line.product)));
  const v = x && fk(x.sg);
  return FEED_TYPES.includes(v) ? v : "";
}
function lineSg(cusdoc, line){
  const v = fk(line.sg);
  return FEED_TYPES.includes(v) ? v : fmSg(cusdoc, line);   // 1. own choice, 2. item map
}
// 3. otherwise the import line's default: prodOf(importLine)
//    = its ftype if set, else "Hatchery and Nursery Feed" if the description contains HATCHERY, else "Marine Fish Feed"
```

## 5. The page (Settings → Fish Feed Item Mapping)

**Building the list** (`fmItems`):
- Go through every cusdoc.
- Assign each invoice line to its register import line, as the register already does (`cdAssign`): an explicit `line.regId` wins, otherwise lines are assigned greedily in register item order.
- Keep only lines whose import line's group is **Fish Feed**.
- Group them by `fmKey(supplier, normItem(product))`.
- For each group, count:
  - entries: the distinct CusDec numbers;
  - qty on invoices in kg (`lineKg`: kg lines as-is, bags × bag size in kg);
  - the number of lines;
  - the number of lines that have their own `sg`.
- Also add any saved `feedmap` rows not found on invoices, labelled "(not on any invoice now)".
- Sort by supplier, then by item with numeric order.

**Columns:** Item · Supplier · **Sub group** (select) · Entries · Qty on invoices (kg) · Entry nos. · Set per line ("n of m").

**Sub group select:** "— Not mapped —" (value `""`), "Marine Fish Feed", "Hatchery and Nursery Feed".
- On change, upsert `{item, supplier, sg, at:now, by:user}` with id `fmKey(...)`.
- Show a toast: "<item> (<supplier>) mapped to <sg>."

**Toolbar:**
- **Search** across item, supplier and entry numbers.
- **Show** filter: All, Not mapped, Marine Fish Feed, Hatchery and Nursery Feed.
- A count line: "N items · a Marine Fish Feed · b Hatchery and Nursery Feed · c not mapped".
- **Save item list ({n} new)**: upserts every listed item that has no row yet, with `sg:""`.
- **Download CSV:** Item, Supplier, Sub group, Entries, Qty on invoices (kg), Entry nos.

**Other details:**
- Not-mapped rows get a pale amber background.
- Read-only users see the sub group as text instead of a select.
- Note under the table: "Entries named only in a CusDec description, with no invoice attached, are not listed: attach their invoices to map them."

## 6. Changes elsewhere in the app

1. **Import Register, CusDec dropdown (invoice lines).** For each Fish Feed line, the Sub group select becomes:
   - `""` labelled **"Item map: X"** (or **"Default: X"** when not mapped). This clears the line's own `sg`.
   - **"Marine Fish Feed (this line only)"** and **"Hatchery and Nursery Feed (this line only)"**. These set `line.sg`.
   - When neither the line nor the map has a value, show a small "not mapped" link to the mapping page.
2. **Splitting an import line.** It is split when its assigned invoice lines' sub groups (by `lineSg`, falling back to the default) include both kinds.
   - The two parts are `<id>~H` and `<id>~M`, labelled `<id>-H` and `<id>-M`.
   - Qty and duty are shared by kg share.
   - If all lines are one kind, don't split; set the line's sub group to that kind.
3. **Cancellations against a split line.**
   - If the cancellation's `item` contains "hatch", it goes to `~H`. If it contains "marine", it goes to `~M`.
   - Anything else fills `~M` first, then `~H`, by remaining capacity. Completed cancellations go before planned ones.
   - Keep the per-cancellation allocation so the detail views add up.
4. **MUD FIFO.** For a feed claim, candidate import lines are those whose product (split-aware) equals the claim kind. Don't fall back to other feed lines.
   - The import-line dropdown lists only matching lines, plus one already chosen.
   - When nothing matches, say: "no open import line has the Sub group X; set it on the invoice lines under the CusDec in the Import Register".
5. **By Customs Entry and By Cancellation Entry.** Use a product key: `grp === "Fish Feed" ? product (sub group) : grp`, so fish feed shows as two products.
6. **Backup/export.** Include `feedmap` in the collections exported.

## 7. Current mapping (28 items, also in the data files)

| Supplier | Hatchery and Nursery Feed | Marine Fish Feed |
|---|---|---|
| Skretting (Nutreco Vietnam) | Stella B2-1, B2, B3 | Stella B5, B7, B10 |
| Skretting France | Ori One 1.5 kg | – |
| Growel Feeds (India) | Nutrila 50/14 1.6 mm, 50/16 1.6 mm, 50/14 1.8 mm, 50/16 1.8 mm, 46/14 3.0 mm | Nutrila 46/14 6.0 mm, 43/20 8.0 mm, 45/14 8.0 mm, 43/20 10.0 mm, 45/14 10.0 mm |
| ADM (Archer Daniels Midland VN) | Nutrilis Marine 1 - 2 mm | Nutrilis Marine 1 - 5 mm, 3 - 7 mm, 2 - 10 mm, 3 - 13 mm |
| Pacific Trading Co. (Japan) | Otohime A1, B1, B2, C1 | – |
| Reed Mariculture (USA) | Otohime A1, B1 | – |

The mapping depends on the `cusdocs` data (invoices and their lines) being in the hosted app too. If it isn't there yet, import `collections/cusdocs.json` from **Export all data** first.
