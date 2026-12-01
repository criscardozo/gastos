// The add row's date: empty means "today", and has to stay empty until the
// person picks one.
//
// The row is drawn from a RESOLVED form (an empty date shown as today) and
// every field writes the whole form back, so the first keystroke in the
// amount stored today's date as if somebody had chosen it. From then on the
// field no longer followed the household's today: a tab left open past
// midnight filed the next day's expenses on the day before, and across a
// period boundary into the previous period's budget (review 2026-12-01,
// WEB-2). /nuevo never had this — it keeps its date apart and resolves it
// (`effectiveDate`) only where it reads it.
//
// Pure module: no React, no clock.

/**
 * What to store after the row wrote `next` back. `shownDate` is the date the
 * row was drawn with; when `next` still carries it, this edit did not touch
 * the date, so whatever was stored — empty included — is kept.
 */
export function keepUntouchedDate<T extends { date: string }>(
  stored: T,
  next: T,
  shownDate: string,
): T {
  return { ...next, date: next.date === shownDate ? stored.date : next.date };
}
