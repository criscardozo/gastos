import { describe, expect, it } from "vitest";

import vectors from "../../../../shared/card-tax-vectors.json";
import { taxLines, totalArsCents, usdToArsCents } from "./card-taxes";

// The Swift twin (CardTaxes) runs the same file in CardVectorsTests.swift.
describe("card taxes (shared/card-tax-vectors.json)", () => {
  it("usdToArsCents", () => {
    expect(vectors.usdToArsCents.length).toBeGreaterThan(2);
    const wrong = vectors.usdToArsCents
      .map((c) => [c.name, usdToArsCents(c.usdCents, c.rate), c.expected])
      .filter(([, got, expected]) => got !== expected);
    expect(wrong).toEqual([]);
  });

  it("the lines, their order and their total", () => {
    expect(vectors.lines.length).toBeGreaterThan(2);
    const wrong = vectors.lines
      .map((c) => {
        const lines = taxLines(
          { usdCents: c.usdCents, digitalUsdCents: c.digitalUsdCents },
          c.rate,
          { commissionArsCents: c.commissionArsCents },
        );
        return [
          c.name,
          { lines: lines.map(({ label, arsCents }) => ({ label, arsCents })), total: totalArsCents(lines) },
          { lines: c.expected, total: c.total },
        ] as const;
      })
      .filter(([, got, expected]) => JSON.stringify(got) !== JSON.stringify(expected));
    expect(wrong).toEqual([]);
  });
});
