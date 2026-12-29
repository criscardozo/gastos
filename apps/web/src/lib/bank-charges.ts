// The 48-hour window a dismissed bank charge can be taken back in.
//
// Dismissing used to delete the document, which made "I discarded that by
// mistake" unrecoverable: the charge was gone from Firestore and the ingestion
// remembers the Gmail message id, so no future sweep would bring it back.
// Instead a dismissal stamps `dismissedAt` and the charge merely stops being
// pending — for 48 hours it can be restored, after which a client sweep deletes
// it for real.
//
// Matching a charge to an expense stamps it dismissed AND assigned: it leaves
// every list at once (reconciling is not a mistake anyone needs to take back),
// but the document stays until the sweep, so the bank's email for the same
// purchase collides with it instead of filing it again as pending.
//
// Pure module: no Firebase, no React. `now` is always passed in, never read
// from the clock, so every case here is testable.
//
// The Swift twin is BankChargeInbox.swift. Both run
// shared/bank-charge-inbox-vectors.json (the window, the `>=` edge, which list
// a charge is in and in what order) and shared/bank-charge-reopen-vectors.json
// (chargeToReopen). Change the vector first.

/** How long a dismissed charge stays recoverable. */
export const DISMISS_WINDOW_HOURS = 48;

const DISMISS_WINDOW_MS = DISMISS_WINDOW_HOURS * 60 * 60 * 1000;

/** The only shape any of this needs — the rest of the charge is irrelevant. */
export interface Dismissable {
  dismissedAt: Date | null;
  /** Absent on shapes that cannot be assigned (tests, older callers). */
  assigned?: boolean;
}

export function isPending(charge: Dismissable): boolean {
  return charge.dismissedAt === null;
}

/**
 * Past the window, so it should be deleted and must not be listed. Note this is
 * `>=`: a charge dismissed exactly 48 hours ago is out, which keeps "recoverable
 * for 48 hours" literally true.
 */
export function isExpired(charge: Dismissable, now: Date): boolean {
  if (charge.dismissedAt === null) return false;
  return now.getTime() - charge.dismissedAt.getTime() >= DISMISS_WINDOW_MS;
}

/** Dismissed and still inside the window. */
export function isRecoverable(charge: Dismissable, now: Date): boolean {
  return charge.dismissedAt !== null && !isExpired(charge, now);
}

export interface ChargePartition<T> {
  /** Never dismissed — the working list. */
  pending: T[];
  /** Dismissed within the window, newest dismissal first: the one most likely
   * to have been a slip is the one at the top. */
  dismissed: T[];
  /** Past the window. Nobody renders these; the sweep deletes them. Matched
   * charges land here too once their window passes, and in no list before. */
  expired: T[];
}

export function partitionCharges<T extends Dismissable>(
  charges: T[],
  now: Date,
): ChargePartition<T> {
  const pending: T[] = [];
  const dismissed: T[] = [];
  const expired: T[] = [];

  for (const charge of charges) {
    if (charge.dismissedAt === null) pending.push(charge);
    else if (isExpired(charge, now)) expired.push(charge);
    // Matched: not pending, not offered back — only waiting for the sweep.
    else if (charge.assigned !== true) dismissed.push(charge);
  }

  dismissed.sort(
    (a, b) =>
      (b.dismissedAt?.getTime() ?? 0) - (a.dismissedAt?.getTime() ?? 0),
  );

  return { pending, dismissed, expired };
}

/**
 * Dismissed because it BECAME an expense, rather than because somebody threw
 * it away.
 *
 * `dismissedAt` does two jobs. "Descartar" stamps it to say the charge was not
 * ours; filing the charge as an expense stamps the same field in the same
 * batch, because that is also how it leaves the pending list. From the field
 * alone the two are identical, and the discarded list showed them together
 * with the same "Restaurar" button.
 *
 * That is not just a wrong label. Restoring only clears the stamp, so pressing
 * it on a filed charge returns the charge to pending AND leaves the expense —
 * the same purchase counted twice, with nothing saying so. The undo that is
 * correct there deletes the expense too, and it lives on the expense row.
 *
 * Nothing is stored to tell them apart, and nothing needs to be: filing writes
 * the expense under a deterministic id derived from the charge, so the link is
 * already there to be read. Taking a set of ids keeps this module free of both
 * Firebase and the id format.
 */
export function wasFiledAsExpense(
  chargeId: string,
  autoExpenseIds: ReadonlySet<string>,
): boolean {
  return autoExpenseIds.has(chargeId);
}

/** Days either side of an expense's date a charge may be dated and still be
 * the one that verified it. shared/bank-charge-reopen-vectors.json. */
export const REOPEN_WINDOW_DAYS = 3;

/** The prefix filing puts on the id of an expense made FROM a charge. Kept
 * equal to the one in firebase/mutations.ts by lib/small-twin-vectors.test.ts. */
const AUTO_EXPENSE_PREFIX = "auto_";

/**
 * Whether changing an expense's USD from `previousUsdCents` to `newUsdCents`
 * (null = cleared, or the expense deleted) puts the bank charge behind it back
 * in the pending list.
 *
 * Only when it had a USD, the figure really moves, and the expense was not
 * filed FROM a charge. That last one is the 2026-12-28 review's WEB-43: an
 * `auto_` expense's own charge is dismissed, never assigned, so the search
 * below could only ever find ANOTHER purchase's charge with the same USD — and
 * put that one back to pending with its expense still verified. The Swift twin
 * is BankChargeInbox.reopensCharge; both run shared/small-twin-vectors.json.
 */
export function reopensCharge(
  expenseId: string,
  previousUsdCents: number | null,
  newUsdCents: number | null,
): boolean {
  if (expenseId.startsWith(AUTO_EXPENSE_PREFIX)) return false;
  return previousUsdCents !== null && previousUsdCents !== newUsdCents;
}

/**
 * The bank charge to put back in the pending list when an expense's
 * verification is taken back. An expense records only the USD it was
 * verified with, so: an assigned charge with exactly that USD, dated within
 * REOPEN_WINDOW_DAYS of the expense, the nearest one. Without it a wrong
 * match cost the charge for good (2026-12-01 review, IOS-2). The Swift twin
 * is BankChargeInbox.chargeToReopen; both run the shared vectors.
 */
export function chargeToReopen<
  T extends { usdCents: number; date: string; assigned?: boolean },
>(charges: readonly T[], usdCents: number, expenseDate: string): T | null {
  const day = (d: string) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));
  let best: T | null = null;
  let bestDistance = Infinity;
  for (const charge of charges) {
    if (charge.assigned !== true || charge.usdCents !== usdCents) continue;
    const distance = Math.abs(day(charge.date) - day(expenseDate)) / 86_400_000;
    if (distance <= REOPEN_WINDOW_DAYS && distance < bestDistance) {
      best = charge;
      bestDistance = distance;
    }
  }
  return best;
}

