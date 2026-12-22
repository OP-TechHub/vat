import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { readLocalPurchasePdf } from "@/lib/localPurchasePdf";

const pdf = path.join(__dirname, "..", "19493.pdf");

describe("Local purchases from an H-series CusDec PDF", () => {
  it.skipIf(!existsSync(pdf))("reads H 19493 (Econopack, corrugated cartons)", async () => {
    const r = await readLocalPurchasePdf(new Uint8Array(readFileSync(pdf)), "19493.pdf");
    expect(r.scanned).toBe(false);
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({
      entry_no: "H 19493",
      entry_date: "2026-12-10",
      item_no: 1,
      supplier: "ECONOPACK INDUSTRIES PVT LTD",
      description: "CORRUGATED CARTONS",
      uom: "KGM",
      quantity: 1176.02,
      value_lkr: 317994,
      duty_suspended: 12322, // SSCL 2.5% of the tax base 492,891, suspended
      file_name: "19493.pdf",
      src: "pdf",
    });
    expect(r.rows[0].hs_code?.replace(/\D/g, "").slice(0, 8)).toBe("48191000");
  }, 60000);
});
