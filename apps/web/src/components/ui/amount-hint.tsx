"use client";

// Why an amount is not accepted, said next to the field.
//
// An amount that does not parse disables Guardar and nothing else: fine while
// that only meant letters, but since a third decimal is refused rather than
// rounded (2026-12-10 review, WEB-22) a figure that LOOKS right — "12.345" —
// greys the button with no word why (2026-12-28 review, W-UI-41). One
// component for every amount field, so they all say it the same way.

import { useTranslations } from "next-intl";

import { parseAmountToCents } from "@/lib/money";

export function AmountHint({
  text,
  max,
  className = "",
}: {
  /** The field's text, as typed. */
  text: string;
  /** The field's own ceiling, when it is not the ledger's. */
  max?: number;
  className?: string;
}) {
  const t = useTranslations("a11y");
  // Empty is not a problem to report: whether it is required is the form's.
  if (text.trim() === "" || parseAmountToCents(text, "", max) !== null) return null;
  return (
    <span role="alert" className={`text-[11.5px] font-semibold text-over-text ${className}`}>
      {t("amountInvalid")}
    </span>
  );
}
