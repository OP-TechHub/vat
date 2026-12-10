# TIEP Import Register: what is not in the app's database

Prepared 26 Nov 2026 for the move to the new system. The app's saved database is the source of truth; this file lists what lives outside it: rules built into the page code, decisions made in chat, corrections agreed but not entered, open questions, and the source files.

The three notes in the claude.ai Project "TIEP Cancellation" (claude/tiep-mud-and-approvals.md, claude/tiep-conversion-standards.md, claude/tiep-import-register-notes.md) are the fuller record. This file adds what they don't cover and gathers the open items in one place.

---

## 1. Where the data lives (for the migration)

| Data | Where it is | In the DB export? |
|---|---|---|
| Imports, cancellations, batches, standards, item master (skumap), invoices and MUD groups, documents, MUD history (mudhist), config | Artifact database | Yes: `collections/*.json` in the app's export zip |
| Logbook export-cancellation history (653 rows, 130 entries), logbook summary, findings, totals | Embedded in the page (`lbdata`); `hist` is keyed by import line (55 lines, 653 rows) | No, it is page code. Exact copy: `embedded/lbdata.json` |
| Export sales list (164 invoices, 82 SKUs, 14 reversed invoices, EXP-1845 merge) | Embedded in the page (`expdata`). Loaded into `invoices` once, the first time an editor opened the page | Its invoices are in `invoices`; exact source copy: `embedded/expdata.json` |
| Uploaded PDFs (approvals, EXP-1845 invoice and packing list) | Artifact asset store | Yes, in the app's zip under `assets/files/`; also copied here under `assets/` |
| Calculated figures (FIFO proposals, outstanding, overdue, liability splits) | Not stored. Worked out by the page each time it loads | Snapshot in the app's zip: `derived/register_calculated_lines.json` and `counts.json` |
| Signed MUD scans, write-off notes, customs entries for older cancellations | Not uploaded to the app | Source copies in `source_files/` where supplied in chat |

**Important for the new system:** the logbook history (`lbdata`) is counted as Completed cancellations by the app even though it is not in the `cancellations` collection. Loading only the DB collections would make every logbook-cancelled entry look open. Load `lbdata.hist` as completed cancellations, or the outstanding figures will be overstated by roughly the logbook's cancelled liability (LKR 587.0M total less LKR 288.7M balance, about LKR 298M excluding VAT).

---

## 2. Rules built into the page code

### Calculation
- **Whole fish (kg)** = export or sale kg ÷ yield of the mapped TIEP product.
- **Raw material** = whole fish kg × (annual approved quantity ÷ production basis). Marine (grow-out) feed uses FCR 2 kg feed per kg fish.
- **Which standard:** chosen by invoice date. TIEP 2024/25 (`STD-TIEP2425`) up to 31.08.2025; TIEP 2025/26 (`STD-WORKING`) from 01.09.2025. The periods are stored on each standard.
- **Pounds:** 1 lb = 0.454 kg. The original lb figure is kept on the line.
- **Rounding:** each claim line rounded to the nearest whole unit, minimum 1 per MUD. Grouping invoices on one MUD reduces the minimum-1 effect.
- **Boxes (cartons):** claimed 1 per box, not by ratio.
- **Yield override per invoice:** an edited yield is stored on the invoice as `yov` (product → yield) and used only for that invoice.
- **Liability** = quantity × duty suspended per unit on the import CusDec (LKR fixed at import, not today's CIF). Matches the 1511 write-off note to the cent.
- **Duty breakup:** CID, PAL, SSCL and other duty from the import line; VAT is deferred VAT. The logbook's liability is CID + PAL + SSCL **without VAT**.
- **VAT on logbook lines is estimated** from the duty templates of similar imports (Summary totals, "estimate" tick). Not confirmed; see open questions.

### FIFO allocation
- Only import lines marked TIEP = "Yes" with suspended duty are used. "No" (duty paid) and "Confirm" lines are skipped.
- Oldest open entry first, one shared pool across all claim lines and all invoices still waiting, in invoice date order.
- Imports dated after the invoice are never proposed, and are flagged if chosen by hand.
- CusDec numbers restart each year, so entries are matched on number plus year.
- Manually changed allocations on a pending invoice are kept as `propAlloc` on the invoice and honoured by later reallocations. Everything else pending is reallocated whenever anything changes.

### Status flow
1. **Calculated** (invoice saved): FIFO proposal only; shows as "Pending confirmation". Nothing reserved.
2. **Save MUD:** writes cancellation lines with status **Planned** (reserves the quantity); invoice status becomes `mud`.
3. **Record cancellation** (write-off note): lines become **Completed**; outstanding duty only falls here.
4. **Withdraw MUD:** deletes the Planned lines and returns the invoice to calculated.
- Local sales are not cancelled one by one: they are grouped into one MUD (`kind: "group"`), posted as type `local` with the group name as batch. The customs entry is not needed when saving a local group MUD.
- Post Cancellation is only for one-off corrections and old cancellations with no invoice.

### Item master confirmation
- An item no. (e.g. EXPORT005) counts as confirmed when any item-master row with that code has `confirmed: true`. Lines whose item is not confirmed are marked NOT CONFIRMED on the MUD form.
- Confirmed on 21 Nov 2026: **EXPORT005, EXPORT010, Export 070, EXPORT025**. These are stored in the DB.

### MUD history (`mudhist`)
- Lines from the June 2025 manual MUDs, keyed `MH-<mud>-<n>`. The Exports Register fills the export entry (E no.) from here when an invoice has none.

---

## 3. Decisions made in chat

- Standard periods applied: TIEP 2024/25 to 31.08.2025; TIEP 2025/26 from 01.09.2025 with no end date. (The 12 Nov conversion-standards note says 31 Mar 2025; that was superseded on 12 Nov when the approvals were loaded.)
- Item master mapping conventions (see the Project note tiep-mud-and-approvals.md, "Export sales list").
- 7372 portions mapped to Skin on CC Portions (32%) under TIEP 2024/25, as on the accepted 1511 MUD.
- Use the TIEP-mapped descriptions from the item master on the system MUD form.
- Page order: Summary, TIEP Status, Import Register, Exports Register, Local Sale Register, Cancellation Ledger, Settings.

---

## 4. Corrections agreed but not entered

Check each against the exported data before closing it.

1. **Cartons H 4069 (14.06.2024, Rs 21,738.15):** was not in the import register when the 1511 MUD was checked. It needs adding so cartons can be claimed. Check `imports.json`.
2. **1511 MUD differences against the write-off note** (MUD Rs 2,353,064 vs write-off Rs 2,356,831.46, difference Rs 3,767.46):
   - S 23519: the MUD claimed Chloramex; customs wrote off RotiGrow (1 L, Rs 5,268.23).
   - S 22481: labelled "Artimiea 23099020, Ltr" on the MUD; it is Artemia Enrichment, HS 2937 9000, KGM.
   - RotiGrow UOM: kg on the MUD, LTR in reality.
   - S 23519 date: MUD 09.04.2023, register 19.10.2023.
   - Marine feed S 7983: MUD over-states by Rs 1,169.10.
3. **June 2025 manual MUDs** (1595, 1596, 1687, 1693, 1698, 1699, 1701, 1704, 1708, 1711, 1719): submitted to customs but not in the TIEP logbook. Their invoices are in the export sales list, so the register treats them as not cancelled. **Risk of a double claim.** They need recording as saved MUDs (or cancellations) with the quantities actually used. Check their invoice status in `invoices.json`: anything still `calculated` is open.
4. **Logbook Check differences** (from 9 Nov, still open): S 16938, S 19930, S 23519 (Batch 28 Chloramex 1.6 vs 2), S 11090 (over-planned by 3.1), S 23352 (duty looks copied from S 22829).
5. **Equipment & spares S-series lines:** none appear in the logbook, so probably not TIEP. Decide and set to "No".
6. **S 23688 and S 23841:** blank logbook sheets; added as "Confirm" and skipped by FIFO until confirmed.
7. **Local-sales batches 27, 29, 30, 31, 32:** Planned under placeholder entries 1–5; the real cancellation entries and duty paid are not entered. Duty payable on the batch 31/32 sheets is blank.
8. **Hatchery feed import lines** are not tagged as hatchery.

---

## 5. Open questions

1. **EXPORT006 (7372 portions):** the register uses 32%; MUD 1595 used 40%. Which is right?
2. **MUD 1595 (E 39645):** skinless at 46% and portions at 40% look swapped. It under-claims about 12,700 kg marine feed against the register.
3. **MUD 1596 (E 37854):** EXPORT010 skin-on fillets 300–400 g at 40%; the approval's Skin On Fillets is 46%.
4. **MUD 1693 / 1698:** printed yields wrong ("Whole Round" 0.032; "Fillets" 0.45) but worked at 32%. Confirm 32%.
5. **VAT on 2022–24 imports:** was VAT deferred under TIEP on those imports? The VAT split for logbook lines is an estimate until this is confirmed.
6. **Approval cover gaps:** nothing covers 27.06.2025–31.08.2025; the 2025/26 approval lapsed 01.09.2026 with no renewal on file.
7. **EXP-1845 (19.10.2026):** no export E no. on the documents; dated after the approval lapsed; 7390/7372 yield 42% (2025/26) vs 32% used on 1511.
8. **Item master:** descriptions without an item no. (the count is in the export's `counts.json`, `itemNos.descriptionsWithoutItemNo`); "to review" mappings still to confirm.
9. **Shortfalls:** Artemia enrichment (from Aug 2025, the minimum of 1 per MUD uses up the open units), Chloramex (about 89 kg short from Oct 2025), cartons (no H/carton entries).
10. **Grouped local MUD documents:** which documents to generate with the system MUD for a local group. You said you'd specify these.
11. Hormones and vaccine bottles have no imports in the register. Approval HS codes differ from some register HS codes (Chloramex, RotiGrow).

---

## 6. Source files (in `source_files/`)

| File | What it is | Used for |
|---|---|---|
| Import_register.xlsx | 140 CusDec lines, Feb 2025 – Nov 2026 | Initial `imports` |
| Imports.xlsx | Import list | Import details |
| Batch_Wise_Local_Sales_Duty_Calculation.xlsx | Local-sales batch plan | `batches`, local cancellations |
| TIEP_Logbook_2026-11-09_original.xlsx | Manual TIEP logbook, first copy (9 Nov) | First `lbdata` load, logbook-only imports IMP-0151 to IMP-0223 |
| TIEP_Logbook_2026-11-20_morning.xlsx | Updated logbook (20 Nov, 10:15) | Superseded the same day |
| TIEP_Logbook_2026-11-20_corrected.xlsx | Corrected logbook (20 Nov, 13:00) | **Current** `lbdata` |
| TIEP_CLaim_Standards.xlsx | Team-approved conversion formulas | `standards` |
| TIEP_SKUs.xlsx | Invoice items → TIEP items | `skumap` SKU-0001 to SKU-0172 |
| Export_Sales.xlsx | Export invoices May 2025 – 3 Nov 2026 | `expdata`, SKU-0173 onwards |
| JUNE_2025_MUD.zip | 11 manual MUD PDFs + JUNE - MUD FORM.xlsx | `mudhist`, mapping vs MUD analysis |
| EXPOP_1511 MUD form, packing list, write-off note | Accepted MUD for 1511/EXP/OP | Checks in section 4 |
| TIEP approvals 2024/25 and 2025/26 | Customs approvals | `documents` DOC-0001, DOC-0002 |
| EXP1845 commercial invoice, packing list | EXP-1845 documents | `invoices` INV-EXP-1845 |
| TIEP_Item_Mapping_vs_MUD.xlsx | Mapping vs previous MUD analysis (built in chat) | Reference only |
