import { describe, expect, it } from "vitest";

import vectors from "../../../../shared/small-twin-vectors.json";
import { ledgerSignature } from "./ledger-signature";
import { canAddExpense } from "./period-gate";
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
});
