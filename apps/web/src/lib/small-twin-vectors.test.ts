import { describe, expect, it } from "vitest";

import vectors from "../../../../shared/small-twin-vectors.json";
import { reopensCharge } from "./bank-charges";
import { autoExpenseId } from "./firebase/mutations";
import { ledgerSignature } from "./ledger-signature";
import { canAddExpense } from "./period-gate";
import { resolveSelection } from "./period-selection";
import { periodSource } from "./period-source";

describe("shared/small-twin-vectors.json (DIV-3)", () => {
  it("period gate", () => {
    for (const c of vectors.periodGate.cases) {
      expect([c.name, canAddExpense(c)]).toEqual([c.name, c.canAdd]);
    }
  });

  it("period source", () => {
    for (const c of vectors.periodSource.cases) {
      expect([c.name, periodSource(c.amountCents, c.defaultAmountCents)]).toEqual([
        c.name,
        c.expected,
      ]);
    }
  });

  it("ledger signature", () => {
    for (const c of vectors.ledgerSignature.cases) {
      expect([c.name, ledgerSignature(c.expenses)]).toEqual([c.name, c.expected]);
    }
  });

  it("reopening a charge", () => {
    expect(vectors.reopensCharge.cases.length).toBeGreaterThan(4);
    for (const c of vectors.reopensCharge.cases) {
      expect([c.name, reopensCharge(c.expenseId, c.previousUsdCents, c.newUsdCents)]).toEqual([
        c.name,
        c.expected,
      ]);
    }
    // The prefix reopensCharge goes by is the one filing really writes.
    expect(reopensCharge(autoExpenseId("x"), 100, null)).toBe(false);
  });

  it("period selection", () => {
    expect(vectors.periodSelection.cases.length).toBeGreaterThan(4);
    for (const c of vectors.periodSelection.cases) {
      const periods = c.startDates.map(
        (startDate) => ({ startDate, endDate: startDate }) as Parameters<typeof resolveSelection>[1][number],
      );
      const current = periods.find((p) => p.startDate === c.currentStart) ?? null;
      const got = resolveSelection(c.selection, periods, current).period?.startDate ?? null;
      expect([c.name, got]).toEqual([c.name, c.expected]);
    }
  });
});
