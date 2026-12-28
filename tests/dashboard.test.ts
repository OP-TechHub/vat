import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import * as XLSX from "xlsx";
import { xlDate } from "@/lib/parse";
import { cleanSettings, monthlyStatus, notClaimed, notClaimedByUser, periodOf, total, yearOptions, type DashInvoice, type DashSettings } from "@/lib/dashboard";

const s = (o: Partial<DashSettings>): DashSettings => ({ viewBy: "fy", year: 2026, month: 10, fyStart: 4, oneBar: false, ...o });

describe("dashboard periods", () => {
  it("month, calendar year and financial year", () => {
    expect(periodOf(s({ viewBy: "month", month: 10 }))).toMatchObject({ from: "2026-10-01", to: "2026-10-31", months: ["2026-10"], label: "Oct 2026" });
    expect(periodOf(s({ viewBy: "month", year: 2028, month: 2 })).to).toBe("2028-02-29");
    const cy = periodOf(s({ viewBy: "cy" }));
    expect(cy).toMatchObject({ from: "2026-01-01", to: "2026-12-31", label: "CY 2026" });
    expect(cy.months).toHaveLength(12);
    const fy = periodOf(s({ viewBy: "fy" }));
    expect(fy).toMatchObject({ from: "2026-04-01", to: "2027-03-31", label: "FY Apr 2026 – Mar 2027" });
    expect(fy.months[0]).toBe("2026-04");
    expect(fy.months[11]).toBe("2027-03");
    expect(periodOf(s({ viewBy: "fy", fyStart: 1 })).label).toBe("FY 2026");
  });

  it("settings read back from storage fall back to the defaults", () => {
    const today = new Date(2026, 0, 15);
    expect(cleanSettings(null, today)).toEqual({ viewBy: "fy", year: 2025, month: 1, fyStart: 4, oneBar: false });
    expect(cleanSettings({ viewBy: "month", year: 2024, month: 13, fyStart: "x", oneBar: true }, today)).toEqual({
      viewBy: "month",
      year: 2024,
      month: 1,
      fyStart: 4,
      oneBar: true,
    });
    expect(yearOptions("2024-05-01", "2026-12-01", 2026, today)).toEqual([2026, 2025, 2024]);
  });

  it("invoices without an original-invoice mark are kept apart, and totals add up", () => {
    const rows: DashInvoice[] = [
      { posting_date: "2026-10-02", amount_lcy: 100, original_invoice: "Yes", user_id: "A", claim_status: "Claimed" },
      { posting_date: "2026-10-03", amount_lcy: 10, original_invoice: null, user_id: null, claim_status: "Not Claimed" },
      { posting_date: "2026-10-04", amount_lcy: 5, original_invoice: "No", user_id: "A", claim_status: "Not Claimed" },
      { posting_date: "2026-11-01", amount_lcy: 999, original_invoice: "No", user_id: "A", claim_status: "Not Claimed" },
    ];
    const p = periodOf(s({ viewBy: "month" }));
    const m = monthlyStatus(rows, p);
    expect(m.total).toEqual({ claimed: 100, available: 0, notAvailable: 5, notMarked: 10, count: 3 });
    expect(total(m.total)).toBe(115);
    const u = notClaimedByUser(rows, p);
    // Invoices without a user come last even when larger.
    expect(u.rows.map((r) => [r.user, notClaimed(r.split)])).toEqual([
      ["A", 5],
      ["(No user ID)", 10],
    ]);
  });
});

const book = path.resolve(__dirname, "..", "VAT Invoice Tracker - Dashboard.xlsx");

describe("the VAT Invoice Tracker workbook, worked out from its Data sheet", () => {
  it.skipIf(!existsSync(book))("matches the Dashboard sheet and the acceptance test", () => {
    const wb = XLSX.read(new Uint8Array(readFileSync(book)), { type: "array" });
    const A = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets.Data, { header: 1, raw: true, defval: "" });
    const H = A[0] as string[];
    const c = (h: string) => H.indexOf(h);
    const rows: DashInvoice[] = A.slice(1)
      .filter((r) => r[c("Invoice no.")] && typeof r[c("Amount (LCY)")] === "number")
      .map((r) => ({
        posting_date: xlDate(r[c("Posting date")]),
        amount_lcy: r[c("Amount (LCY)")] as number,
        original_invoice: r[c("Original VAT invoice")] as "Yes" | "No",
        user_id: String(r[c("User ID")]),
        claim_status: r[c("Status")] === "Claimed" ? "Claimed" : "Not Claimed",
      }));

    // Dashboard sheet, Apr–Dec 2026 (the financial year's first nine months hold all the data).
    const fy = monthlyStatus(rows, periodOf(s({ viewBy: "fy" })));
    const oct = fy.rows.find((r) => r.month === "2026-10")!.split;
    expect(oct).toMatchObject({ claimed: 2340931.34, available: 114980.04, notAvailable: 696093.49, notMarked: 0 });
    const dec = fy.rows.find((r) => r.month === "2026-12")!.split;
    expect(dec).toMatchObject({ claimed: 378814.98, available: 462544.12, notAvailable: 1907093.93 });
    expect(fy.total).toMatchObject({ claimed: 20729347.12, available: 1236729.03, notAvailable: 4642936.47 });
    expect(total(fy.total)).toBeCloseTo(26609012.62, 2);

    // Instructions, acceptance test: Month = Oct 2026.
    const u = notClaimedByUser(rows, periodOf(s({ viewBy: "month", month: 10 })));
    expect(notClaimed(u.total)).toBeCloseTo(811073.53, 2);
    const by = Object.fromEntries(u.rows.map((r) => [r.user, [r.split.available, r.split.notAvailable]]));
    expect(by).toEqual({
      Hasith: [4707.43, 427672.24],
      Malshi: [42861.46, 136203.83],
      Zumra: [29670.76, 114064.88],
      Nadeesha: [37740.39, 18152.54],
    });
    // Dashboard sheet, Jun 2026 by user.
    const jun = notClaimedByUser(rows, periodOf(s({ viewBy: "month", month: 6 })));
    expect(notClaimed(jun.total)).toBeCloseTo(266115.55, 2);
  });
});
