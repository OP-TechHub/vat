import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import {
  lpDate,
  lpEntries,
  lpExts,
  lpTemplateWorkbook,
  normEntry,
  parseLocalPurchases,
  type LocalPurchase,
} from "@/lib/localPurchases";
import type { ImportExt } from "@/lib/tiep/model";

const book = (aoa: unknown[][]) => {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), "Sheet1");
  return new Uint8Array(XLSX.write(wb, { type: "array", bookType: "xlsx" }));
};

const lp = (x: Partial<LocalPurchase>): LocalPurchase => ({
  id: "1",
  company_id: "c",
  entry_no: "H 4069",
  entry_date: "2025-03-12",
  invoice_no: "",
  item_no: 1,
  supplier: "S",
  hs_code: null,
  description: "Feed",
  grp: "Fish Feed",
  sub_group: "Marine Fish Feed",
  uom: "KGM",
  quantity: 5000,
  value_lkr: 100,
  duty_suspended: 50,
  ex_date: "2026-03-11",
  list_bal_qty: 4000,
  list_liability: 40,
  remarks: null,
  file_name: null,
  src: "upload",
  ...x,
});

describe("local purchases", () => {
  it("normalises entry numbers and dates", () => {
    expect(normEntry("H4069")).toBe("H 4069");
    expect(normEntry(" h-4567 ")).toBe("H 4567");
    expect(lpDate("12 Mar 2025")).toBe("2025-03-12");
    expect(lpDate("12-Mar-25")).toBe("2025-03-12");
    expect(lpDate("")).toBeNull();
  });

  it("reads a listing with a title row, aliases and totals", () => {
    const buf = book([
      ["Local purchase listing"],
      ["H No", "Date", "Item Description", "Qty", "Duty", "Due Date", "Balance Qty"],
      ["H4069", "2025-03-12", "Stella B5", 5000, 450000, "2026-03-11", 5000],
      ["H4069", "2025-03-12", "Stella B6", 2000, 180000, "2026-03-11", 0],
      ["H 4567", "12 Apr 2025", "Ori One", "1,500", 90000, "", ""],
      ["Total", "", "", 8500, 720000],
    ]);
    const p = parseLocalPurchases(buf, "list.xlsx");
    expect(p.rows.map((r) => [r.entry_no, r.item_no, r.quantity])).toEqual([
      ["H 4069", 1, 5000],
      ["H 4069", 2, 2000],
      ["H 4567", 1, 1500],
    ]);
    expect(p.rows[2].entry_date).toBe("2025-04-12");
    expect(p.rows[0].duty_suspended).toBe(450000);
    expect(p.rows[0].ex_date).toBe("2026-03-11");
    expect(p.rows[1].list_bal_qty).toBe(0);
    expect(p.rows[0].file_name).toBe("list.xlsx");
    expect(p.skipped).toBe(1);
  });

  it("reads its own template", () => {
    const buf = new Uint8Array(XLSX.write(lpTemplateWorkbook(), { type: "array", bookType: "xlsx" }));
    const p = parseLocalPurchases(buf);
    expect(p.rows).toHaveLength(1);
    expect(p.rows[0]).toMatchObject({ entry_no: "H 4069", invoice_no: "INV-1021", quantity: 5000, grp: "Fish Feed" });
  });

  it("refuses a sheet without entry no. and quantity", () => {
    expect(() => parseLocalPurchases(book([["Invoice", "Amount"], ["A", 1]]))).toThrow(/entry no/);
  });

  it("shows local purchases as Local import lines", () => {
    const [e] = lpEntries([lp({})]);
    expect(e).toMatchObject({ id: "lp:1", direction: "import", cusdec_no: "H 4069", quantity: 5000, cusdec_month: "2025-03" });
    const [x] = lpExts([lp({})], []);
    expect(x).toMatchObject({ line_id: "Local", ex_date: "2026-03-11", grp: "Fish Feed", ftype: "Marine Fish Feed", duty_total: 50, req: "Yes" });
  });

  it("keeps choices already made in the TIEP register", () => {
    const held = { id: "x", company_id: "c", cusdec_no: "H 4069", invoice_no: "", item_no: 1, grp: "Artemia", ftype: null, req: "No", duty_total: 7, ex_date: null } as unknown as ImportExt;
    const out = lpExts([lp({})], [held]);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ id: "x", line_id: "Local", grp: "Artemia", req: "No", duty_total: 7, ex_date: "2026-03-11" });
  });
});
