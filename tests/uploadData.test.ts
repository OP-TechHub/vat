import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { parseCustoms, parseLedger, parseReturnWorkbook, parseSchedule } from "@/lib/parse";
import { customsDataWorkbook, ledgerDataWorkbook, returnsDataWorkbook, scheduleDataWorkbook } from "@/lib/uploadData";
import { customsEntryMonth } from "@/lib/matchDocuments";
import { canOpenLink, linkTabOfPath, navTabs, permMap, tabOfPath, type TabPermRow } from "@/lib/permissions";
import type { CustomsEntry, Invoice, ScheduleLine, VatReturn } from "@/lib/types";

/** What a browser download would hold: the workbook written to xlsx bytes. */
const bytes = (wb: XLSX.WorkBook) => new Uint8Array(XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer);

const inv = (no: string, date: string, amt: number): Invoice => ({
  id: no,
  company_id: "c",
  invoice_no: no,
  posting_date: date,
  user_id: "OP\\USER-" + no,
  vendor_name: "Vendor " + no,
  external_doc_no: "EXT-" + no,
  description: "Feed",
  amount_lcy: amt,
  source_amount: 0,
  original_invoice: null,
  manual_claim_month: null,
  manual_not_claimed: false,
  updated_at: "",
  updated_by: null,
  auto_claim_month: null,
  claim_month: null,
  claim_status: "Not Claimed",
});

const line = (month: string, serial: string, no: string, value: number, vat: number): ScheduleLine => ({
  id: no,
  company_id: "c",
  return_month: month + "-01",
  serial_no: serial,
  invoice_date: "03.04.2026",
  tax_invoice_no: no,
  supplier_tin: "123456789",
  supplier_name: "Supplier",
  description: "Goods",
  purchase_value: value,
  vat_amount: vat,
  created_at: "",
  created_by: null,
  ledger_availability: "none",
  ledger_reference: null,
  updated_at: null,
  updated_by: null,
  ledger_invoice_no: null,
});

describe("Data & uploads: downloads read back by the uploads", () => {
  it("ledger invoice list", () => {
    const wb = ledgerDataWorkbook([inv("PI-2", "2026-04-20", 1180.5), inv("PI-1", "2026-04-02", 236), inv("PI-3", "2026-05-01", 59)]);
    const p = parseLedger(bytes(wb), "2026-04");
    expect(p.rows.map((r) => r.invoice_no)).toEqual(["PI-1", "PI-2"]);
    expect(p.rows[1]).toMatchObject({ posting_date: "2026-04-20", user_id: "OP\\USER-PI-2", vendor_name: "Vendor PI-2", external_doc_no: "EXT-PI-2", amount_lcy: 1180.5 });
    expect(p.skipped).toBe(1);
  });

  it("IRD input schedule, several months in one file", () => {
    const wb = scheduleDataWorkbook([line("2026-05", "1", "T-9", 500, 90), line("2026-04", "2", "T-2", 200, 36), line("2026-04", "10", "T-10", 100, 18)]);
    const p = parseSchedule(bytes(wb), "2026-04");
    expect(p.rows.map((r) => r.tax_invoice_no)).toEqual(["T-2", "T-10"]);
    expect(p.rows[0]).toMatchObject({ serial_no: "2", invoice_date: "03.04.2026", supplier_tin: "123456789", purchase_value: 200, vat_amount: 36 });
    expect(p.total).toBe(54);
  });

  it("VAT return data", () => {
    const ret = (m: string, z: number, sub: string | null) =>
      ({ company_id: "c", return_month: m, zero_rated: z, exempt: 0, imports_value: 10, imports_deferred: 4, imports_upfront: 0, local_value: 100, local_tax: 18, disallowed: 1, brought_forward: 0, ledger_exports: 0, ledger_local_sales: 0, ledger_imports: 0, gross_refund: 21, submitted_on: sub }) as VatReturn;
    const p = parseReturnWorkbook(bytes(returnsDataWorkbook([ret("2026-05-01", 777, null), ret("2026-04-01", 555, "2026-05-20")])));
    expect(p.periods.map((x) => x.return_month)).toEqual(["2026-04-01", "2026-05-01"]);
    expect(p.periods[0]).toMatchObject({ zero_rated: 555, local_tax: 18, gross_refund: 21, submitted_on: "2026-05-20" });
    expect(p.periods[1]).toMatchObject({ zero_rated: 777, submitted_on: null });
    expect(() => parseReturnWorkbook(bytes(returnsDataWorkbook([])))).toThrow(/No periods/);
  });

  it("import customs entries", () => {
    const e = {
      id: "1",
      company_id: "c",
      direction: "import",
      cusdec_no: "12345",
      cusdec_date: "15.04.2026",
      cusdec_month: "Apr 2026",
      invoice_no: "INV-7",
      currency_type: "USD",
      ex_rate: 300.5,
      invoice_value: 1000,
      customs_value: 300500,
      vat_base: 330000,
      vat_amount: 59400,
      party: "Skretting",
      description: "Fish feed",
      item_no: 2,
      hs_code: "2309.90",
      uom: "KG",
      quantity: 2000,
      cid_amount: 1500,
      cid_code: "MP1",
      pal_amount: 100,
      pal_code: "MP2",
      sscl_amount: 50,
      sscl_code: "MP3",
      vat_type: "VTD",
      vat_code: "MP4",
      file_name: "IMP 173",
      to_complete: true,
      remarks: "From logbook",
      created_at: "",
      created_by: null,
    } as CustomsEntry;
    const p = parseCustoms(bytes(customsDataWorkbook("import", [e], customsEntryMonth)), "import");
    const { id, company_id, direction, created_at, created_by, ...rest } = e;
    void [id, company_id, direction, created_at, created_by];
    expect(p.rows).toHaveLength(1);
    expect(p.rows[0]).toMatchObject(rest);
  });
});

describe("Data & uploads tab", () => {
  const member = (tabs: TabPermRow["tab"][]) =>
    permMap(false, tabs.map((tab) => ({ tab, can_upload: false, can_edit: false, can_delete: false })));
  const link = linkTabOfPath("/vat/data")!;

  it("opens with view on any tab it holds data of", () => {
    expect(link.key).toBe("data_uploads");
    expect(tabOfPath("/vat/data")).toBeNull();
    expect(canOpenLink(link, member(["schedule"]))).toBe(true);
    expect(canOpenLink(link, member(["reg_imports"]))).toBe(true);
    expect(canOpenLink(link, member(["ird_status", "summary"]))).toBe(false);
    expect(navTabs("vat", member(["schedule"])).map((t) => t.key)).toContain("data_uploads");
    expect(navTabs("vat", member(["summary"])).map((t) => t.key)).not.toContain("data_uploads");
  });
});

describe("Dashboard tab", () => {
  it("comes first in the VAT bar and opens with view on the Invoice listing", () => {
    const perms = permMap(false, [{ tab: "invoices", can_upload: false, can_edit: false, can_delete: false }]);
    expect(navTabs("vat", perms).map((t) => t.key)).toEqual(["dashboard", "invoices", "data_uploads"]);
    expect(tabOfPath("/vat/dashboard")).toBe("invoices");
    expect(navTabs("vat", permMap(false, [{ tab: "schedule", can_upload: false, can_edit: false, can_delete: false }])).map((t) => t.key)).not.toContain("dashboard");
  });
});

describe("Dashboard list page", () => {
  it("belongs to the Dashboard tab", () => {
    expect(tabOfPath("/vat/dashboard/list")).toBe("invoices");
    expect(linkTabOfPath("/vat/dashboard/list")?.key).toBe("dashboard");
  });
});
