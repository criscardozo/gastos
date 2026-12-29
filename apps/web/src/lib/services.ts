// Recurring bills — the "Servicios" register.
//
// The one piece of real logic here is WHEN a service falls due. A stored date
// would be wrong the moment the month turned, so a service stores a rule
// (`dueDay` + `interval`, plus `anchorMonth` for anything less frequent than
// monthly, or `anchorDate` for a fortnightly one) and the date is derived from
// today. That way nobody has to maintain it and both members always see the
// same answer. The cases both platforms run are shared/service-due-vectors.json.
//
// Pure module: no Firebase, no React. Dates are the same zero-padded
// "YYYY-MM-DD" calendar strings the rest of the app uses, computed against a
// `today` the caller resolves in the HOUSEHOLD timezone.

import { addDays, daysBetween, daysInMonth } from "./periods";

export type ServiceInterval =
  | "fortnightly"
  | "monthly"
  | "bimonthly"
  | "quarterly"
  | "biannual"
  | "yearly";

export type PaidWith = "debit" | "credit";

export const SERVICE_INTERVALS: readonly ServiceInterval[] = [
  "fortnightly",
  "monthly",
  "bimonthly",
  "quarterly",
  "biannual",
  "yearly",
] as const;

/** The shape the due-date maths needs; the Firestore doc carries more. */
export interface DueRule {
  interval: ServiceInterval;
  /** 1..31. Clamped down in months that are shorter than it. */
  dueDay: number;
  /** 1..12 — which month the cycle lands on. Null/absent when monthly. */
  anchorMonth?: number | null;
  /**
   * `YYYY-MM-DD`, fortnightly only: any one date the bill falls due. A
   * fortnight cannot be told from a day of the month — it drifts two or three
   * days a month — so it needs a real date to count fourteen days from.
   */
  anchorDate?: string | null;
}

/** Days between two consecutive due dates of a fortnightly bill. */
const FORTNIGHT_DAYS = 14;

/**
 * The fortnightly anchor, when there is a usable one. Without it the bill is
 * read as monthly on its `dueDay` — what a client that predates fortnightly
 * shows, what the web's converter already did, and now what both platforms'
 * maths do (2026-12-10 review, DIV-4: Swift counted from today, so the bill
 * read "due today" every day). The rules keep such a document from existing.
 */
function fortnightAnchor(rule: DueRule): string | null {
  if (rule.interval !== "fortnightly") return null;
  const anchor = rule.anchorDate ?? null;
  if (anchor === null || !/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(anchor)) {
    return null;
  }
  return anchor;
}

/**
 * How many months apart two consecutive due dates are. A fortnightly bill
 * falls in every month, so for the month walk below it behaves as monthly.
 */
export function intervalMonths(interval: ServiceInterval): number {
  switch (interval) {
    case "fortnightly":
    case "monthly":
      return 1;
    case "bimonthly":
      return 2;
    case "quarterly":
      return 3;
    case "biannual":
      return 6;
    case "yearly":
      return 12;
  }
}

/**
 * `YYYY-MM-DD` for a (year, month, day), with the day clamped to the month's
 * length. A bill due "on the 31st" is due on the 28th of February — moving it
 * into March instead would report the wrong month entirely.
 */
function clampedDate(year: number, month: number, day: number): string {
  const clamped = Math.min(day, daysInMonth(year, month));
  return `${year.toString().padStart(4, "0")}-${month
    .toString()
    .padStart(2, "0")}-${clamped.toString().padStart(2, "0")}`;
}

/** Whether a 1-based month is one this rule falls due in. */
function isDueMonth(rule: DueRule, month: number): boolean {
  const step = intervalMonths(rule.interval);
  if (step === 1) return true;
  const anchor = rule.anchorMonth ?? 1;
  return (((month - anchor) % step) + step) % step === 0;
}

/**
 * The first due date on or after `today`. "On" matters: a bill due today is due
 * today, not next month.
 *
 * Walks forward month by month rather than doing modular arithmetic in one shot,
 * because the clamping makes the answer depend on each candidate month's length.
 * At most `step + 1` iterations: if this month is a due month whose day has
 * already passed, the next one is exactly `step` months away.
 */
export function nextDueDate(rule: DueRule, today: string): string {
  const anchor = fortnightAnchor(rule);
  if (anchor !== null) {
    // The anchor is one due date of the cycle, not where it starts, so the
    // cycle runs backwards from it too: an anchor typed as "the next one,
    // in three weeks" still has a due date this week.
    const offset = daysBetween(anchor, today);
    const ahead =
      ((-offset % FORTNIGHT_DAYS) + FORTNIGHT_DAYS) % FORTNIGHT_DAYS;
    return addDays(today, ahead);
  }
  const step = intervalMonths(rule.interval);
  let year = Number(today.slice(0, 4));
  let month = Number(today.slice(5, 7));

  for (let i = 0; i <= step; i += 1) {
    if (isDueMonth(rule, month)) {
      const candidate = clampedDate(year, month, rule.dueDay);
      if (candidate >= today) return candidate;
    }
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }
  // Unreachable: a due month always occurs within one full cycle.
  return clampedDate(year, month, rule.dueDay);
}

/** Whole days from `today` to the next due date. 0 means "due today". */
export function daysUntilDue(rule: DueRule, today: string): number {
  return daysBetween(today, nextDueDate(rule, today));
}

/**
 * Sort key for the list: soonest due first, ties broken by name so the order
 * never flickers between renders.
 */
export function compareByDueDate<T extends DueRule & { name: string }>(
  today: string,
): (a: T, b: T) => number {
  return (a, b) => {
    const byDate = nextDueDate(a, today).localeCompare(nextDueDate(b, today));
    return byDate !== 0 ? byDate : a.name.localeCompare(b.name);
  };
}

/** The category an expense must be in to count as paying a service. */
export const SERVICES_CATEGORY_ID = "services";

/** Whether this rule falls due in a given 1-based month. */
export function isDueInMonth(rule: DueRule, month: number): boolean {
  return isDueMonth(rule, month);
}

/**
 * How many times the rule falls due in a calendar month: 0 or 1 for the month
 * intervals, 2 or 3 for a fortnightly bill. The year matters only for the
 * fortnightly one, whose dates do not repeat from one year to the next.
 */
export function dueCountInMonth(
  rule: DueRule,
  year: number,
  month: number,
): number {
  if (fortnightAnchor(rule) === null) return isDueMonth(rule, month) ? 1 : 0;
  const first = `${year.toString().padStart(4, "0")}-${month
    .toString()
    .padStart(2, "0")}-01`;
  const last = `${first.slice(0, 8)}${daysInMonth(year, month)
    .toString()
    .padStart(2, "0")}`;
  let count = 0;
  for (let due = nextDueDate(rule, first); due <= last; due = addDays(due, FORTNIGHT_DAYS)) {
    count += 1;
  }
  return count;
}

/**
 * Case- and accent-insensitive comparison key for a name.
 *
 * The link between a service and the expense that paid it is the NAME, because
 * that is the only thing a person types twice. "Telefonía" and "telefonia" are
 * the same bill.
 */
export function nameKey(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

export interface ServiceLike extends DueRule {
  id: string;
  name: string;
  amountAudCents?: number | null;
  amountUsdCents?: number | null;
}

export interface ChargeLike {
  id: string;
  amountCents: number;
  categoryId: string;
  note: string;
  date: string;
  usdCents?: number | null;
}

export interface ServiceStatus {
  /** Falls due in the month being looked at. */
  dueThisMonth: boolean;
  /** How many times it falls due that month: 1 for most, 2 or 3 fortnightly. */
  dueCount: number;
  /** How many of its charges count: at most `dueCount`, earliest first. */
  landed: number;
  /**
   * Due this month and still owed a charge. This, not "no charge at all", is
   * when the screen offers an unmatched expense to link: a fortnightly bill
   * with one payment in was "1 de 2" for good, its second payment filed under
   * the bill's own wording and offered nowhere (2026-12-10 review, SVC-1).
   */
  waiting: boolean;
  /**
   * The charge the row reports and compares: the LATEST of the counted ones,
   * so a price that moves on the second fortnight shows up that month
   * (SVC-2). For a monthly bill that is its one charge, the earliest, as
   * before. When it is not due this month, the earliest charge there is.
   */
  charge: ChargeLike | null;
  /**
   * Every expense that paid it this month, earliest first. One for a monthly
   * bill; a fortnightly one is paid two or three times and each one counts.
   */
  charges: ChargeLike[];
  /**
   * The expense disagrees with the amount on file. Null when there is nothing
   * to compare — no charge yet, or a service quoted only in USD, which an AUD
   * expense cannot contradict.
   */
  differenceCents: number | null;
}

/**
 * Which service each of this month's service expenses paid, and whether the
 * amount on file still matches what was actually charged.
 *
 * The link is by NAME within the Servicios category: an expense filed there
 * whose note matches a service's name is that service's charge for the month.
 * Nothing is stored on either document — a link that lived in the data would
 * have to be repaired every time somebody renamed a service or fixed a typo,
 * and this one simply follows.
 *
 * `expenses` must already be limited to the month in question; this does not
 * filter by date, so the caller decides which month "this month" is.
 */
export function serviceStatuses(
  services: readonly ServiceLike[],
  expenses: readonly ChargeLike[],
  year: number,
  month: number,
): Map<string, ServiceStatus> {
  const charges = new Map<string, ChargeLike[]>();
  for (const expense of expenses) {
    if (expense.categoryId !== SERVICES_CATEGORY_ID) continue;
    const key = nameKey(expense.note);
    if (key === "") continue;
    const list = charges.get(key) ?? [];
    list.push(expense);
    charges.set(key, list);
  }
  // Earliest first, by date then id, so two charges for the same service in
  // one month give a stable answer rather than whichever arrived last.
  for (const list of charges.values()) {
    list.sort((a, b) =>
      a.date === b.date ? (a.id < b.id ? -1 : a.id > b.id ? 1 : 0) : a.date < b.date ? -1 : 1,
    );
  }

  const out = new Map<string, ServiceStatus>();
  for (const service of services) {
    const paid = charges.get(nameKey(service.name)) ?? [];
    const expected = service.amountAudCents ?? null;
    const dueCount = dueCountInMonth(service, year, month);
    const counted = paid.slice(0, dueCount);
    const charge = counted[counted.length - 1] ?? paid[0] ?? null;
    out.set(service.id, {
      dueThisMonth: dueCount > 0,
      dueCount,
      landed: counted.length,
      waiting: dueCount > 0 && counted.length < dueCount,
      charge,
      charges: paid,
      differenceCents:
        charge === null || expected === null
          ? null
          : charge.amountCents - expected,
    });
  }
  return out;
}

export interface MonthTotals {
  /** What the month's services will cost, whether or not they have landed. */
  dueAudCents: number;
  dueUsdCents: number;
  /**
   * The part of `dueUsdCents` from services quoted ONLY in dollars. Those are
   * absent from `dueAudCents`, so a screen leading with the AUD figure has to
   * say "plus US$ X" for them rather than "of which US$ X" — the caption that
   * is right for a service carrying both prices.
   */
  dueUsdOnlyCents: number;
  /** What has actually been charged so far, from the expenses. */
  chargedAudCents: number;
  chargedUsdCents: number;
  /** How many of the month's due dates have been charged, out of how many. */
  chargedCount: number;
  dueCount: number;
}

/**
 * The two figures the screen leads with: what this month costs, and how much of
 * it has already been charged.
 *
 * Replaces a "per month" average that normalised a yearly bill to a twelfth of
 * itself. That number was arithmetically fine and answered a question nobody
 * asks — it could not be reconciled against any month's actual charges, which
 * is the only thing this screen is for.
 *
 * The due side counts the amount ON FILE for services that fall due; the
 * charged side counts what the expenses say, so a bill that came in higher
 * makes the two disagree on purpose.
 */
export function monthTotals(
  services: readonly ServiceLike[],
  statuses: Map<string, ServiceStatus>,
): MonthTotals {
  const totals: MonthTotals = {
    dueAudCents: 0,
    dueUsdCents: 0,
    dueUsdOnlyCents: 0,
    chargedAudCents: 0,
    chargedUsdCents: 0,
    chargedCount: 0,
    dueCount: 0,
  };
  for (const service of services) {
    const status = statuses.get(service.id);
    if (status === undefined || !status.dueThisMonth) continue;
    // Each due date counts once: a fortnightly bill owes its amount two or
    // three times a month, and the figure has to say so.
    const times = status.dueCount;
    totals.dueCount += times;
    totals.dueAudCents += (service.amountAudCents ?? 0) * times;
    totals.dueUsdCents += (service.amountUsdCents ?? 0) * times;
    if (service.amountAudCents == null) {
      totals.dueUsdOnlyCents += (service.amountUsdCents ?? 0) * times;
    }
    // At most one charge per due date, so a duplicate does not inflate what
    // has landed — the same rule a monthly bill always had, with "one" now
    // being "as many as it falls due".
    for (const charge of status.charges.slice(0, times)) {
      totals.chargedCount += 1;
      totals.chargedAudCents += charge.amountCents;
      totals.chargedUsdCents += charge.usdCents ?? 0;
    }
  }
  return totals;
}

/**
 * Expenses filed under Servicios that match no service, for the month.
 *
 * The link is by name and nothing says so. Somebody registers "Internet Casa",
 * pays it, files the expense with the note "Amaysim Internet Casa" because
 * that is what the bill says — and the service goes on reading "Todavía no se
 * cobró" with no hint of why. Reported exactly that way: "no encuentro la
 * manera de vincularlos".
 *
 * There is no way to link them because nothing is stored to link: the name IS
 * the link. So the fix is not a new field, it is showing these where the
 * question gets asked, so the note can be pointed at the service in one press.
 *
 * Ordered like the rest of the screen — most recent first, id breaking ties —
 * so the list is stable between renders rather than following whatever order
 * the listener happened to deliver.
 */
export function unmatchedServiceExpenses<T extends ChargeLike>(
  services: readonly ServiceLike[],
  expenses: readonly T[],
): T[] {
  const known = new Set(services.map((s) => nameKey(s.name)));
  return expenses
    .filter(
      (e) =>
        e.categoryId === SERVICES_CATEGORY_ID &&
        // A blank note has nothing in it to link (SVC-3).
        nameKey(e.note) !== "" &&
        !known.has(nameKey(e.note)),
    )
    .sort((a, b) =>
      // Plain comparison, not localeCompare: ids are ASCII, and Swift's `<`
      // is the other half of this order (2026-12-28 review, IOS-49).
      a.date === b.date ? (a.id < b.id ? -1 : a.id > b.id ? 1 : 0) : a.date < b.date ? 1 : -1,
    );
}

