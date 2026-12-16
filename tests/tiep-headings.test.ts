/** Packing headings of a standard, as the Item Master sheet and Settings › System items & mapping show them. */
import { describe, expect, it } from "vitest";
import * as M from "../lib/tiep/model";

const std = (packing: M.StdPacking[]): M.Standard =>
  ({
    id: "s",
    name: "TIEP Approval 2025/26",
    short: "TIEP 2025/26",
    yields: [
      { product: "Uncleaned Fish (Whole round)", hs: "", yield: 1 },
      { product: "Gilled and Gutted", hs: "", yield: 0.9 },
      { product: "Gilled, Gutted and Scaled", hs: "", yield: 0.88 },
      { product: "Skin On Fillets", hs: "", yield: 0.48 },
    ],
    materials: [],
    packing,
  }) as unknown as M.Standard;

const sp = (name: string, product: string, conversion: string): M.StdPacking => ({
  spec: name,
  product,
  name,
  outputKg: 100,
  items: [{ material: "Box", size: "", uom: "CM", conversion, hs: "4819 1000", annualQty: 20 }],
});

describe("pkIsLid", () => {
  const item = (material: string, annualQty: number): M.StdPackItem => ({ material, size: "", uom: "CM", conversion: "3kg:1", hs: "4819 1000", annualQty });
  const two: M.StdPacking = {
    spec: "2",
    product: "Skin On Fillets",
    name: "2. Woolworths",
    outputKg: 300,
    items: [item("Top - 37.5 x 22.4 x 12.2 (WW)-3KG", 100), item("Bottom - 35.5 x 21 x 12 (WW)-3kg", 100)],
  };

  it("treats a top as the lid of the bottom, so only the bottom is claimed", () => {
    expect(M.pkIsLid(two, two.items[0])).toBe(true);
    expect(M.pkIsLid(two, two.items[1])).toBe(false);
    const r = M.pkRates(std([two]))!;
    expect(r.rates[M.normP("Skin On Fillets")]["4819 1000"]).toBeCloseTo(100 / 300);
  });

  it("keeps a top that has no bottom in its specification", () => {
    const one: M.StdPacking = { ...two, items: [two.items[0]] };
    expect(M.pkIsLid(one, one.items[0])).toBe(false);
  });
});

describe("pkHeadings", () => {
  const s = std([
    sp("1. Frozen Barramundi Portions Bags - Ocean Chef 6kg", "Skin On Fillets", "6kg:1"),
    sp("16. P/F GGS", "Gilled, Gutted and Scaled", "5kg:1"),
    sp("Local box", "Not a sales product", ""),
  ]);

  it("labels each specification as number | heading (Item NN) | carton kg", () => {
    expect(M.pkHeadings(s).map((h) => h.label)).toEqual([
      "1 | Frozen Barramundi Portions Bags - Ocean Chef 6kg (Item 04) | 6kg",
      "16 | P/F GGS (Item 03) | 5kg",
      "3 | Local box",
    ]);
  });

  it("finds a heading by its number or by a label from the sheet", () => {
    expect(M.pkHeadingOf(s, "16")?.heading).toBe("P/F GGS");
    expect(M.pkHeadingOf(s, "16 | P/F GGS (Item 03) | 5kg")?.no).toBe("16");
    expect(M.pkHeadingOf(s, "01 | something")?.no).toBe("1");
    expect(M.pkHeadingOf(s, "9")).toBeUndefined();
    expect(M.pkHeadingOf(s, "")).toBeUndefined();
  });

  it("keeps zero-padded numbers of the 2024/25 annexure", () => {
    const h = M.pkHeadings(std([sp("02. Gilled and Gutted", "Gilled and Gutted", "5kg:1")]));
    expect(h[0].label).toBe("02 | Gilled and Gutted (Item 02) | 5kg");
    expect(M.pkHeadingOf(std([sp("02. Gilled and Gutted", "Gilled and Gutted", "5kg:1")]), "2")?.no).toBe("02");
  });
});
