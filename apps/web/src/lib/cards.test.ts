import { describe, expect, it } from "vitest";

import {
  belongsToCard,
  belongsToExpenses,
  brandFor,
  cardRows,
  classifyCharge,
  isValidLast4,
  pendingExpenseCharges,
  type HouseholdCards,
} from "./cards";

// Stand-ins, never anyone's real digits: the fixture in tools/gmail-bank-ingest
// uses 1234 for the same reason.
const CARDS: HouseholdCards = {
  "1234": { kind: "debit" },
  "5678": { kind: "credit", brand: "visa" },
};

describe("classifyCharge", () => {
  it("routes by the digits the bank printed", () => {
    expect(classifyCharge("1234", CARDS)).toBe("debit");
    expect(classifyCharge("5678", CARDS)).toBe("credit");
  });

  it("calls anything it was not told about unknown", () => {
    expect(classifyCharge("9999", CARDS)).toBe("unknown");
  });

  it("treats a missing figure and an empty one the same", () => {
    // Both mean "the email did not say", which is one situation, not two.
    expect(classifyCharge(null, CARDS)).toBe("unknown");
    expect(classifyCharge(undefined, CARDS)).toBe("unknown");
    expect(classifyCharge("", CARDS)).toBe("unknown");
  });

  it("is unknown for everything until cards are configured", () => {
    // The state every household starts in, and the one it returns to if the
    // configuration is ever cleared.
    expect(classifyCharge("1234", null)).toBe("unknown");
    expect(classifyCharge("1234", {})).toBe("unknown");
  });
});

describe("routing", () => {
  it("sends debit to the expense screens and credit to Tarjetas", () => {
    expect(belongsToExpenses("1234", CARDS)).toBe(true);
    expect(belongsToCard("1234", CARDS)).toBe(false);
    expect(belongsToCard("5678", CARDS)).toBe(true);
    expect(belongsToExpenses("5678", CARDS)).toBe(false);
  });

  it("shows an unidentified charge in BOTH, never in neither", () => {
    // The whole point: a charge nobody claims must not disappear because the
    // bank reworded its email or a new card turned up.
    for (const digits of [null, "", "9999"]) {
      expect(belongsToExpenses(digits, CARDS)).toBe(true);
      expect(belongsToCard(digits, CARDS)).toBe(true);
    }
  });

  it("shows everything in both while nothing is configured", () => {
    expect(belongsToExpenses("1234", {})).toBe(true);
    expect(belongsToCard("1234", {})).toBe(true);
  });
});

describe("pendingExpenseCharges", () => {
  const at = new Date("2026-12-01T00:00:00Z");
  const charge = (id: string, cardLast4: string | null, dismissedAt: Date | null = null) => ({
    id,
    cardLast4,
    dismissedAt,
  });

  it("keeps pending debit and unidentified charges, drops credit and dismissed", () => {
    const charges = [
      charge("debit", "1234"),
      charge("credit", "5678"),
      charge("unknown", null),
      charge("stranger", "9999"),
      charge("dismissed", "1234", at),
    ];
    expect(pendingExpenseCharges(charges, CARDS).map((c) => c.id)).toEqual([
      "debit",
      "unknown",
      "stranger",
    ]);
  });

  it("keeps every pending charge while no card is configured", () => {
    const charges = [charge("a", "5678"), charge("b", null)];
    expect(pendingExpenseCharges(charges, undefined).map((c) => c.id)).toEqual(["a", "b"]);
  });
});

describe("brandFor", () => {
  it("prefills the configured brand", () => {
    expect(brandFor("5678", CARDS)).toBe("visa");
  });

  it("is null when there is nothing to prefill, so the user picks", () => {
    expect(brandFor("1234", CARDS)).toBeNull(); // debit carries no brand
    expect(brandFor("9999", CARDS)).toBeNull();
    expect(brandFor(null, CARDS)).toBeNull();
    expect(brandFor("5678", { "5678": { kind: "credit" } })).toBeNull();
  });
});

describe("isValidLast4", () => {
  it("takes four digits and nothing else", () => {
    expect(isValidLast4("1234")).toBe(true);
    expect(isValidLast4("0007")).toBe(true);
    expect(isValidLast4("123")).toBe(false);
    expect(isValidLast4("12345")).toBe(false);
    expect(isValidLast4("12a4")).toBe(false);
    expect(isValidLast4("")).toBe(false);
  });
});

describe("cardRows", () => {
  it("lists them in a stable order so the editor never jumps", () => {
    expect(cardRows(CARDS).map((r) => r.last4)).toEqual(["1234", "5678"]);
    expect(cardRows({ "9999": { kind: "debit" }, "1111": { kind: "credit" } })
      .map((r) => r.last4)).toEqual(["1111", "9999"]);
  });

  it("is empty, not broken, when there are none", () => {
    expect(cardRows(null)).toEqual([]);
    expect(cardRows(undefined)).toEqual([]);
  });
});
