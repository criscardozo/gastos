import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  DISMISS_WINDOW_HOURS,
  isExpired,
  isPending,
  isRecoverable,
  partitionCharges,
  wasFiledAsExpense,
} from "./bank-charges";

const NOW = new Date("2026-08-14T10:00:00Z");

/** `hours` before NOW. */
function ago(hours: number): Date {
  return new Date(NOW.getTime() - hours * 60 * 60 * 1000);
}

function charge(id: string, dismissedAt: Date | null) {
  return { id, dismissedAt };
}

describe("the window", () => {
  it("is the 48 hours both clients agree on", () => {
    expect(DISMISS_WINDOW_HOURS).toBe(48);
  });

  it("is the number the iOS app hard-codes, read from its source", () => {
    // Read rather than asserted twice.
    //
    // Both sides used to pin 48 independently, under a comment saying "the
    // Swift twin hard-codes the same number; if this changes, that does" —
    // which is a hope, not a mechanism. Move the window to 72 here and this
    // suite tells you to update the literal; do that, and Swift still says 48
    // with both suites green and the two clients disagreeing about when a
    // dismissed charge stops being recoverable.
    //
    // Written when this pair shared no JSON vectors and nothing else coupled
    // the two numbers. shared/bank-charge-inbox-vectors.json now carries the
    // window and both suites assert it, so this is a second lock on the same
    // door — kept because it costs nothing. Same trick `categories.test.ts`
    // uses for the category cap, which is where the idea came from.
    const swift = readFileSync(
      join(
        import.meta.dirname,
        "../../../ios/Gastos/Core/BankChargeInbox.swift",
      ),
      "utf8",
    );
    const match = swift.match(/static let dismissWindowHours: Double = (\d+)/);
    expect(match, "dismissWindowHours not found in BankChargeInbox.swift")
      .not.toBeNull();
    expect(Number(match![1])).toBe(DISMISS_WINDOW_HOURS);
  });
});

describe("isPending", () => {
  it("is what never got dismissed", () => {
    expect(isPending(charge("a", null))).toBe(true);
    expect(isPending(charge("a", ago(1)))).toBe(false);
  });
});

describe("isExpired / isRecoverable", () => {
  it("keeps a fresh dismissal recoverable", () => {
    const c = charge("a", ago(1));
    expect(isRecoverable(c, NOW)).toBe(true);
    expect(isExpired(c, NOW)).toBe(false);
  });

  it("drops one past the window", () => {
    const c = charge("a", ago(49));
    expect(isRecoverable(c, NOW)).toBe(false);
    expect(isExpired(c, NOW)).toBe(true);
  });

  it("treats exactly 48 hours as expired, so the promise stays literal", () => {
    expect(isExpired(charge("a", ago(48)), NOW)).toBe(true);
    // One minute inside it is still there.
    expect(isRecoverable(charge("a", ago(47.98)), NOW)).toBe(true);
  });

  it("says neither about a pending charge", () => {
    // A charge that was never dismissed is not "expired" — the sweep must not
    // touch it, which is the whole reason this returns false rather than true.
    const c = charge("a", null);
    expect(isExpired(c, NOW)).toBe(false);
    expect(isRecoverable(c, NOW)).toBe(false);
  });

  it("does not expire a stamp from the future", () => {
    // Clock skew between the server stamp and this device: err towards keeping
    // the charge, never towards deleting something recoverable.
    expect(isExpired(charge("a", ago(-2)), NOW)).toBe(false);
  });
});

describe("partitionCharges", () => {
  it("splits the three states and loses nothing", () => {
    const charges = [
      charge("pending", null),
      charge("fresh", ago(2)),
      charge("stale", ago(72)),
      charge("edge", ago(47)),
    ];
    const { pending, dismissed, expired } = partitionCharges(charges, NOW);

    expect(pending.map((c) => c.id)).toEqual(["pending"]);
    expect(dismissed.map((c) => c.id)).toEqual(["fresh", "edge"]);
    expect(expired.map((c) => c.id)).toEqual(["stale"]);
    expect(pending.length + dismissed.length + expired.length).toBe(
      charges.length,
    );
  });

  it("lists a matched charge nowhere until the sweep takes it", () => {
    // A match keeps the charge (so the bank's email cannot file it again) and
    // stamps it dismissed: it must not come back under Descartados with a
    // Restaurar that would undo nothing the user did.
    const matched = { ...charge("matched", ago(2)), assigned: true };
    const old = { ...charge("old", ago(72)), assigned: true };
    const { pending, dismissed, expired } = partitionCharges([matched, old], NOW);
    expect(pending).toEqual([]);
    expect(dismissed).toEqual([]);
    expect(expired.map((c) => c.id)).toEqual(["old"]);
  });

  it("puts the newest dismissal first — the likeliest slip is on top", () => {
    const { dismissed } = partitionCharges(
      [charge("old", ago(40)), charge("new", ago(1)), charge("mid", ago(20))],
      NOW,
    );
    expect(dismissed.map((c) => c.id)).toEqual(["new", "mid", "old"]);
  });

  it("is empty everywhere when there are no charges", () => {
    expect(partitionCharges([], NOW)).toEqual({
      pending: [],
      dismissed: [],
      expired: [],
    });
  });
});

describe("a charge dismissed because it became an expense", () => {
  it("is told apart from one somebody discarded", () => {
    const filed = new Set(["gmail-1"]);
    expect(wasFiledAsExpense("gmail-1", filed)).toBe(true);
    expect(wasFiledAsExpense("gmail-2", filed)).toBe(false);
  });

  it("reports nothing as filed when no expense came from a charge", () => {
    // The case that makes this worth a test rather than an inline `.has`: an
    // empty set must not mean "everything was filed", which is what a
    // negated check would have given.
    expect(wasFiledAsExpense("gmail-1", new Set())).toBe(false);
  });
});
