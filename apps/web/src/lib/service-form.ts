// The Servicios form as data: what the dialog holds, and what it saves.
//
// Pure, so the rules that decide what a form turns into are tested rather
// than living inline in the dialog, covered by one E2E path (2026-12-10
// review, WEB-29): which fields count for which interval, the fortnightly
// bill's dueDay coming from its anchor, and when nothing may be saved.

import type { ServiceInput } from "./firebase/mutations";
import { parseAmountToCents } from "./money";
import type { DueRule, PaidWith, ServiceInterval } from "./services";

/** What the dialog's fields hold, as typed. */
export interface ServiceForm {
  name: string;
  aud: string;
  usd: string;
  interval: ServiceInterval;
  /** The day field, as typed. Ignored when fortnightly. */
  dueDay: string;
  /** "1".."12". Only for the month intervals other than monthly. */
  anchorMonth: string;
  /** "YYYY-MM-DD". Only for fortnightly. */
  anchorDate: string;
  /** The date field holds text that is not a date (see DateInput). */
  anchorTyping: boolean;
  paidWith: PaidWith;
}

/**
 * The due-date rule the form describes, or null when it does not describe
 * one yet (an empty or impossible day, a half-typed date). Enough to preview
 * the next due date and to carry a rule across an interval change, which is
 * why it is apart from the name and the prices.
 */
export function formRule(form: ServiceForm): (DueRule & { dueDay: number }) | null {
  const fortnightly = form.interval === "fortnightly";
  if (fortnightly && (form.anchorTyping || !/^\d{4}-\d{2}-\d{2}$/.test(form.anchorDate))) {
    return null;
  }
  // A fortnightly bill stores its anchor's day as `dueDay` too (the rules
  // insist), so every reader that wants "the day" has one — an older client,
  // which knows no fortnightly, then shows it as monthly on that day.
  const day = fortnightly ? Number(form.anchorDate.slice(8, 10)) : Number(form.dueDay);
  if (!Number.isInteger(day) || day < 1 || day > 31) return null;
  return {
    interval: form.interval,
    dueDay: day,
    anchorMonth:
      form.interval === "monthly" || fortnightly ? null : Number(form.anchorMonth),
    anchorDate: fortnightly ? form.anchorDate : null,
  };
}

/** What saving the form writes, or null while it cannot be saved. */
export function serviceFormInput(form: ServiceForm, locale: string): ServiceInput | null {
  const rule = formRule(form);
  if (rule === null || form.name.trim() === "") return null;
  const amountAudCents = parseAmountToCents(form.aud, locale);
  const amountUsdCents = parseAmountToCents(form.usd, locale);
  // A figure typed that does not parse blocks saving rather than being
  // dropped: "either may be left blank" means blank, and an old version let
  // "1,2,3" in AUD beside a valid USD save as a USD-only service.
  if (form.aud.trim() !== "" && amountAudCents === null) return null;
  if (form.usd.trim() !== "" && amountUsdCents === null) return null;
  // At least one price: a row with neither says nothing, and the rules agree.
  if (amountAudCents === null && amountUsdCents === null) return null;
  return {
    name: form.name.trim(),
    amountAudCents,
    amountUsdCents,
    interval: rule.interval,
    dueDay: rule.dueDay,
    anchorMonth: rule.anchorMonth ?? null,
    anchorDate: rule.anchorDate ?? null,
    paidWith: form.paidWith,
  };
}
