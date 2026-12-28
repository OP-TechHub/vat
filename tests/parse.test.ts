import { describe, expect, it } from "vitest";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import * as XLSX from "xlsx";
import { customsTemplateWorkbook, parseCustoms, parseDocumentIndex, parseExport, parseLedger, parseReturnWorkbook, parseSchedule, templateWorkbook, UploadError } from "@/lib/parse";
import { kindFromText, kindsFromText, matchDocuments, missingFiles, periodFromText } from "@/lib/matchDocuments";
import { monthsBetween, periodCode } from "@/lib/format";

const root = path.resolve(__dirname, "..");
const read = (p: string) => new Uint8Array(readFileSync(path.join(root, p)));
const headersOf = (wb: XLSX.WorkBook) =>
  XLSX.utils.sheet_to_json<string[]>(wb.Sheets[wb.SheetNames[0]], { header: 1 })[0];

describe("templates/", () => {
  it("ledger template headings are recognised (no data rows, so the parser reports none)", () => {
    expect(() => parseLedger(read("templates/Ledger invoice list template.xlsx"), "2026-04")).toThrow(
      /No rows for Apr 2026 were found in sheet “Invoice Listing”\./,
    );
  });
  it("schedule template headings are recognised", () => {
    expect(() => parseSchedule(read("templates/IRD input schedule template.xlsx"), "2026-04")).toThrow(
      /No rows for Apr 2026 were found in sheet “IRD Input Schedule”\./,
    );
  });
  it("the downloadable templates match the files in templates/ exactly", () => {
    const led = XLSX.read(read("templates/Ledger invoice list template.xlsx"), { type: "array" });
    const sch = XLSX.read(read("templates/IRD input schedule template.xlsx"), { type: "array" });
    expect(templateWorkbook("ledger").SheetNames).toEqual(led.SheetNames);
    expect(headersOf(templateWorkbook("ledger"))).toEqual(headersOf(led));
    expect(templateWorkbook("schedule").SheetNames).toEqual(sch.SheetNames);
    expect(headersOf(templateWorkbook("schedule"))).toEqual(headersOf(sch));
  });
  it("a file with wrong headings is rejected with a clear message", () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["Foo", "Bar"], [1, 2]]), "Sheet1");
    const buf = XLSX.write(wb, { type: "array", bookType: "xlsx" });
    expect(() => parseLedger(buf, "2026-04")).toThrow(UploadError);
    expect(() => parseLedger(buf, "2026-04")).toThrow(/Posting Date column heading/);
    expect(() => parseSchedule(buf, "2026-04")).toThrow(/Tax Invoice No column heading/);
  });
});

describe("parseLedger", () => {
  const buf = read("tests/fixtures/ledger-mixed.xlsx");

  it("picks the Invoice Listing sheet, finds the header row and matches columns by heading", () => {
    const p = parseLedger(buf, "2026-04", 3);
    expect(p.sheet).toBe("Invoice Listing");
    expect(p.rows.map((r) => r.invoice_no)).toEqual(["PPINV-0005748", "PPINV-0005326", "PPINV-0005024", "PPINV-0005999"]);
  });

  it("accepts serial, dd.mm.yyyy, dd/mm/yyyy and yyyy-mm-dd dates", () => {
    const p = parseLedger(buf, "2026-04");
    const by = Object.fromEntries(p.rows.map((r) => [r.invoice_no, r]));
    expect(by["PPINV-0005748"].posting_date).toBe("2026-04-01");
    expect(by["PPINV-0005326"].posting_date).toBe("2026-04-02");
    expect(by["PPINV-0005024"].posting_date).toBe("2026-04-03");
    expect(by["PPINV-0005999"].posting_date).toBe("2026-04-08");
  });

  it("sums duplicate invoice numbers and keeps the first row's details", () => {
    const p = parseLedger(buf, "2026-04");
    const dup = p.rows.find((r) => r.invoice_no === "PPINV-0005024")!;
    expect(dup.amount_lcy).toBe(10516.44);
    expect(dup.posting_date).toBe("2026-04-03");
    expect(dup.description).toBe("SLPA - RENT");
  });

  it("keeps only the chosen month, counts the rest as skipped, and ignores blank rows", () => {
    const p = parseLedger(buf, "2026-04", 3);
    expect(p.skipped).toBe(2);
    expect(p.total).toBe(23959.44); // 4518 + 8923.5 + 10516.44 + 1.5, rounded to cents
    expect(p.text).toBe(
      "Sheet “Invoice Listing”: 4 rows for Apr 2026, input VAT 23,959.44. 2 rows outside this month were left out. Saving replaces the 3 rows already held for this month.",
    );
  });

  it("trims text, strips thousands separators and fills optional columns", () => {
    const p = parseLedger(buf, "2026-04");
    const r = p.rows.find((x) => x.invoice_no === "PPINV-0005326")!;
    expect(r.external_doc_no).toBe("41804");
    expect(r.amount_lcy).toBe(8923.5);
    expect(r.source_amount).toBe(8923.5);
    const blank = p.rows.find((x) => x.invoice_no === "PPINV-0005999")!;
    expect(blank.vendor_name).toBe("");
    expect(blank.external_doc_no).toBe("");
    expect(blank.source_amount).toBe(0);
  });

  it("takes May from the same file", () => {
    const p = parseLedger(buf, "2026-05");
    expect(p.rows.map((r) => r.invoice_no)).toEqual(["PPINV-0006000"]);
    expect(p.skipped).toBe(6); // 4 April rows (incl. the duplicate), 1 March row, 1 April row without vendor
  });

  it("reports when nothing matches the month", () => {
    expect(() => parseLedger(buf, "2026-07")).toThrow(/No rows for Jul 2026 .* \(7 rows belong to other months\)\./);
  });

  it("accepts CSV with the Document No. and plain Amount headings", () => {
    const p = parseLedger(read("tests/fixtures/ledger-docno.csv"), "2026-05");
    expect(p.rows).toEqual([
      { invoice_no: "PINV-1", posting_date: "2026-05-01", user_id: "OP\\ADMIN", vendor_name: "", external_doc_no: "", description: "", amount_lcy: 1000, source_amount: 0 },
      { invoice_no: "PINV-2", posting_date: "2026-05-31", user_id: "OP\\ADMIN", vendor_name: "", external_doc_no: "", description: "", amount_lcy: 2000.56, source_amount: 0 },
    ]);
    expect(p.skipped).toBe(1);
  });

  it("reads the User ID of each invoice", () => {
    const p = parseLedger(buf, "2026-04");
    expect(Object.fromEntries(p.rows.map((r) => [r.invoice_no, r.user_id]))).toEqual({
      "PPINV-0005748": "OP\\HASITH",
      "PPINV-0005326": "OP\\PUBUDU",
      "PPINV-0005024": "OP\\HASITH",
      "PPINV-0005999": "OP\\NIMAL",
    });
  });

  const sheet = (rows: (string | number)[][]) => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), "Invoice Listing");
    return XLSX.write(wb, { type: "array", bookType: "xlsx" });
  };

  it("rejects a file without a User ID column: it is mandatory", () => {
    const buf = sheet([["Invoice No.", "Posting Date", "Amount (LCY)"], ["PI-1", "2026-04-02", 10]]);
    expect(() => parseLedger(buf, "2026-04")).toThrow(/User ID column .* mandatory/);
  });

  it("rejects a month with a blank User ID, naming the invoices; other months' blanks do not matter", () => {
    const buf = sheet([
      ["Invoice No.", "Posting Date", "User ID", "Amount (LCY)"],
      ["PI-1", "2026-04-02", "OP\\A", 10],
      ["PI-2", "2026-04-03", "", 20],
      ["PI-3", "2026-04-04", " ", 30],
      ["PI-4", "2026-05-01", "", 40],
    ]);
    expect(() => parseLedger(buf, "2026-04")).toThrow(/User ID is mandatory but is blank on 2 rows for Apr 2026 \(PI-2, PI-3\)/);
    expect(() => parseLedger(buf, "2026-05")).toThrow(/blank on 1 row for May 2026 \(PI-4\)/);
  });
});

describe("parseSchedule", () => {
  const buf = read("tests/fixtures/schedule-multi.xlsx");

  it("keeps only the chosen month when the Month column has several months", () => {
    const p = parseSchedule(buf, "2026-04", 0);
    expect(p.sheet).toBe("IRD Input Schedule");
    expect(p.rows.map((r) => r.tax_invoice_no)).toEqual(["INV-A1", "INV-A2"]);
    expect(p.skipped).toBe(2); // the May row and the row with a value but no invoice number
    const m = parseSchedule(buf, "2026-05");
    expect(m.rows.map((r) => r.tax_invoice_no)).toEqual(["INV-M1"]);
  });

  it("uses 18% of the value when VAT Amount is blank", () => {
    const p = parseSchedule(buf, "2026-04");
    expect(p.rows[0].vat_amount).toBe(180);
    expect(p.rows[1].vat_amount).toBe(360);
    expect(p.total).toBe(540);
  });

  it("renders Excel-serial invoice dates as dd.mm.yyyy and keeps text dates as written", () => {
    const p = parseSchedule(buf, "2026-04");
    expect(p.rows[0].invoice_date).toBe("01.04.2026");
    expect(p.rows[1].invoice_date).toBe("05-Apr-2026");
    expect(p.rows[0].serial_no).toBe("1");
    expect(p.rows[0].supplier_tin).toBe("100000000-7000");
    expect(p.rows[0].supplier_name).toBe("Supplier A");
  });

  it("builds the preview text", () => {
    const p = parseSchedule(buf, "2026-04", 40);
    expect(p.text).toBe(
      "Sheet “IRD Input Schedule”: 2 rows for Apr 2026, VAT 540.00. 2 rows outside this month were left out. Saving replaces the 40 rows already held for this month.",
    );
  });

  it("takes every row when there is no Month column, numbering serials when missing", () => {
    const p = parseSchedule(read("tests/fixtures/schedule-plain.csv"), "2026-09");
    expect(p.rows.map((r) => r.serial_no)).toEqual(["1", "2"]);
    expect(p.rows[0].tax_invoice_no).toBe("ABC 123"); // kept as written; matching normalises whitespace in SQL
    expect(p.rows[0].purchase_value).toBe(1000);
    expect(p.rows[0].vat_amount).toBe(180);
    expect(p.rows[1].vat_amount).toBe(360);
    expect(p.skipped).toBe(0);
  });

  it("rejects a month with no rows", () => {
    expect(() => parseSchedule(buf, "2026-06")).toThrow(/No rows for Jun 2026/);
  });
});

describe("parseExport", () => {
  // Mirrors the export reconciliation workbook: a group-heading row, then the column headings,
  // invoice rows and a month subtotal row with the month label in the Invoice No column.
  const sheet = (rows: unknown[][], name = "Export Reconciliation") => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.aoa_to_sheet([
        ["DETAILS IN SALES REPORT", "", "", "", "", "AS PER CUSTOMS", "", "", "", "", "", "", "DIFFERENCES"],
        [
          "Invoice No", "Month", "Amount FC(FOB) USD / EUR", "Ex.rate", "Net Sales (A)",
          "Cusdec No", "Date", "Month", "Currency Type", "Ex. Rate Custom LKR", "Invoice Vale as Per USD / EUR", "Custom Value",
          "Exchange Difference (1)", "Short Shipment (3)", "Sales Reversed in the Month (4)", "Updated in Custom Report",
        ],
        ...rows,
      ]),
      name,
    );
    return XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
  };
  const buf = sheet([
    ["1715/EXP/OP", "July", 1486.25, 261.56, 388742, 30417, "", "", "USD", 298.7277, 1486.25, 443984, 55241.7, "", "", ""],
    ["1716/EXP/OP", "July", 127.87, 261.56, "", "30588", "12.07.2026", "July", "EUR", 304.1918, "", "", "", 10, "", "Yes"],
    ["1721/EXP/OP", "July", 6916.37, 261.56, 1809040, "", "", "", "", 304.1885, 6916.37, "", "", "", "", ""],
    ["1800/EXP/OP", "August", 100, 300, 30000, "", "", "", "USD", "", "", "", "", "", "", ""],
    ["", "", "", "", "", "", "", "", "", "", "", "", "", "", "", ""],
    ["July 2026", "", 8530.49, "", 2197782, "", "", "", "", "", "", "############", 55241.7, "", "", ""],
  ]);

  it("picks the export sheet, finds the heading row under the group row and keeps only the chosen month", () => {
    const p = parseExport(buf, "2026-07", 2);
    expect(p.sheet).toBe("Export Reconciliation");
    expect(p.rows.map((r) => r.invoice_no)).toEqual(["1715/EXP/OP", "1716/EXP/OP", "1721/EXP/OP"]);
    expect(p.skipped).toBe(1);
    expect(p.text).toMatch(/3 rows for Jul 2026, net sales 2,231,227\.68/);
    expect(p.text).toMatch(/replaces the 2 rows/);
  });

  it("reads the sales columns and the customs columns, telling the two Month and Ex.rate columns apart", () => {
    const by = Object.fromEntries(parseExport(buf, "2026-07").rows.map((r) => [r.invoice_no, r]));
    expect(by["1715/EXP/OP"]).toMatchObject({
      amount_fc: 1486.25, ex_rate: 261.56, net_sales: 388742, cusdec_no: "30417", currency_type: "USD",
      custom_ex_rate: 298.7277, custom_invoice_value: 1486.25, custom_value: 443984,
    });
    expect(by["1716/EXP/OP"]).toMatchObject({
      cusdec_date: "12.07.2026", cusdec_month: "July", currency_type: "EUR", short_shipment: 10, updated_in_custom_report: "Yes",
    });
  });

  it("fills blank Net Sales from amount x rate and blank Custom Value from invoice value x customs rate", () => {
    const by = Object.fromEntries(parseExport(buf, "2026-07").rows.map((r) => [r.invoice_no, r]));
    expect(by["1716/EXP/OP"].net_sales).toBe(33445.68);
    expect(by["1716/EXP/OP"].custom_value).toBeNull();
    expect(by["1721/EXP/OP"].custom_value).toBe(2103880.22);
    expect(by["1721/EXP/OP"].currency_type).toBe("");
  });

  it("takes the August rows when August is chosen", () => {
    expect(parseExport(buf, "2026-08").rows.map((r) => r.invoice_no)).toEqual(["1800/EXP/OP"]);
  });

  it("accepts a sales report with only the five sales columns", () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.aoa_to_sheet([
        ["Invoice No", "Amount FC (FOB)", "Ex.rate", "Net Sales"],
        ["1/EXP", 10, 300, 3000],
        ["2/EXP", 20, 300, ""],
      ]),
      "Sales",
    );
    const p = parseExport(XLSX.write(wb, { type: "array", bookType: "xlsx" }), "2026-07");
    expect(p.rows).toHaveLength(2);
    expect(p.rows[1]).toMatchObject({ net_sales: 6000, cusdec_no: "", custom_ex_rate: null, currency_type: "" });
  });

  it("the export template matches templates/ and is recognised", () => {
    const tpl = XLSX.read(read("templates/Export reconciliation template.xlsx"), { type: "array" });
    expect(templateWorkbook("export").SheetNames).toEqual(tpl.SheetNames);
    expect(headersOf(templateWorkbook("export"))).toEqual(headersOf(tpl));
    expect(() => parseExport(read("templates/Export reconciliation template.xlsx"), "2026-04")).toThrow(
      /No rows for Apr 2026 were found in sheet “Export Reconciliation”\./,
    );
  });
});

describe("parseReturnWorkbook", () => {
  const serial = (iso: string) => Math.round((Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) - Date.UTC(1899, 11, 30)) / 864e5);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.aoa_to_sheet([
      ["Period code", "", "2632", "2631", "2011", "bad"],
      ["Taxable period", "", serial("2026-08-01"), serial("2026-07-01"), serial("2020-01-01"), "n/a"],
      ["Date of submission (per IRD acknowledgement)", "", serial("2026-09-30"), serial("2026-08-31"), "", ""],
      ["Output tax and supplies", "", "", "", "", ""],
      ["Taxable supplies - value", "A", "", "", "", ""],
      ["Zero rated supplies_Goods", "D", 60976633, 146625597, 1295000, 5],
      ["Exempt supplies", "E", 10162699, 9006627, 8894288, ""],
      ["Imports_Value", "H", 72242911, 56954833, 6709438, ""],
      ["Imports_Deferred tax", "4", 12896924, 10196958, "", ""],
      ["Imports_Upfront tax", "5", 106800, 54912, 536755, ""],
      ["Local purchases_Value", "I", 14298989, 12397163, 633558, ""],
      ["Local purchases_Tax", "6", 2573818, 2231489, 50685, ""],
      ["Total (4+5+6)", "7", 15577542, 12483359, 587440, ""],
      ["Disallowable input tax on imports, other purchases and adjustment", "8", 2225349, 722427, 512779, ""],
      ["Brought forward input tax", "10", "", "", "", ""],
    ]),
    "VAT Reconciliation (2)",
  );
  const buf = XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer;

  it("reads one period per column, oldest first, with the submission date and the mapped cages", () => {
    const p = parseReturnWorkbook(buf);
    expect(p.periods.map((r) => r.return_month)).toEqual(["2020-01-01", "2026-07-01", "2026-08-01"]);
    expect(p.periods[2]).toMatchObject({
      submitted_on: "2026-09-30", zero_rated: 60976633, exempt: 10162699, imports_value: 72242911, imports_deferred: 12896924,
      imports_upfront: 106800, local_value: 14298989, local_tax: 2573818, disallowed: 2225349, brought_forward: 0,
    });
    expect(p.periods[0]).toMatchObject({ submitted_on: null, imports_deferred: 0, local_tax: 50685 });
    expect(p.text).toMatch(/3 periods from Jan 2020 to Aug 2026, 2 with a submission date/);
  });

  it("rejects a workbook without the Taxable period row", () => {
    const other = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(other, XLSX.utils.aoa_to_sheet([["Invoice No", "Amount"], [1, 2]]), "Sheet1");
    expect(() => parseReturnWorkbook(XLSX.write(other, { type: "array", bookType: "xlsx" }))).toThrow(/Taxable period/);
  });

  const real = path.join(root, "VAT Return_Upload 1.xlsx");
  it.skipIf(!existsSync(real))("reads the VAT Return_Upload 1.xlsx workbook: 65 periods, Apr 2026 local tax 1,386,009", () => {
    const p = parseReturnWorkbook(read("VAT Return_Upload 1.xlsx"));
    expect(p.periods).toHaveLength(65);
    expect(p.periods[0].return_month).toBe("2020-01-01");
    expect(p.periods[p.periods.length - 1].return_month).toBe("2026-08-01");
    const apr = p.periods.find((r) => r.return_month === "2026-04-01")!;
    expect(apr.local_tax).toBe(1386009);
    expect(apr.submitted_on).toBe("2026-05-31");
    const aug = p.periods[p.periods.length - 1];
    expect(aug.gross_refund).toBe(13352193);
    expect(aug.net_refund_payable).toBe(-13352193);
    expect(aug.imports_upfront).toBe(106800);
    const sep25 = p.periods.find((r) => r.return_month === "2025-09-01")!;
    expect(sep25.suspended_purchases_tax).toBe(4528641);
    expect(sep25.disallowed_suspended).toBe(352815);
  });
});

describe("periodCode / monthsBetween", () => {
  it("YYQM codes match the workbook", () => {
    expect(periodCode("2026-08")).toBe("2632");
    expect(periodCode("2026-07")).toBe("2631");
    expect(periodCode("2020-01")).toBe("2011");
    expect(periodCode("2020-10")).toBe("2041");
    expect(periodCode("2025-12")).toBe("2543");
  });
  it("lists months inclusive across a year end", () => {
    expect(monthsBetween("2025-11", "2026-02")).toEqual(["2025-11", "2025-12", "2026-01", "2026-02"]);
    expect(monthsBetween("2026-03", "2026-02")).toEqual([]);
  });
});

describe("matching documents to periods", () => {
  it("reads a period from file names in several shapes", () => {
    expect(periodFromText("VAT Return 2026-08.pdf")).toBe("2026-08");
    expect(periodFromText("Ack_202608.pdf")).toBe("2026-08");
    expect(periodFromText("08-2026 return.pdf")).toBe("2026-08");
    expect(periodFromText("VAT Return Aug 2026.pdf")).toBe("2026-08");
    expect(periodFromText("August_2026_ack.pdf")).toBe("2026-08");
    expect(periodFromText("2026 Sep acknowledgement.pdf")).toBe("2026-09");
    expect(periodFromText("Return 2632.pdf")).toBe("2026-08");
    expect(periodFromText("Return 2011.pdf")).toBe("2020-01");
    expect(periodFromText("65_2026-08_2632_VAT-ACK.pdf")).toBe("2026-08");
    expect(periodFromText("Oceanpick VAT return.pdf")).toBeNull();
  });
  it("reads the document kinds: return, acknowledgement, both, or nothing for a draft", () => {
    expect(kindsFromText("VAT Return Aug 2026.pdf")).toEqual(["return"]);
    expect(kindsFromText("65_2026-08_2632_VAT-RTN.pdf")).toEqual(["return"]);
    expect(kindsFromText("Return acknowledgement Aug 2026.pdf")).toEqual(["return", "acknowledgement"]);
    expect(kindsFromText("ACK_2632.pdf")).toEqual(["acknowledgement"]);
    expect(kindsFromText("58_2026-01_2611_VAT-RTN+ACK_SCANNED.pdf")).toEqual(["return", "acknowledgement"]);
    expect(kindsFromText("VAT-RTN + VAT-ACK (one scan)")).toEqual(["return", "acknowledgement"]);
    expect(kindsFromText("58_2026-01_2611_VAT-DRAFT.pdf")).toEqual([]);
    expect(kindsFromText("scan001.pdf")).toEqual([]);
    expect(kindFromText("Return acknowledgement Aug 2026.pdf")).toBe("acknowledgement");
  });
  it("prefers the index over the file name, matches original names too, and reports files not selected", () => {
    const index = [
      { file: "scan001.pdf", alt: "VAT RETURN - AUG 2026.pdf", period: "2026-08", kinds: ["return" as const] },
      { file: "scan002", period: "2026-08", kinds: ["acknowledgement" as const] },
      { file: "both.pdf", period: "2026-01", kinds: ["return" as const, "acknowledgement" as const] },
      { file: "missing.pdf", period: "2026-07", kinds: ["return" as const] },
    ];
    const files = ["VAT RETURN - AUG 2026.pdf", "SCAN002.PDF", "both.pdf", "Ack 2026-07.pdf"];
    expect(matchDocuments(files, index)).toEqual([
      { name: "VAT RETURN - AUG 2026.pdf", period: "2026-08", kind: "return", source: "index" },
      { name: "SCAN002.PDF", period: "2026-08", kind: "acknowledgement", source: "index" },
      { name: "both.pdf", period: "2026-01", kind: "return", source: "index" },
      { name: "both.pdf", period: "2026-01", kind: "acknowledgement", source: "index" },
      { name: "Ack 2026-07.pdf", period: "2026-07", kind: "acknowledgement", source: "name" },
    ]);
    expect(missingFiles(files, index)).toEqual(["missing.pdf"]);
  });
  it("parses an index sheet with file, period and type columns", () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.aoa_to_sheet([
        ["Index of VAT returns"],
        ["File name", "Period", "Type"],
        ["R_2632.pdf", "2632", "Return"],
        ["A_2632.pdf", "Aug 2026", "Acknowledgement"],
        ["R_2631.pdf", 46204, "Return"],
        ["", "", ""],
      ]),
      "Index",
    );
    const rows = parseDocumentIndex(XLSX.write(wb, { type: "array", bookType: "xlsx" }));
    expect(rows).toEqual([
      { file: "R_2632.pdf", period: "2026-08", kinds: ["return"] },
      { file: "A_2632.pdf", period: "2026-08", kinds: ["acknowledgement"] },
      { file: "R_2631.pdf", period: "2026-07", kinds: ["return"] },
    ]);
  });

  const folder = path.join(root, "Standard Named");
  it.skipIf(!existsSync(folder))("matches every file in the Standard Named folder: 65 returns, 30 acknowledgements, 2 drafts skipped", () => {
    const names = readdirSync(folder);
    const indexName = names.find((n) => /index/i.test(n) && /.(csv|xlsx)$/i.test(n))!;
    const index = parseDocumentIndex(read(path.join("Standard Named", indexName)));
    expect(index.length).toBeGreaterThanOrEqual(95);
    const pdfs = names.filter((n) => /.pdf$/i.test(n));
    expect(pdfs).toHaveLength(96);
    const m = matchDocuments(pdfs, index);
    const returns = m.filter((x) => x.kind === "return");
    const acks = m.filter((x) => x.kind === "acknowledgement");
    const none = m.filter((x) => !x.kind);
    expect(returns).toHaveLength(65);
    expect(acks).toHaveLength(30);
    expect(none.map((x) => x.name)).toEqual(["58_2026-01_2611_VAT-DRAFT.pdf", "60_2026-03_2613_VAT-DRAFT.pdf"]);
    expect(m.every((x) => x.period)).toBe(true);
    expect(m.every((x) => x.source === "index")).toBe(true);
    // one return per period, no two files claiming the same slot
    expect(new Set(returns.map((x) => x.period)).size).toBe(65);
    expect(new Set(acks.map((x) => x.period)).size).toBe(30);
    expect(returns.find((x) => x.name === "01_2020-01_2011_VAT-RTN_SCANNED.pdf")?.period).toBe("2020-01");
    expect(missingFiles(pdfs, index)).toEqual([]);
  });
});

describe("customs entries and import reconciliation uploads", () => {
  const sheet = (rows: unknown[][], head: string[], name: string) => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([head, ...rows]), name);
    return XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
  };

  it("parses export customs entries, deriving the month from the date and customs value from rate x value", () => {
    const buf = sheet(
      [
        ["30417", 46217, "1715/EXP/OP", "USD", 298.7277, 1486.25, 443984, "Oceanpick", "Fish"],
        ["30588", "15.07.2026", "1716/EXP/OP", "usd", 304.1918, 127.87, "", "Oceanpick", "Fish"],
        ["30588", "15.07.2026", "1716 /EXP/OP", "USD", 304.1918, 127.87, 38897, "Oceanpick", "Fish (corrected)"],
        ["", "", "", "", "", "", "", "", ""],
        ["Total", "", "", "", "", 1614.12, "", "", ""],
        ["31351", "", "", "USD", 304.1885, 6916.37, "", "", ""],
      ],
      ["Cusdec No", "Cusdec Date", "Invoice No", "Currency", "Ex. Rate", "Invoice Value (FC)", "Customs Value (LKR)", "Consignee", "Description"],
      "CusDec",
    );
    const p = parseCustoms(buf, "export");
    expect(p.sheet).toBe("CusDec");
    expect(p.skipped).toBe(2);
    expect(p.rows).toHaveLength(2);
    expect(p.rows[0]).toMatchObject({
      cusdec_no: "30417", invoice_no: "1715/EXP/OP", cusdec_month: "Jul 2026", currency_type: "USD",
      ex_rate: 298.7277, invoice_value: 1486.25, customs_value: 443984, party: "Oceanpick",
    });
    // the repeated CusDec + invoice keeps the last row; blank customs value is computed
    expect(p.rows[1]).toMatchObject({ cusdec_no: "30588", cusdec_date: "15.07.2026", cusdec_month: "Jul 2026", customs_value: 38897, description: "Fish (corrected)" });
    expect(parseCustoms(sheet([["1", "", "A", "", 300, 10, "", "", ""]], ["Cusdec No", "Date", "Invoice No", "Currency", "Rate", "FOB", "LKR", "Party", "Goods"], "S"), "export").rows[0].customs_value).toBe(3000);
  });

  it("reads the VAT column for import customs entries and rejects a sheet without CusDec numbers", () => {
    const buf = sheet(
      [["I-9001", 46204, "SUP-INV-77", "EUR", 330.5, 1000, 330500, 59490, "Supplier GmbH", "Machinery"]],
      ["Cusdec No", "Date", "Invoice No", "Currency", "Ex. Rate", "Invoice Value (FC)", "Customs Value (LKR)", "VAT Amount", "Supplier", "Description"],
      "Import Entries",
    );
    const p = parseCustoms(buf, "import");
    expect(p.rows[0]).toMatchObject({ cusdec_no: "I-9001", invoice_no: "SUP-INV-77", currency_type: "EUR", vat_amount: 59490, party: "Supplier GmbH" });
    expect(() => parseCustoms(sheet([["x", 1]], ["Invoice No", "Amount"], "S"), "import")).toThrow(/Cusdec No/);
  });

  it("reads the To Complete tag and remarks, and keeps logbook imports without an invoice number", () => {
    const head = ["Cusdec No", "Date", "Invoice No", "Item No", "Customs Value (LKR)", "To Complete", "Remarks"];
    const rows = [
      ["S 23519", "19/10/2023", "", 1, 4531802, "Yes", "From TIEP logbook"],
      ["S 23519", "19/10/2023", "", 2, 0, "Yes", ""],
      ["S 4475", "16/02/2025", "2025-012", 1, 32325285, "", ""],
    ];
    const imp = parseCustoms(sheet(rows, head, "Import Register"), "import");
    expect(imp.rows).toHaveLength(3);
    expect(imp.rows[0]).toMatchObject({ cusdec_no: "S 23519", invoice_no: "", item_no: 1, cusdec_month: "Oct 2023", to_complete: true, remarks: "From TIEP logbook" });
    expect(imp.rows[1]).toMatchObject({ item_no: 2, to_complete: true, remarks: null });
    expect(imp.rows[2]).toMatchObject({ invoice_no: "2025-012", to_complete: false });
    expect(imp.text).toMatch(/2 of them are tagged “To complete”/);
    // exports still need the invoice number, which matches them to the sales report
    expect(parseCustoms(sheet(rows, head, "Export Entries"), "export").rows).toHaveLength(1);
  });

  it("parses an import purchase report with the VAT as per customs column", () => {
    const buf = sheet(
      [
        ["SUP-INV-77", "July", 1000, 328.1, 328100, "I-9001", "", "", "EUR", 330.5, 1000, 330500, 59490, "", "", ""],
        ["SUP-INV-78", "July", 500, 328.1, "", "", "", "", "", "", "", "", "", "", "", ""],
      ],
      ["Invoice No", "Month", "Amount FC (CIF) USD / EUR", "Ex.rate", "Ledger Value (A)", "Cusdec No", "Date", "Month", "Currency Type", "Ex. Rate Custom LKR", "Invoice Value as Per USD / EUR", "Custom Value", "VAT as per Customs", "Short Shipment (3)", "Sales Reversed in the Month (4)", "Updated in Custom Report"],
      "Import Reconciliation",
    );
    const p = parseExport(buf, "2026-07", 0, "import");
    expect(p.kind).toBe("import");
    expect(p.rows[0]).toMatchObject({ invoice_no: "SUP-INV-77", net_sales: 328100, custom_vat_amount: 59490, currency_type: "EUR", custom_value: 330500 });
    expect(p.rows[1]).toMatchObject({ net_sales: 164050, custom_vat_amount: null });
    expect(p.text).toMatch(/ledger value 492,150\.00/);
  });

  it("the import and customs templates match templates/", () => {
    for (const [wb, file] of [
      [templateWorkbook("import"), "Import reconciliation template.xlsx"],
      [customsTemplateWorkbook("export"), "Export customs entries template.xlsx"],
      [customsTemplateWorkbook("import"), "Import customs entries template.xlsx"],
    ] as const) {
      const tpl = XLSX.read(read("templates/" + file), { type: "array" });
      expect(wb.SheetNames).toEqual(tpl.SheetNames);
      expect(headersOf(wb)).toEqual(headersOf(tpl));
    }
  });
});
