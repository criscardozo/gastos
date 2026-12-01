import { describe, expect, it } from "vitest";

import vectors from "../../../../shared/bank-charge-inbox-vectors.json";
import {
  DISMISS_WINDOW_HOURS,
  isExpired,
  isPending,
  isRecoverable,
  partitionCharges,
} from "./bank-charges";

// The Swift twin (BankChargeInbox) runs the same file in BankChargeInboxTests.swift.
describe("the bank-charge inbox (shared/bank-charge-inbox-vectors.json)", () => {
  const at = (iso: string | null) => (iso === null ? null : new Date(iso));

  it("uses the shared window", () => {
    expect(DISMISS_WINDOW_HOURS).toBe(vectors.dismissWindowHours);
  });

  it("pending, expired, recoverable", () => {
    expect(vectors.states.length).toBeGreaterThan(2);
    const wrong = vectors.states
      .map((c) => {
        const charge = { dismissedAt: at(c.dismissedAt), assigned: c.assigned };
        const now = new Date(c.now);
        return [
          c.name,
          {
            pending: isPending(charge),
            expired: isExpired(charge, now),
            recoverable: isRecoverable(charge, now),
          },
          { pending: c.pending, expired: c.expired, recoverable: c.recoverable },
        ] as const;
      })
      .filter(([, got, expected]) => JSON.stringify(got) !== JSON.stringify(expected));
    expect(wrong).toEqual([]);
  });

  it("partitions into the three lists, in order", () => {
    expect(vectors.partitions.length).toBeGreaterThan(2);
    const wrong = vectors.partitions
      .map((c) => {
        const charges = c.charges.map((v) => ({
          id: v.id,
          dismissedAt: at(v.dismissedAt),
          assigned: v.assigned,
        }));
        const result = partitionCharges(charges, new Date(c.now));
        const ids = (list: { id: string }[]) => list.map((charge) => charge.id);
        return [
          c.name,
          { pending: ids(result.pending), dismissed: ids(result.dismissed), expired: ids(result.expired) },
          c.expected,
        ] as const;
      })
      .filter(([, got, expected]) => JSON.stringify(got) !== JSON.stringify(expected));
    expect(wrong).toEqual([]);
  });
});
