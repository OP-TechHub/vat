# TIEP Import Register – changes since the migration pack (26 Nov 2026)

Baseline: the migration pack of **26 Nov 2026** (page as of that morning). Everything below was added to the claude.ai artifact after that, in order. Latest published version: **1796727994-ba27** (08 Dec 2026).

If your hosted app was built from a later export, skip the items dated before it. Embedded data (`lbdata`, `expdata`) has **not** changed since the pack.

Files in this pack:
- `TIEP_changes_since_2026-11-26.md` – this list (what, data model, rules).
- `code_appendix.js` – the key functions copied verbatim from the current page.
- `page_2026-11-26.html` and `page_2026-12-08.html` – the whole page before and after, for a diff.

**Data:** take the current data with **Settings → General & Documents → Export all data**. That zip now includes the new `cusdocs` and `feedmap` collections, and the 89 invoice PDFs (as assets linked from `cusdocs.files[].id`).

---

## Summary of data changes

| Collection | Change | IDs |
|---|---|---|
| `standards` | 2 docs updated: P01 packing added | `STD-TIEP2425` (v4), `STD-WORKING` (v3) |
| `imports` | +43 local purchases (H-series) | `IMP-LP-<year>-H<no>`, all with `lineId:"Local"` |
| `cancellations` | +2 opening cancellations | `OPEN-H4069-1`, `OPEN-H4567-1` |
| `cusdocs` (new) | +89 supplier invoices under CusDecs | `CD-<cusdec without spaces>-<year>`, e.g. `CD-S7983-2024` |
| `feedmap` (new) | +28 fish feed item → sub group | `FM-<supplier>-<item>` slug |
| assets | +89 invoice PDFs (one per CusDec) | referenced from `cusdocs.files[].id` |

No other records were edited.

---

## 1. Export tools (26 Nov)

Settings → General & Documents gets two read-only tools:
- **Export all data**: a zip of every collection, embedded data, assets and counts.
- **Confirm Export Mapping → Download .md**: the confirmed item mapping as Markdown.

They're UI only, so port them only if useful.

## 2. P01 packing in Conversion Standards and MUD (1 Dec)

- **Standards data.** Each standards doc gets three fields:
  - `packing`: a list of specs `{spec, ffItem, product, name, outputKg, items:[{material,size,uom,conversion,hs,annualQty,unitPrice,value}]}`, taken from Annexure P01 of each approval.
  - `packingTotals`.
  - `packingSource`.
- **Rates.** `pkRates(st)` gives the packing rate per product and HS as a weighted average: Σ annualQty / Σ outputKg.
- **MUD claims.** `mudCompute` adds one claim per packing HS:
  - Each claim has `basis:"packing"`, `uom:"Nos"`, `grp:"Packaging"` and a label from `PK_HS`.
  - The old default "Cartons" MUD line is removed.
  - The boxes line is skipped when packing exists.
- **Candidate import lines** for a packing claim (`mudCands`, `byHs`):
  - The HS code must match the claim's HS.
  - `dsus >= 0`, so zero-liability lines are allowed.
  - The line must not be pending.
  - The UOM must not be KGM, KGS or KILO.
- **Ratio text** on postings reads `"x.xxxx per kg product (P01)"`.
- **Display.** The standards page has a new section 3, "Packing (P01)" (`renderStdPacking`).
- **Known gap:** folding cartons with HS 4819 2000 don't match P01's 4819 1000.

## 3. H-series local purchases (2 Dec, 7 Dec)

- **New lines.** 43 imports with IDs `IMP-LP-<year>-H<no>` and `src:"local purchase"`. Each has:
  - `exDate`: the listing's expiry date.
  - `listBalQty` and `listLiability`.
  - `lineId:"Local"`.
- **Due date.** In `compute()`: `due = na ? null : (r.exDate ? dnum(r.exDate) : dn + period)`. Each local line's own expiry is its due date.
- **Regime.** A line counts as TIEP if its CusDec starts with "S" **or** `lineId === "Local"`.
  - The Line ID cell shows "Local", and you can search for it.
  - In the CSV the regime reads "TIEP - local purchase".
- **Opening cancellations.** Two `mode:"opening"` cancellations, for H 4069 and H 4567, carry what was set off before the register existed.
- **Flagged:** the date of H 6123 looks wrong.

## 4. Invoices under each CusDec: `cusdocs` (8 Dec)

**Collection `cusdocs`**, one doc per CusDec:
```
{ cusdec, year, regIds[], supplier, invNo, invDate, impRef, hs,
  lines:[{product, qty, unit, note, sg?, regId?}],
  totalKg, totalUnit, status: "match"|"check"|"missing", check,
  files:[{id, name, size, at, src}], src, addedAt, addedFrom }
```

**Import Register: CusDec "+" dropdown.**
- Shows the invoice header, the check result, and the invoice lines (product, qty, unit, Sub group, note).
- Lists the attached PDFs and has an **Attach invoice** button (`cdAttach`). That uploads the file, then updates or creates the cusdoc.
- An "Import line" column appears when the CusDec has several register lines.
- **Line → register line assignment** (`cdAssign`):
  - An explicit `l.regId` wins.
  - Otherwise lines are assigned greedily in register item order.

**New register columns:** HS code, Supplier, Sub group.
- Supplier comes from `supOf(r)`: the invoice supplier, otherwise the register's.
- The table now has 21 columns: Line ID, FIFO, CusDec, Date, HS code, Description, Supplier, Group, Sub group, Cancel?, UOM, Qty, Cancelled, Planned, Pending, Balance, Progress, Suspended, Outstanding, Due, Status.

The Summary group sub-rows also show the supplier.

## 5. Sub group per invoice line, and splitting an import line (8 Dec)

**Choosing a sub group**
- For Fish Feed lines only, each invoice line has a sub group: Marine Fish Feed or Hatchery and Nursery Feed.
- Other groups use their main group as their sub group.

**Splitting**
- When one register line has invoice lines of both kinds, `splitParts(r)` turns it into two virtual rows in `compute()`:
  - IDs `<id>~M` and `<id>~H`, labelled `<id>-M` and `<id>-H`.
  - Qty and duty fields are shared by kg share (`feedMix`, `lineKg`).
- When all of a line's invoice lines are one kind, the line is not split; its `ftype` is set (`singleSg`).

**Cancellations against a split line** (in `compute()`, see appendix)
- The cancellation's `item` decides the part: text containing "hatch" goes to `~H`, text containing "marine" goes to `~M`.
- Anything else, such as logbook exports, fills `~M` first, then `~H`, by remaining capacity. Completed cancellations go before planned ones.
- Each cancellation's allocation is recorded in `S.calloc`. `canRows()` uses it, so the detail views add up.

**Lookups** go through `calcRow(id)`, which maps a parent ID to its first part.

## 6. Naming: Hatchery and Nursery (8 Dec)

- **Labels.**
  - The stage "Hatchery" is now "Hatchery and Nursery" (`stg()`).
  - The feed type "Hatchery Feed" is now **"Hatchery and Nursery Feed"** (`HNF`).
- **Legacy values.** Values saved as "Hatchery Feed" (imports `ftype`, cusdoc `l.sg`, MUD `kind`) are normalised on read with `fk()`. No data migration is needed.
- **Conversion Standards table.** It gets a **Sub group** column (`stdSub(m)`):
  - Fish Feed grow-out lines show Marine Fish Feed.
  - Other fish feed lines show Hatchery and Nursery Feed.
  - Other items show their register group.
- The MUD line labels in saved standards are not renamed. That keeps printed MUDs unchanged.

## 7. MUD form: feed claims follow the sub group strictly (8 Dec)

- **Labels.** Claims show "Marine Fish Feed" and "Hatchery and Nursery Feed" (`mudLbl`).
  - Saved MUDs keep their saved label.
  - Saved allocations, `propAlloc` and form items are matched by normalised label (`sameLbl`, `lblGet`).
- **FIFO** (`mudCands`): a feed claim takes only import lines whose product (`prodOf(r)`, split-aware) equals the claim's kind.
  - The old fallback ("any feed line not described as MARINE") is removed.
- **Import line dropdown.** It lists only lines of the matching sub group (`kindOk`), plus a line already chosen.
- **Message when nothing matches:** "no open import line has the Sub group …; set it on the invoice lines under the CusDec in the Import Register".

## 8. Fish Feed Item Mapping page (8 Dec)

The page sits under Settings, after Conversion Standards (route `#feedmap`).

**Collection `feedmap`**
- Doc ID: `fmKey(supplier, item)`. That's `"FM-" + slug(supplier + "-" + item)`, cut to 140 characters.
- Data: `{item, supplier, sg, at, by, src?}`.
- `sg` is `"Marine Fish Feed"`, `"Hatchery and Nursery Feed"` or `""`.

**Item names** come from `normItem(product)`:
- A leading "Fish feed " is removed.
- A trailing "(hatchery fish feed)" is removed.
- "Otohime X1 …" becomes "Otohime X1".

**The page**
- Lists every fish feed item found on invoice lines whose register line is in group Fish Feed (`fmItems`), plus any saved map docs.
- Each row shows supplier, entries, qty on invoices, entry numbers, and how many lines have their own choice.
- Each item has a selection: Not mapped, Marine Fish Feed, or Hatchery and Nursery Feed.
- There are search and Show filters, a **Save item list** button that saves unsaved items with `sg:""`, and a CSV download.

**Precedence** for a line's sub group (`lineSg`):
1. The line's own `l.sg`, if set.
2. The item map.
3. The import line's default (`prodOf`).

**CusDec dropdown options** for each line:
- "Item map: X" or "Default: X", which clears `l.sg`.
- "Marine Fish Feed (this line only)".
- "Hatchery and Nursery Feed (this line only)".

**Current mapping (28 items):**
- **Hatchery and Nursery Feed:**
  - Stella B2-1, B2, B3.
  - Ori One 1.5 kg.
  - Nutrila 50/14 and 50/16 at 1.6 and 1.8 mm, and Nutrila 46/14 3.0 mm.
  - Nutrilis Marine 1–2 mm.
  - All Otohime (Pacific and Reed).
- **Marine Fish Feed:**
  - Stella B5, B7, B10.
  - Nutrila 46/14 6.0 mm, 43/20 8 and 10 mm, 45/14 8 and 10 mm.
  - Nutrilis Marine 1–5, 3–7, 2–10 and 3–13 mm.

Result: 18 import lines are split, and 14 are entirely Hatchery and Nursery Feed.

## 9. TIEP Status pages split fish feed by sub group (8 Dec)

**By Customs Entry and By Cancellation Entry**
- Products are keyed by `mxG(r)`: the sub group for Fish Feed, the group for everything else.
- The product list is `PRODUCTS`, in place of `GROUPS`. "Fish Feed" appears as two products.
- The supplier column uses `supOf(r)`.
- Expanded cancellation details and the cancellation-entry view resolve split parents through `canRows()`, using the `S.calloc` allocation. Details add up to the Cancelled and Planned cells. Duty is split pro rata.

---

## Open questions (from the chat, not yet decided)

- **S 34235:** the register says 243,000 kg and the invoice 54,000 kg. 243,000 is S 3192's quantity.
- **Wrong units:**
  - S 18978 is held in LTR but is kg.
  - S 27775 is LTR in the register and kg on the invoice.
- **S 28346:** Hatchery Feed claims from the batch plans (4,259 kg set off, 15,828 kg planned) sit on an entry whose invoice holds only marine feed. The user chose to leave them as they are.
- **Fish feed entries with no invoice attached, which stay Marine by default:**
  - S 27020, S 5329, S 18033, I 30831.
  - S 4640, S 11719, S 15341, S 15346, S 15528.
  - 20 old logbook entries.
- Folding cartons with HS 4819 2000 against P01's 4819 1000.
- Main raw-material matching basis: the user will advise.
