# Prompt for a Claude chat artifact (VAT section only)

Attach these to the chat with the prompt: `SPEC.md`, `VAT Return_Upload 1.xlsx`, and the blank templates in `templates/` (ledger, IRD schedule, export sales).

---

Build me an interactive artifact (a single-file React app) of the VAT section of my
"VAT Input Claims Register". It is for a Sri Lankan company: tax year April–March,
money in LKR. The attached SPEC.md describes the full web app. Build ONLY the VAT
module (sections 2–5c, 6 and 8 of the spec). Ignore Registers, TIEP, Members, Log,
Supabase, auth and permissions.

GENERAL
- One page with a header: company name (editable text), tax-year selector
  (e.g. 2026/27 = Apr 2026–Mar 2027), and these tabs in this order:
  Summary | Invoice listing | IRD input schedule | Export reconciliation |
  Import Register | VAT reconciliation | Return filing | IRD status | Schedule submissions
- Keep all data in persistent artifact storage (window.storage) so it survives a
  reload. Add "Export all data (JSON)" and "Import data (JSON)" for backup, and
  "Clear all data" with a confirm.
- Use SheetJS (xlsx) in the browser to read .xlsx/.xls/.csv and to write Excel.
- Uploads: find the header row within the first 15 rows, match columns by heading
  text (not position), accept Excel serial dates and dd.mm.yyyy / dd/mm/yyyy /
  yyyy-mm-dd. Every upload shows a preview first (rows found, total, rows skipped,
  rows that will be replaced), then Confirm. Each upload panel has "Download template".
- Money: 2 decimals, thousands separators, right-aligned, tabular numerals.
  Return cages are shown in whole rupees.
- Every row table has a filter box under each column heading: contains-match on text,
  >, <, ranges on numbers, "blank" for empty cells, yes/no for Yes/No columns. Totals
  follow the filtered rows. Add a "Clear filters" button.
- Tables must stay fast with a few thousand rows (paginate or virtualise).
- Clean, professional design: neutral colours, status pills (green / amber / red).

CORE RULE – CLAIM STATUS
- A ledger invoice is Claimed when its External Document No. equals a Tax Invoice No
  on any month's IRD schedule, compared after trimming, upper-casing and removing all
  whitespace. The claimed month is that schedule's return month (the earliest if several).
- Per-invoice manual override: a specific claimed month, or force "Not claimed".
  Auto applies when neither is set. Status is always derived, never stored.

TABS
1. Summary – tiles: ledger input VAT, claimed, not claimed, unclaimed with original
   invoice held (amount + count each). Month-wise table by posting date. "VAT return vs
   ledger" per return month. Matrix of posting month × claimed month, with Not claimed
   and Total columns.
2. Invoice listing – columns: invoice no., posting date, vendor, external doc no.,
   description, amount, original VAT invoice (Yes/No/blank, inline editable), status
   pill, claimed month (Auto / month / Not claimed, inline editable). Filters: month,
   status, original invoice, text search; count + total of the filtered rows. Upload a
   month: take only rows posted in that month, sum duplicate invoice numbers, and keep
   original-invoice marks and overrides when a month is re-uploaded.
   Ledger format: sheet "Invoice Listing"; Invoice No. (or Document No.), Posting Date,
   Vendor Name, External Document No., Description, Amount (LCY).
3. IRD input schedule – month selector; lines with a "Ledger invoice" column (matched
   invoice no. or "Not in ledger list"); totals. Inline columns "Ledger availability"
   (None / Available in ledger / Not available in ledger) and "Ledger reference" (text),
   kept on re-upload by tax invoice no. Upload: if the file has several months, keep
   only the chosen month; if VAT Amount is blank use 18% of the value.
   Format: Month, Serial No, Invoice Date, Tax Invoice No, Supplier's TIN, Name of the
   Supplier, Description, Value of purchase, VAT Amount.
4. Export reconciliation – column groups as in spec 4a: sales report (Invoice No, Month,
   Amount FC USD/EUR, Ex.rate, Net Sales), as per customs (CusDec No, Date, Month,
   Currency, Customs rate, Invoice value, Custom Value), differences (Exchange difference
   = Custom Value − Net Sales, derived; Short shipment; Sales reversed; Updated in custom
   report). Customs columns inline editable; Custom Value = invoice value × customs rate,
   recalculated on edit. From/to month view with month subtotals and a grand total.
5. Import Register – one row per CusDec item, grouped by CusDec month: declaration
   (CusDec no, date, month, invoice no), item (item no, HS code, description, supplier,
   UOM, qty), values (currency, rate, invoice value, customs value), taxes (CID, PAL,
   SSCL each with MP code, Value for VAT, VAT amount, VAT type/code), "To complete" tag
   and Remarks. Entries come from a spreadsheet upload or "Add entry" by hand (no PDF
   reading). Month subtotals + grand total.
6. VAT reconciliation – "Upload VAT return data" from the attached VAT Return_Upload
   workbook (upsert every period in the file). Left panel per month: submission date and
   every cage in return order (A, 0, B/2, C/2A, 3, D, D1, E, E1; H, 4, 5, I, 6, J, K, J2,
   8, 8A, 10; 11, 12, 15, 16, Q, R2, 17, 18), all editable. Right panel with months as
   columns: the entered cages plus calculated 7 = 4+5+6, 9 = 7−8, available = 9+10,
   13 = 11+12, 14 = 9+10−13; checks cage 15 less (13−3−8A), cage 18 less (16−17−15);
   exempt ratio test (7 × E ÷ (D+E), cage 8 less computed, K × E ÷ (D+E), cage 8A less
   computed, implied rate K ÷ J); schedule VAT total vs local purchases tax; claimed from
   ledger; D less export reconciliation net sales; H less Import Register total; I less
   IRD schedule value. Differences under Rs 1 count as agreed; highlight larger ones.
7. Return filing – every period from Jan 2020 to the current month, newest first (not
   limited to the tax year). Columns: period code (IRD YYQM, e.g. Aug 2026 = 2632),
   period, submitted on, data uploaded (Yes when return figures exist), return uploaded,
   acknowledgement uploaded. Attach the return and acknowledgement files (store them as
   data URLs; Open / Replace / Remove). Filter: all, or only periods with something missing.
8. IRD status – same periods. Columns: period code, period, deferred import VAT (cage 4),
   refund due (cage 15), net refund (cage 18 negated, highlighted when tax is payable),
   status (Credit voucher received / Credit voucher pending / Information under
   submission / RMI Form Received, plus statuses the user adds), voucher date, voucher
   value, voucher attachment (editable once the status is received), remarks, last
   updated. Totals row.
9. Schedule submissions – one row per period code (YYQM, M = 0 for a quarter), newest
   first. Columns as in spec 5c (Selected, Deferred input VAT, Sch 1–7, Schedules
   submitted "n of 6", SVAT 06, RMI, Return availability, CusDecs availability, Remarks)
   with status pills, the worked-out columns and a "Periods submitted" totals row.
   Upload / download the workbook, Add next period, Delete period, inline edits.

EXCEL EXPORT
- "Export to Excel" button: sheets Invoice Listing (with status and claim month),
  IRD Submitted Input, VAT Returns, Export Reconciliation, Import Register.

SAMPLE DATA
- Include a "Load sample data" button with about 30 ledger invoices, 15 schedule lines
  (some matching), and one month of return figures, so every tab can be tried at once.

Build it step by step: first the shell, storage, Invoice listing, IRD input schedule
and Summary, then show me. After I check those, add the remaining tabs.
