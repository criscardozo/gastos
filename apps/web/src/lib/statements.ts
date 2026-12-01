// Credit-card statements — the window a set of charges belongs to.
//
// A statement has two dates that mean different things and are easy to confuse:
//   - closingDate: the last day whose charges enter THIS statement.
//   - dueDate: the last day it can be paid. Always after the closing date.
//
// There is no "open"/"closed" flag. The open statement is simply the one with
// the greatest closingDate, so closing one and opening the next is a single
// create and two clients can never disagree about which is current.
//
// A charge stores no statement id: it belongs to the statement whose
// [startDate, closingDate] contains its date, exactly as an expense belongs to
// the period containing its date. Pure module — no Firebase, no React.
//
// The Swift twin is CardLogic (apps/ios/Gastos/Core/CardLogic.swift); both run
// shared/card-statement-vectors.json. Change the vector first.

import { addDays, daysInMonth } from "./periods";

/** The two cards the household actually carries. */
export type CardBrand = "visa" | "mastercard";

export const CARD_BRANDS: readonly CardBrand[] = ["visa", "mastercard"] as const;

export interface StatementRange {
  startDate: string;
  closingDate: string;
  dueDate: string;
}

/** Whether a charge dated `date` enters this statement. */
export function containsCharge(
  statement: Pick<StatementRange, "startDate" | "closingDate">,
  date: string,
): boolean {
  return statement.startDate <= date && date <= statement.closingDate;
}

/**
 * The statement under way: the one with the greatest closingDate. Null when
 * none has been opened yet, which is what the empty state keys off.
 */
export function currentStatement<T extends StatementRange>(
  statements: readonly T[],
): T | null {
  if (statements.length === 0) return null;
  return statements.reduce((latest, s) =>
    s.closingDate > latest.closingDate ? s : latest,
  );
}

/**
 * The same day of the month, `months` later, clamped to the target month's
 * length. Statements keep their day of the month ("cierra el 27"), so this is
 * how the next one is proposed.
 */
export function addMonthsKeepingDay(date: string, months: number): string {
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  const day = Number(date.slice(8, 10));
  const total = month - 1 + months;
  const targetYear = year + Math.floor(total / 12);
  const targetMonth = (((total % 12) + 12) % 12) + 1;
  const clamped = Math.min(day, daysInMonth(targetYear, targetMonth));
  return `${targetYear.toString().padStart(4, "0")}-${targetMonth
    .toString()
    .padStart(2, "0")}-${clamped.toString().padStart(2, "0")}`;
}


/**
 * What to prefill the "close and open the next" dialog with: both dates one
 * month on, keeping their day, and a window that starts the day after the
 * statement being closed — so no charge can fall between two statements.
 *
 * A proposal, not a decision: the user confirms or overrides both dates, which
 * is the point of asking at all (banks move these around).
 */
export function nextStatementProposal(previous: StatementRange): StatementRange {
  return {
    startDate: addDays(previous.closingDate, 1),
    closingDate: addMonthsKeepingDay(previous.closingDate, 1),
    dueDate: addMonthsKeepingDay(previous.dueDate, 1),
  };
}

/**
 * Today, pulled inside a statement's window. A charge belongs to whichever
 * statement contains its date, so a date outside the one on screen would file
 * the charge somewhere else — it would be saved, and then not be there.
 */
export function clampToStatement(today: string, statement: StatementRange | null): string {
  if (statement === null) return today;
  if (today < statement.startDate) return statement.startDate;
  if (today > statement.closingDate) return statement.closingDate;
  return today;
}

/**
 * A first statement has no predecessor to chain from, so today seeds it: this
 * calendar month, closing on its last day, payable on the 10th of the next.
 */
export function firstProposal(today: string): StatementRange {
  const [year, month] = [Number(today.slice(0, 4)), Number(today.slice(5, 7))];
  const endOfMonth = daysInMonth(year, month);
  const closing = `${today.slice(0, 7)}-${String(endOfMonth).padStart(2, "0")}`;
  const dueMonth = month === 12 ? 1 : month + 1;
  const dueYear = month === 12 ? year + 1 : year;
  return {
    startDate: `${today.slice(0, 7)}-01`,
    closingDate: closing,
    dueDate: `${dueYear}-${String(dueMonth).padStart(2, "0")}-10`,
  };
}

/**
 * Whether `today` has already passed the statement's closing date.
 *
 * When it has, a charge made today does NOT belong to this statement: charges
 * are filed by their own date, so the screen would have to date it on the
 * closing day to keep it visible — filing a September purchase into August.
 * The honest answer is to close the statement and open the next one, which is
 * what the warning says.
 */
export function isPastClosing(
  today: string,
  statement: StatementRange | null,
): boolean {
  return statement !== null && today > statement.closingDate;
}

/** Total of a set of charges, in USD cents. */
export function statementTotalUsdCents(
  charges: readonly { usdCents: number }[],
): number {
  return charges.reduce((sum, charge) => sum + charge.usdCents, 0);
}

/**
 * The part of a statement the bank taxes as digital services from abroad.
 *
 * Its own function rather than a filter at the call site because the default
 * matters: a charge written before the flag existed has no `digital` field, and
 * the converter reads that as true. Getting it backwards here would quietly
 * drop two tax lines rather than fail.
 */
export function digitalUsdCents(
  charges: readonly { usdCents: number; digital: boolean }[],
): number {
  return charges.reduce(
    (sum, charge) => (charge.digital ? sum + charge.usdCents : sum),
    0,
  );
}

/** Per-card subtotals, for the breakdown under the statement total. */
export function totalsByCard(
  charges: readonly { card: string; usdCents: number }[],
): Record<string, number> {
  const totals: Record<string, number> = {};
  for (const charge of charges) {
    totals[charge.card] = (totals[charge.card] ?? 0) + charge.usdCents;
  }
  return totals;
}
