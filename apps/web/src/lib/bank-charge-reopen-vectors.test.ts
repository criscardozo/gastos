import { describe, expect, it } from "vitest";

import vectors from "../../../../shared/bank-charge-reopen-vectors.json";
import { REOPEN_WINDOW_DAYS, chargeToReopen } from "./bank-charges";

describe("chargeToReopen (shared/bank-charge-reopen-vectors.json)", () => {
  it("uses the shared window", () => {
    expect(REOPEN_WINDOW_DAYS).toBe(vectors.reopenWindowDays);
  });

  it("runs every case, and there are cases to run", () => {
    expect(vectors.cases.length).toBeGreaterThan(2);
    const wrong = vectors.cases
      .map((c) => [c.name, chargeToReopen(c.charges, c.usdCents, c.expenseDate)?.id ?? null, c.expected])
      .filter(([, got, expected]) => got !== expected);
    expect(wrong).toEqual([]);
  });
});
