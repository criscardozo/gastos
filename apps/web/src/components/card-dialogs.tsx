"use client";

// The dialogs the Tarjetas screen needs: one for a charge, one for the dates of
// a statement, and one for checking a closed statement off against the paper
// one the bank sends.

import { AmountHint } from "@/components/ui/amount-hint";
import { DateInput } from "@/components/ui/date-input";
import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";

import { Icon } from "@/components/ui/icon";
import { CardMark, CARD_LABELS } from "@/components/ui/marks";
import type { CardCharge, CardFeeSettings } from "@/lib/firebase/converters";
import type { CardChargeInput } from "@/lib/firebase/mutations";
import { formatLongDate, formatShortDate } from "@/lib/dates";
import { centsToInput, formatUsd, parseAmountToCents } from "@/lib/money";
import { CARD_BRANDS, type CardBrand, type StatementRange } from "@/lib/statements";
import { displayMerchant } from "@/lib/merchant-name";
import { DIALOG_SHELL } from "@/components/ui/dialog-shell";
import { useModalFocus } from "@/components/ui/use-modal-focus";

/** The peso ceiling the security rules enforce on both `cardFees` fields. */
const ARS_MAX_CENTS = 100_000_000;

const FIELD =
  "w-full rounded-xl border border-line bg-bg px-3 py-2.5 text-sm text-ink focus:border-accent";


/** Escape closes, like every other dialog in the app. */
function useEscape(onClose: () => void) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
}

/* ── Checking a closed statement against the paper one ─────────────────── */

/**
 * Ticking off each charge, once the statement has closed.
 *
 * This used to be a checkbox on every row of the main list, which put a
 * once-a-month job in front of you every day: the list is for reading what has
 * been spent, and a column of empty checkboxes beside it reads as a chore
 * nobody asked for. Reconciling only makes sense when the bank's paper
 * statement is in your hand, and that only happens after the closing date — so
 * it lives here, and the screen offers it exactly then.
 *
 * Dismissable, unlike the start-period screen. That one guards a decision the
 * household has to make before the budget means anything; this is a job you
 * can put down halfway and pick up later, and the count says where you left
 * off.
 */
export function VerifyStatementDialog({
  charges,
  closingDate,
  locale,
  onToggle,
  onClose,
}: {
  charges: CardCharge[];
  closingDate: string;
  locale: string;
  onToggle: (charge: CardCharge, verified: boolean) => void;
  onClose: () => void;
}) {
  const dialogRef = useModalFocus<HTMLDivElement>();
  const t = useTranslations("cards");
  // "expenses", like every other dialog in this file: it is where the app's
  // save/cancel labels live. There is no `common` namespace — writing one here
  // would have rendered `common.cancel` on the button.
  const tCommon = useTranslations("expenses");
  useEscape(onClose);

  const verified = charges.filter((charge) => charge.verified).length;
  const done = verified === charges.length;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-6"
      role="presentation"
      onClick={onClose}
    >
      <div
        role="dialog"
        ref={dialogRef}
        aria-modal="true"
        aria-label={t("verifyTitle")}
        onClick={(event) => event.stopPropagation()}
        className={DIALOG_SHELL}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex flex-col gap-0.5">
            <h2 className="text-base font-bold text-ink">{t("verifyTitle")}</h2>
            <span className="text-[12px] text-ink-3">
              {t("verifyBody", {
                date: formatLongDate(closingDate, locale),
              })}
            </span>
          </div>
          <button type="button" onClick={onClose} aria-label={tCommon("close")}>
            <Icon name="close" size={20} className="text-ink-3" />
          </button>
        </div>

        {/* Where you left off. The whole reason this can be closed halfway. */}
        <span
          className="tnum self-start rounded-full px-2.5 py-1 text-[11.5px] font-bold"
          style={{
            backgroundColor: done ? "var(--good-bg)" : "var(--bg)",
            color: done ? "var(--good-text)" : "var(--ink-tertiary)",
          }}
        >
          {t("verifyProgress", { verified, total: charges.length })}
        </span>

        <div className="flex flex-col divide-y divide-soft">
          {charges.map((charge) => (
            <button
              key={charge.id}
              type="button"
              // The whole row toggles, not a 22px target beside it: one hand,
              // one thumb, twelve rows.
              onClick={() => onToggle(charge, !charge.verified)}
              aria-pressed={charge.verified}
              className="flex items-center gap-3 py-2.5 text-left"
            >
              <Icon
                name={charge.verified ? "check_circle" : "check_box_outline_blank"}
                size={22}
                style={{
                  color: charge.verified ? "var(--good)" : "var(--ink-tertiary)",
                }}
              />
              <span className="flex w-[34px] flex-none justify-center">
                <CardMark brand={charge.card} size={26} />
              </span>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-[13.5px] font-semibold text-ink">
                  {charge.detail !== "" ? displayMerchant(charge.detail) : CARD_LABELS[charge.card]}
                </span>
                <span className="text-[11px] text-ink-3">
                  {formatShortDate(charge.date, locale)}
                </span>
              </span>
              <span className="tnum flex-none text-[14px] font-bold text-ink">
                {formatUsd(charge.usdCents, locale)}
              </span>
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={onClose}
          className="h-12 rounded-full bg-accent-fill text-[15px] font-bold text-white"
        >
          {done ? t("verifyDone") : t("verifyLater")}
        </button>
      </div>
    </div>
  );
}

/* ── A charge ──────────────────────────────────────────────────────────── */

export function CardChargeDialog({
  charge,
  defaultDate,
  pastClosing,
  locale,
  onSave,
  onDelete,
  onClose,
}: {
  /** Null when adding. */
  charge: CardCharge | null;
  defaultDate: string;
  /**
   * Set when today is already past the statement's closing date, so the charge
   * is about to be filed under a window it does not belong to. Null the rest of
   * the time, which is nearly always.
   */
  pastClosing: { closingDate: string; today: string } | null;
  locale: string;
  onSave: (input: CardChargeInput) => void;
  onDelete: (() => void) | null;
  onClose: () => void;
}) {
  const dialogRef = useModalFocus<HTMLDivElement>();
  const t = useTranslations("cards");
  const tCommon = useTranslations("expenses");
  useEscape(onClose);

  const [date, setDate] = useState(charge?.date ?? defaultDate);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const tServices = useTranslations("services");
  const [detail, setDetail] = useState(charge?.detail ?? "");
  const [brand, setBrand] = useState<CardBrand>(charge?.card ?? "visa");
  // Defaults to off: on two real statements the bank taxed one merchant as a
  // digital service (DiDi) — not Uber, Amazon, Bupa or a supermarket. Taxing
  // everything 23% more overstated the bill by $ 800.000 on the second one.
  const [digital, setDigital] = useState(charge?.digital ?? false);
  const [amount, setAmount] = useState(
    centsToInput(charge?.usdCents ?? null, locale),
  );

  const usdCents = parseAmountToCents(amount, locale);
  // The date field holds text that is not a date (WEB-21): see DateInput.
  const [dateTyping, setDateTyping] = useState(false);
  const tA11y = useTranslations("a11y");
  const valid = usdCents !== null && /^\d{4}-\d{2}-\d{2}$/.test(date) && !dateTyping;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-6"
      role="presentation"
      onClick={onClose}
    >
      <div
        role="dialog"
        ref={dialogRef}
        aria-modal="true"
        aria-label={charge === null ? t("addCharge") : t("editCharge")}
        onClick={(event) => event.stopPropagation()}
        className={DIALOG_SHELL}
      >
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold text-ink">
            {charge === null ? t("addCharge") : t("editCharge")}
          </h2>
          <button type="button" onClick={onClose} aria-label={tCommon("close")}>
            <Icon name="close" size={20} className="text-ink-3" />
          </button>
        </div>

        {pastClosing !== null && (
          // Says what happened and what to do about it, rather than blocking:
          // a charge made after the closing date is perfectly real, it just
          // belongs to the next statement. Both dates are named because the
          // whole point is that they disagree.
          <p
            className="rounded-[12px] bg-warn-bg px-3 py-2.5 text-[12px] leading-snug font-semibold"
            style={{ color: "var(--warn-text)" }}
            role="alert"
          >
            {t("pastClosingBody", {
              date: formatLongDate(pastClosing.closingDate, locale),
              today: formatLongDate(pastClosing.today, locale),
            })}
          </p>
        )}

        {/* USD only: this is the card's own billing currency, so there is no
            currency to choose and nothing to convert. */}
        <label className="flex flex-col gap-1.5">
          <span className="section-label">{t("amountUsd")}</span>
          <input
            autoFocus
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            inputMode="decimal"
            placeholder="0.00"
            className={`${FIELD} tnum`}
          />
          <AmountHint text={amount} />
          {usdCents !== null && (
            <span className="tnum text-[11.5px] text-ink-3">
              {formatUsd(usdCents, locale)}
            </span>
          )}
        </label>

        <label className="flex flex-col gap-1.5">
          <span className="section-label">{t("detail")}</span>
          <input
            value={detail}
            onChange={(e) => setDetail(e.target.value)}
            maxLength={200}
            placeholder={t("detailPlaceholder")}
            className={FIELD}
          />
        </label>

        <div className="grid grid-cols-2 gap-3">
          <label className="flex flex-col gap-1.5">
            <span className="section-label">{t("date")}</span>
            <DateInput
              value={date}
              // onChange means "valid" (DateInput's contract): the flag is
              // cleared here, because onValidityChange does not fire with it.
              onChange={(value) => {
                setDate(value);
                setDateTyping(false);
              }}
              onValidityChange={(ok) => setDateTyping(!ok)}
              className={FIELD}
            />
            {dateTyping && (
              <span className="text-[11.5px] font-semibold text-over-text">
                {tA11y("dateInvalid")}
              </span>
            )}
          </label>
          <div className="flex flex-col gap-1.5">
            <span className="section-label">{t("card")}</span>
            <div className="flex gap-2">
              {CARD_BRANDS.map((value) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={brand === value}
                  onClick={() => setBrand(value)}
                  className={`flex flex-1 items-center justify-center rounded-xl border py-2 ${
                    brand === value
                      ? "border-accent bg-accent-soft"
                      : "border-line bg-bg"
                  }`}
                >
                  <CardMark brand={value} size={30} />
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Which taxes it attracts: RG 5617 falls on everything, IIBB and
            RG 4240 only on digital services from abroad. The bank decides from
            how the merchant is registered, so it has to be told rather than
            worked out — a ride-share app is one, a shop is not. */}
        <label className="flex items-center justify-between gap-3 rounded-xl border border-line bg-bg px-3 py-2.5">
          <span className="flex flex-col gap-0.5">
            <span className="text-[13px] font-semibold text-ink">
              {t("digital")}
            </span>
            <span className="text-[11.5px] text-ink-3">{t("digitalHelp")}</span>
          </span>
          <input
            type="checkbox"
            checked={digital}
            onChange={(e) => setDigital(e.target.checked)}
            className="size-[18px] flex-none accent-[var(--accent)]"
          />
        </label>

        <div className="mt-1 flex items-center gap-2.5">
          <button
            type="button"
            disabled={!valid}
            onClick={() => {
              if (usdCents === null) return;
              onSave({ date, detail: detail.trim(), card: brand, usdCents, digital });
            }}
            className="flex-1 rounded-full bg-accent-fill py-3 text-sm font-bold text-white primary-disabled"
          >
            {tCommon("save")}
          </button>
          {onDelete !== null && (
            // Asks once, like deleting a service: a card charge is gone for
            // good, with nothing to bring it back (2026-12-10 review, W-UI-28).
            <button
              type="button"
              onClick={() => {
                if (confirmDelete) onDelete();
                else setConfirmDelete(true);
              }}
              className="rounded-full border border-line px-4 py-3 text-sm font-semibold"
              style={{ color: "var(--over-text)" }}
            >
              {confirmDelete ? tServices("confirmDelete") : tCommon("delete")}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/* ── A statement's dates ───────────────────────────────────────────────── */

/**
 * Closing and due dates for the statement being opened. Both are proposed a
 * month on from the previous one — banks usually keep the day of the month —
 * but both are editable, which is the whole reason this asks instead of
 * assuming.
 */
export function StatementDatesDialog({
  proposal,
  /** The statement being closed, if any — shown so the window is obvious. */
  closing,
  /** Charges on it that nobody ticked off against the paper bill. */
  unverifiedCount,
  locale,
  onSave,
  onClose,
}: {
  proposal: StatementRange;
  closing: StatementRange | null;
  unverifiedCount: number;
  locale: string;
  onSave: (range: StatementRange, moveUnverified: boolean) => void;
  onClose: () => void;
}) {
  const dialogRef = useModalFocus<HTMLDivElement>();
  const t = useTranslations("cards");
  const tCommon = useTranslations("expenses");
  useEscape(onClose);

  const [closingDate, setClosingDate] = useState(proposal.closingDate);
  const [dueDate, setDueDate] = useState(proposal.dueDate);
  /** Second press on the primary action. Only ever true when a statement is
   * actually being closed — see `confirms` below. */
  const [confirming, setConfirming] = useState(false);
  /**
   * Carry the unverified charges over. On by default: an unticked charge is one
   * nobody could find on the paper bill, and the reason is usually that the
   * bank posted it after the closing date. Leaving it behind puts it in a
   * statement it was never on.
   */
  const [moveUnverified, setMoveUnverified] = useState(true);

  // The bill cannot be payable before it closes — the rules refuse it too.
  const ordered = dueDate > closingDate;
  const startsBefore = proposal.startDate <= closingDate;
  // Either date field holding text that is not a date (WEB-21).
  const [closingTyping, setClosingTyping] = useState(false);
  const tA11yDates = useTranslations("a11y");
  const [dueTyping, setDueTyping] = useState(false);
  const valid =
    ordered &&
    startsBefore &&
    closingDate !== "" &&
    dueDate !== "" &&
    !closingTyping &&
    !dueTyping;

  // Confirm only when something is being closed. Opening the FIRST statement
  // runs through this same dialog and closes nothing, so asking "are you sure"
  // there would be a prompt with no consequence behind it.
  const confirms = closing !== null;

  const primary = () => {
    if (confirms && !confirming) {
      setConfirming(true);
      return;
    }
    onSave(
      { startDate: proposal.startDate, closingDate, dueDate },
      moveUnverified && unverifiedCount > 0,
    );
  };

  // Editing the dates after asking makes the question stale — it named a date.
  const editDate = (set: (value: string) => void) => (value: string) => {
    setConfirming(false);
    set(value);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-6"
      role="presentation"
      onClick={onClose}
    >
      <div
        role="dialog"
        ref={dialogRef}
        aria-modal="true"
        aria-label={t("newStatement")}
        onClick={(event) => event.stopPropagation()}
        className={DIALOG_SHELL}
      >
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold text-ink">{t("newStatement")}</h2>
          <button type="button" onClick={onClose} aria-label={tCommon("close")}>
            <Icon name="close" size={20} className="text-ink-3" />
          </button>
        </div>

        <p className="text-[12.5px] text-ink-2">
          {closing !== null
            ? t("closingHint", {
                date: formatLongDate(closing.closingDate, locale),
              })
            : t("firstStatementHint")}
        </p>

        <label className="flex flex-col gap-1.5">
          <span className="section-label">{t("closingDate")}</span>
          <DateInput
            value={closingDate}
            onChange={(value) => {
              editDate(setClosingDate)(value);
              setClosingTyping(false);
            }}
            onValidityChange={(ok) => setClosingTyping(!ok)}
            className={FIELD}
          />
          <span className="text-[11.5px] text-ink-3">{t("closingDateHelp")}</span>
        </label>

        <label className="flex flex-col gap-1.5">
          <span className="section-label">{t("dueDate")}</span>
          <DateInput
            value={dueDate}
            onChange={(value) => {
              editDate(setDueDate)(value);
              setDueTyping(false);
            }}
            onValidityChange={(ok) => setDueTyping(!ok)}
            className={FIELD}
          />
          <span className="text-[11.5px] text-ink-3">{t("dueDateHelp")}</span>
        </label>

        {(closingTyping || dueTyping) && (
          <p className="text-[11.5px] font-semibold" style={{ color: "var(--over-text)" }}>
            {tA11yDates("dateInvalid")}
          </p>
        )}
        {!ordered && (
          <p className="text-[11.5px] font-semibold" style={{ color: "var(--over-text)" }}>
            {t("dueAfterClosing")}
          </p>
        )}
        {/* The other reason Guardar can be off, which used to say nothing
            (W-UI-29). */}
        {!startsBefore && (
          <p className="text-[11.5px] font-semibold" style={{ color: "var(--over-text)" }}>
            {t("closingBeforeStart", { date: formatLongDate(proposal.startDate, locale) })}
          </p>
        )}

        {/* Only when something is actually being closed, and only when there
            is something to carry. Says what it does to the data, because it
            re-dates the charges — there is no statement id to move instead. */}
        {closing !== null && unverifiedCount > 0 && (
          <label className="flex items-start gap-2.5 rounded-[14px] border border-line bg-bg px-3.5 py-3">
            <input
              type="checkbox"
              checked={moveUnverified}
              onChange={(e) => setMoveUnverified(e.target.checked)}
              className="mt-px size-4 flex-none accent-[var(--accent)]"
            />
            <span className="flex flex-col gap-px">
              <span className="text-[13px] font-bold text-ink">
                {t("moveUnverified", { count: unverifiedCount })}
              </span>
              <span className="text-[11.5px] text-ink-3">
                {t("moveUnverifiedHint", {
                  date: formatLongDate(proposal.startDate, locale),
                })}
              </span>
            </span>
          </label>
        )}

        {confirming && closing !== null && (
          // Names both dates: the question is only worth asking if it says
          // exactly what is about to happen.
          <p
            className="rounded-[12px] bg-warn-bg px-3 py-2.5 text-[12px] leading-snug font-semibold"
            style={{ color: "var(--warn-text)" }}
            role="alert"
          >
            {t("confirmClose", {
              closing: formatLongDate(closing.closingDate, locale),
              opening: formatLongDate(closingDate, locale),
            })}
          </p>
        )}

        <div className="mt-1 flex items-center gap-2.5">
          {confirming && (
            <button
              type="button"
              onClick={() => setConfirming(false)}
              className="rounded-full border border-line px-4 py-3 text-[13px] font-semibold text-ink-2"
            >
              {tCommon("cancel")}
            </button>
          )}
          <button
            type="button"
            disabled={!valid}
            onClick={primary}
            className="flex-1 rounded-full bg-accent-fill py-3 text-sm font-bold text-white primary-disabled"
          >
            {confirming
              ? t("confirmCloseCta")
              : confirms
                ? t("closeAndOpen")
                : t("openStatement")}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ── The peso side: the bank's fixed fee and a fallback rate ────────────── */

export function CardFeesDialog({
  fees,
  locale,
  onSave,
  onClose,
}: {
  fees: CardFeeSettings;
  locale: string;
  onSave: (fees: CardFeeSettings) => void;
  onClose: () => void;
}) {
  const dialogRef = useModalFocus<HTMLDivElement>();
  const t = useTranslations("cards");
  const tCommon = useTranslations("expenses");
  useEscape(onClose);

  const [commission, setCommission] = useState(
    centsToInput(fees.commissionArsCents > 0 ? fees.commissionArsCents : null, locale),
  );
  const [rate, setRate] = useState(
    fees.usdArsRate !== null ? String(fees.usdArsRate) : "",
  );

  // Both fields are optional — a household may know the fee before the rate, or
  // want to clear either — so EMPTY means "not configured". Anything typed has
  // to parse, though: unparseable input must not fall through to the same
  // result as an empty box, which would silently wipe the stored value.
  //
  // The ledger's ceiling does not apply here: these are pesos, three orders of
  // magnitude away from an AUD expense. ARS_MAX is what the rules accept.
  const typedCommission = commission.trim() !== "";
  const typedRate = rate.trim() !== "";
  const commissionCents = typedCommission
    ? parseAmountToCents(commission, locale, ARS_MAX_CENTS)
    : 0;
  const rateCents = typedRate
    ? parseAmountToCents(rate, locale, ARS_MAX_CENTS)
    : null;
  const valid =
    commissionCents !== null && (!typedRate || rateCents !== null);

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-6"
      role="presentation"
      onClick={onClose}
    >
      <div
        role="dialog"
        ref={dialogRef}
        aria-modal="true"
        aria-label={t("arsSettings")}
        onClick={(event) => event.stopPropagation()}
        className={DIALOG_SHELL}
      >
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold text-ink">{t("arsSettings")}</h2>
          <button type="button" onClick={onClose} aria-label={tCommon("close")}>
            <Icon name="close" size={20} className="text-ink-3" />
          </button>
        </div>

        <label className="flex flex-col gap-1.5">
          <span className="section-label">{t("commission")}</span>
          <input
            autoFocus
            value={commission}
            onChange={(e) => setCommission(e.target.value)}
            inputMode="decimal"
            placeholder="0.00"
            className={`${FIELD} tnum`}
          />
          <span className="text-[11.5px] text-ink-3">{t("commissionHelp")}</span>
        </label>

        <label className="flex flex-col gap-1.5">
          <span className="section-label">{t("fallbackRate")}</span>
          <input
            value={rate}
            onChange={(e) => setRate(e.target.value)}
            inputMode="decimal"
            placeholder="1514,50"
            className={`${FIELD} tnum`}
          />
          <span className="text-[11.5px] text-ink-3">{t("fallbackRateHelp")}</span>
        </label>

        <button
          type="button"
          disabled={!valid}
          onClick={() => {
            if (!valid || commissionCents === null) return;
            onSave({
              commissionArsCents: commissionCents,
              // Parsed as cents to reuse the locale-aware parser, then divided
              // back: a rate is a plain number, not money.
              usdArsRate: rateCents === null ? null : rateCents / 100,
            });
          }}
          className="mt-1 rounded-full bg-accent-fill py-3 text-sm font-bold text-white primary-disabled"
        >
          {tCommon("save")}
        </button>
      </div>
    </div>
  );
}
