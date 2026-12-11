"use client";

// The rules, on the settings screen, next to the other registers.
//
// It lives here rather than on Servicios because it is not a bill: nothing in
// this list is due on a date, and nothing about it is summed. It is a set of
// instructions for what to do when the bank reports something we recognise.

import { useState } from "react";
import { useTranslations } from "next-intl";

import { Icon } from "@/components/ui/icon";
import { ReadFailedLine } from "@/components/ui/read-failed";
import { RecurringRuleDialog } from "@/components/recurring-rule-dialog";
import { useAppError } from "@/components/app-error";
import { useAuth, useHousehold } from "@/components/providers";
import { getFirebaseClient } from "@/lib/firebase/client";
import {
  useBankCharges,
  useLearnedRate,
  useRecurringRules,
  useServices,
} from "@/lib/firebase/hooks";
import {
  addRecurringRule,
  deleteRecurringRule,
  fileRecurringExpense,
  updateRecurringRule,
  type RecurringRuleInput,
} from "@/lib/firebase/mutations";
import type { Household, RecurringRuleDoc } from "@/lib/firebase/converters";
import { pendingExpenseCharges } from "@/lib/cards";
import { claimsOfOneRule } from "@/lib/recurring";
import { isArchived } from "@/lib/categories";
import { formatCents } from "@/lib/money";

export function RecurringRulesCard({
  household,
  locale,
}: {
  household: Household;
  locale: string;
}) {
  const t = useTranslations("recurring");
  const tCat = useTranslations("categories");
  const { user } = useAuth();
  const { today } = useHousehold();
  const { write } = useAppError();
  const { rules, failed: rulesFailed } = useRecurringRules(household.id);
  const { charges } = useBankCharges(household.id);
  // Prices a rule that states no amount — the same window, and so the same
  // rate, as the run that files it.
  const learnedRate = useLearnedRate(household.id, today);

  const [editing, setEditing] = useState<RecurringRuleDoc | null>(null);
  const [adding, setAdding] = useState(false);

  // Only while the dialog is open — see the same call on the Gastos screen.
  const servicesForRule = useServices(
    adding || editing !== null ? household.id : null,
  ).services;

  // What a rule saved here may file — the same list the Gastos run and its
  // dialog use, credit-card charges left out (review 2026-12-01, WEB-1).
  const expenseCharges = pendingExpenseCharges(charges, household.cards);
  const pendingMerchants = expenseCharges
    .map((c) => c.merchant)
    .filter((m) => m !== "");

  const label = (id: string) => {
    const def = household.categories[id];
    // A category since deleted reads as the app says it everywhere else,
    // never as its raw id (2026-12-10 review, W-UI-26).
    if (def === undefined) return tCat("deleted");
    return def.key !== undefined ? tCat(def.key) : def.name;
  };

  /**
   * Save the rule and immediately file whatever it already recognises.
   *
   * The icon that opens this dialog sits ON a pending charge, so that charge is
   * the whole reason the rule exists — leaving it in the list until the next
   * launch made the rule look like it had not worked.
   */
  const saveAndApply = (input: RecurringRuleInput, existingId?: string) => {
    const fb = getFirebaseClient();
    if (fb === null || user === null) return;
    // Written and moved on: nothing waits for the server (WEB-25).
    let ruleId = existingId;
    if (ruleId === undefined) {
      const added = addRecurringRule(fb.db, household.id, user.uid, input);
      ruleId = added.id;
      write(added.written);
    } else {
      write(updateRecurringRule(fb.db, household.id, ruleId, input));
    }
    // An archived category takes no new expenses (the rules refuse them), and
    // the automatic run already skips such a rule; saving one here filed into
    // it and came back as an error (WEB-26). The rule is kept; it files once
    // the category is back.
    if (isArchived(household.categories[input.categoryId])) return;
    for (const claim of claimsOfOneRule(
      expenseCharges,
      { id: ruleId, ...input },
      learnedRate,
    )) {
      if (claim.amountAudCents === null) continue;
      write(
        fileRecurringExpense(
          fb.db,
          household.id,
          user.uid,
          claim.charge,
          { id: ruleId, categoryId: input.categoryId, note: input.note },
          claim.amountAudCents,
          claim.estimated,
        ),
      );
    }
  };

  const close = () => {
    setEditing(null);
    setAdding(false);
  };

  return (
    <section className="flex flex-col gap-2.5">
      <div className="flex items-center justify-between px-1">
        <span className="section-label">{t("title")}</span>
        {/* No "add" over a list that could not be read: the rule may already
            be there (review 2026-12-01, WEB-3). */}
        {!rulesFailed && (
        <button
          type="button"
          onClick={() => setAdding(true)}
          className="text-[11.5px] font-bold text-accent-strong"
        >
          {t("add")}
        </button>
        )}
      </div>
      <p className="px-1 text-[11.5px] text-ink-3">{t("subtitle")}</p>

      <div className="flex flex-col rounded-[18px] border border-line bg-surface">
        {rulesFailed ? (
          <div className="px-4 py-3">
            <ReadFailedLine message={t("readFailed")} />
          </div>
        ) : rules.length === 0 ? (
          <p className="px-4 py-4 text-[13px] text-ink-3">{t("empty")}</p>
        ) : (
          rules.map((rule, i) => (
            <button
              key={rule.id}
              type="button"
              onClick={() => setEditing(rule)}
              className={`flex items-center gap-3 px-4 py-3 text-left ${
                i > 0 ? "border-t border-line" : ""
              }`}
            >
              <Icon name="autorenew" size={17} className="flex-none text-ink-3" />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-sm font-semibold text-ink">
                  {rule.pattern}
                </span>
                <span className="truncate text-[12px] text-ink-3">
                  {rule.note} · {label(rule.categoryId)}
                </span>
              </span>
              <span className="tnum flex-none text-[13px] font-semibold text-ink-2">
                {rule.amountAudCents === null
                  ? t("amountAsk")
                  : formatCents(rule.amountAudCents, household.currency, locale)}
              </span>
            </button>
          ))
        )}
      </div>

      {(adding || editing !== null) && (
        <RecurringRuleDialog
          rule={editing}
          household={household}
          locale={locale}
          pendingMerchants={pendingMerchants}
          services={servicesForRule}
          onSave={(input) => {
            saveAndApply(input, editing?.id);
            close();
          }}
          onDelete={
            editing === null
              ? null
              : () => {
                  const fb = getFirebaseClient();
                  if (fb === null) return;
                  write(deleteRecurringRule(fb.db, household.id, editing.id));
                  close();
                }
          }
          onClose={close}
        />
      )}
    </section>
  );
}
