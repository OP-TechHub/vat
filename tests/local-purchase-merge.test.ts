import { describe, expect, it } from "vitest";
import { mergePdfRows } from "../lib/localPurchasePdf";
import type { LpRow } from "../lib/localPurchases";

const base: LpRow = {
  entry_no: "H 4069", entry_date: null, invoice_no: "", item_no: 1, supplier: null, hs_code: null, description: null,
  grp: null, sub_group: null, uom: null, quantity: null, value_lkr: null, duty_suspended: null, ex_date: null,
  list_bal_qty: null, list_liability: null, remarks: null, file_name: null, src: null,
};
const held = (id: string, x: Partial<LpRow>) => ({ ...base, ...x, id });
const read = (x: Partial<LpRow>): LpRow => ({ ...base, src: "pdf", file_name: "H4069.pdf", ...x });

describe("mergePdfRows", () => {
  it("fills a listing line with no invoice no. and re-keys it", () => {
    const h = held("a", { grp: "Packaging", ex_date: "2024-11-25", quantity: 25000, uom: "NIU", duty_suspended: 332561.73, description: "Cartons (local purchase)", hs_code: "48191000" });
    const [m] = mergePdfRows([read({ invoice_no: "INV-77", entry_date: "2024-05-29", supplier: "ABC Packaging", quantity: 25000, uom: "NIU", value_lkr: 1500000, duty_suspended: 330000, description: "Corrugated cartons", hs_code: "48191000" })], [h]);
    expect(m.heldId).toBe("a");
    expect(m.rekey).toEqual({ id: "a", invoice: "INV-77" });
    expect(m.row).toMatchObject({ invoice_no: "INV-77", supplier: "ABC Packaging", value_lkr: 1500000, duty_suspended: 330000, grp: "Packaging", ex_date: "2024-11-25", src: "pdf" });
    expect((m.row as Record<string, unknown>).id).toBeUndefined();
    expect(m.changes.map((c) => c.field)).toEqual(["entry_date", "invoice_no", "supplier", "description", "value_lkr", "duty_suspended"]);
  });

  it("matches the same entry, invoice and item without re-keying", () => {
    const [m] = mergePdfRows([read({ invoice_no: "INV-1", quantity: 10 })], [held("a", { invoice_no: "INV-1", quantity: 10 }), held("b", { invoice_no: "", quantity: 9 })]);
    expect(m.heldId).toBe("a");
    expect(m.rekey).toBeNull();
    expect(m.changes).toEqual([]);
  });

  it("keeps the held invoice no. when the PDF gives none", () => {
    const [m] = mergePdfRows([read({ invoice_no: "", value_lkr: 5 })], [held("a", { invoice_no: "X" })]);
    expect(m.heldId).toBe("a");
    expect(m.row.invoice_no).toBe("X");
    expect(m.rekey).toBeNull();
  });

  it("adds items and entries not held as new lines", () => {
    const out = mergePdfRows([read({ invoice_no: "I", item_no: 2 }), read({ entry_no: "H 1", invoice_no: "I" })], [held("a", {})]);
    expect(out.map((m) => m.heldId)).toEqual([null, null]);
  });

  it("uses a held line once only", () => {
    const out = mergePdfRows([read({ invoice_no: "I1" }), read({ invoice_no: "I2" })], [held("a", {})]);
    expect(out.map((m) => m.heldId)).toEqual(["a", null]);
  });
});
