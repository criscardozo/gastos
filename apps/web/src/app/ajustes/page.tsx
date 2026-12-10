"use client";

// Ajustes (design 4c): default budget vs current period, preferences
// (language, theme), household + invite code, sign out.

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { signOut } from "firebase/auth";

import {
  useAuth,
  useHousehold,
  useLocale,
  type Locale,
} from "@/components/providers";
import { Icon } from "@/components/ui/icon";
import { AvatarPair } from "@/components/ui/avatar";
import { Segmented } from "@/components/ui/segmented";
import { CardsCard } from "@/components/cards-card";
import { CategoriesCard } from "@/components/categories-card";
import { RecurringRulesCard } from "@/components/recurring-rules-card";
import { ImportExpenses } from "@/components/import-expenses";
import { ExtendPeriodDialog } from "@/components/extend-period-dialog";
import { StartEarlyDialog } from "@/components/start-early-dialog";
import { reportAppError } from "@/components/app-error";
import { parseBudgetAmount } from "@/components/budget-amount-field";
import { MAX_HOUSEHOLD_NAME_CHARACTERS } from "@/lib/limits";
import { getFirebaseClient } from "@/lib/firebase/client";
import { useDbWrite } from "@/components/use-db-write";
import {
  createInvite,
  extendPeriodToFortnight,
  startPeriodEarly,
  updateDefaultBudget,
  updateHouseholdName,
  updatePeriodAmount,
  updateUserLanguage,
} from "@/lib/firebase/mutations";
import { centsToInput, formatCents } from "@/lib/money";
import { formatPeriodRange } from "@/lib/dates";
import { startNextEarly, type PeriodType } from "@/lib/periods";
import { fetchPeriodSpent } from "@/lib/firebase/hooks";
import { allCategoriesCount, budgetCategoryIds } from "@/lib/categories";
import { useTransientFlag } from "@/components/use-transient-flag";
import {
  applyTheme,
  readStoredTheme,
  storeTheme,
  type ThemePref,
} from "@/lib/theme";

/* Amount that flips into a small inline editor on click. */
function EditableAmount({
  cents,
  currency,
  locale,
  bold,
  onSave,
}: {
  cents: number;
  currency: string;
  locale: string;
  bold?: boolean;
  onSave: (cents: number) => void;
}) {
  const t = useTranslations("settings");
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState("");

  const commit = () => {
    const parsed = parseBudgetAmount(value, locale);
    if (parsed !== null && parsed !== cents) onSave(parsed);
    setEditing(false);
  };

  if (editing) {
    return (
      <input
        autoFocus
        type="text"
        inputMode="decimal"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") commit();
          if (e.key === "Escape") setEditing(false);
        }}
        className="tnum w-28 rounded-[10px] border border-pill bg-bg px-2.5 py-1 text-right text-sm font-semibold text-ink"
        aria-label={t("editAmount")}
      />
    );
  }
  return (
    <button
      type="button"
      onClick={() => {
        setValue(centsToInput(cents, locale));
        setEditing(true);
      }}
      className={`tnum text-sm ${
        bold ? "font-bold text-ink" : "font-semibold text-ink-2"
      } underline-offset-4 hover:underline`}
      title={t("editAmount")}
    >
      {formatCents(cents, currency, locale)}
    </button>
  );
}

/** Household name that flips into an inline editor on click. Empty input is
 * rejected rather than saved — the rules require 1..60 characters. */
function EditableHouseholdName({
  name,
  onSave,
}: {
  name: string;
  onSave: (name: string) => void;
}) {
  const t = useTranslations("settings");
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState("");

  const commit = () => {
    const trimmed = value.trim().slice(0, 60);
    if (trimmed !== "" && trimmed !== name) onSave(trimmed);
    setEditing(false);
  };

  if (editing) {
    return (
      <input
        autoFocus
        type="text"
        maxLength={MAX_HOUSEHOLD_NAME_CHARACTERS}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") commit();
          if (e.key === "Escape") setEditing(false);
        }}
        aria-label={t("renameHousehold")}
        className="min-w-0 flex-1 rounded-[10px] border border-pill bg-bg px-2.5 py-1 text-sm font-semibold text-ink"
      />
    );
  }
  return (
    <button
      type="button"
      onClick={() => {
        setValue(name);
        setEditing(true);
      }}
      title={t("renameHousehold")}
      className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
    >
      <span className="truncate text-sm font-semibold text-ink underline-offset-4 hover:underline">
        {name}
      </span>
      <Icon name="edit" size={14} className="flex-none text-ink-3" />
    </button>
  );
}

function Toggle({
  checked,
  onChange,
  ariaLabel,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  ariaLabel: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      onClick={() => onChange(!checked)}
      className="relative h-[26px] w-11 flex-none rounded-full transition-colors"
      style={{ background: checked ? "var(--good)" : "var(--track)" }}
    >
      <span
        className="absolute top-[2px] h-[22px] w-[22px] rounded-full bg-white shadow-[0_1px_3px_rgba(0,0,0,.2)] transition-all"
        style={{ left: checked ? 20 : 2 }}
      />
    </button>
  );
}

/**
 * Which build is running and when it was last updated.
 *
 * Every value is stamped at BUILD time by next.config.ts (version from
 * package.json, commit + its date from Vercel's environment or from git), so
 * nobody has to remember to bump a string — and what the card says is
 * necessarily what is deployed.
 */
function VersionCard({ locale }: { locale: string }) {
  const t = useTranslations("settings");

  const version = process.env.NEXT_PUBLIC_APP_VERSION ?? "";
  const sha = process.env.NEXT_PUBLIC_BUILD_SHA ?? "";
  const isoDate = process.env.NEXT_PUBLIC_BUILD_DATE ?? "";

  const built = isoDate !== "" ? new Date(isoDate) : null;
  const updated =
    built !== null && !Number.isNaN(built.getTime())
      ? new Intl.DateTimeFormat(locale === "es" ? "es-AR" : "en-AU", {
          day: "numeric",
          month: "short",
          year: "numeric",
          hour: "2-digit",
          minute: "2-digit",
          hour12: locale !== "es",
        }).format(built)
      : t("versionUnknown");

  return (
    <div className="flex items-center justify-between gap-3 rounded-[18px] border border-line bg-surface px-[18px] py-3.5">
      <div className="flex flex-col gap-0.5">
        <span className="section-label">{t("version")}</span>
        <span className="tnum text-[13.5px] font-bold text-ink">
          {version !== "" ? `v${version}` : t("versionUnknown")}
          {sha !== "" && (
            <span className="ml-1.5 font-semibold text-ink-3">{sha}</span>
          )}
        </span>
      </div>
      <div className="flex flex-col items-end gap-0.5">
        <span className="section-label">{t("versionUpdated")}</span>
        <span className="tnum text-[13.5px] font-semibold text-ink-2">
          {updated}
        </span>
      </div>
    </div>
  );
}

function inviteCodeKey(householdId: string): string {
  return `gd:inviteCode:${householdId}`;
}

export default function SettingsPage() {
  const t = useTranslations("settings");
  const withDb = useDbWrite();
  const tp = useTranslations("period");
  const tExtend = useTranslations("extendPeriod");
  const tEarly = useTranslations("startEarly");
  const tAuth = useTranslations("auth");
  const { locale, setLocale } = useLocale();
  const { user } = useAuth();
  const { household, periods, currentPeriod, today, openStartPeriod } = useHousehold();

  const [copied, flashCopied] = useTransientFlag();
  const [extending, setExtending] = useState(false);
  const [startingEarly, setStartingEarly] = useState(false);
  const [inviteCode, setInviteCode] = useState<string | null>(null);

  // Manual theme (per-device, localStorage) — read after mount to avoid a
  // server/client hydration mismatch.
  const [theme, setTheme] = useState<ThemePref>("system");
  useEffect(() => {
    // localStorage is not readable while the shell is prerendered; after
    // mount is the only place, which is what the comment above already says.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setTheme(readStoredTheme());
  }, []);
  const changeTheme = (next: ThemePref) => {
    setTheme(next);
    storeTheme(next);
    applyTheme(next);
  };

  const householdFull = (household?.memberIds.length ?? 0) >= 2;
  const householdId = household?.id ?? null;
  const uid = user?.uid ?? null;

  // Invites can't be listed (rules), so the creator's code is remembered in
  // localStorage; if lost, a fresh invite doc is minted.
  useEffect(() => {
    if (householdId === null || uid === null || householdFull) return;
    const stored = localStorage.getItem(inviteCodeKey(householdId));
    if (stored !== null) {
      // reads localStorage, and mints an invite doc when it is empty. Both
      // are effects; neither can happen in render.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setInviteCode(stored);
      return;
    }
    const fb = getFirebaseClient();
    if (fb === null) return;
    let cancelled = false;
    void createInvite(fb.db, uid, householdId)
      .then((code) => {
        if (cancelled) return;
        localStorage.setItem(inviteCodeKey(householdId), code);
        setInviteCode(code);
      })
      // Swallowed on purpose: the code is generated lazily when the invite card
      // is opened, and failing to mint one shows the card without a code. There
      // is nothing the user did that could be reported as not having worked.
      .catch((error) => {
        console.error("[gastos] createInvite", error);
      });
    return () => {
      cancelled = true;
    };
  }, [householdId, uid, householdFull]);

  if (household === null || user === null) return null;

  const members = household.memberIds
    .map((id) => household.memberProfiles[id])
    .filter((p) => p !== undefined)
    .map((p) => ({ name: p.displayName, color: p.color }));


  // Starting the next period today. Offered only when it makes sense for the
  // period under way (startNextEarly) and nothing already answered sits in the
  // days the new period would take: a later period nobody confirmed is
  // replaced in the same batch, one somebody did is a decision this does not
  // overrule.
  const early =
    currentPeriod !== null && today !== null
      ? startNextEarly(currentPeriod, today, household.defaultBudget.period)
      : null;
  const overlapped =
    early === null || currentPeriod === null
      ? []
      : periods.filter(
          (p) =>
            p.startDate > currentPeriod.startDate &&
            p.startDate <= early.next.endDate,
        );
  const canStartEarly = early !== null && overlapped.every((p) => !p.confirmed);

  const confirmStartEarly = () => {
    setStartingEarly(false);
    const fb = getFirebaseClient();
    if (fb === null || early === null || currentPeriod === null) return;
    // The carry-over is worked out as materialization does it: only with
    // rollover on, from what the period under way spent in the days it keeps.
    const carry =
      household.defaultBudget.rollover === true
        ? fetchPeriodSpent(
            fb.db,
            household.id,
            { startDate: currentPeriod.startDate, endDate: early.endDate },
            allCategoriesCount(household.categories)
              ? null
              : budgetCategoryIds(household.categories),
          ).then((spent) => currentPeriod.amountCents - spent)
        : Promise.resolve(0);
    void carry
      .then((rolloverCents) =>
        startPeriodEarly(
          fb.db,
          household.id,
          currentPeriod.startDate,
          early,
          household.defaultBudget.period,
          household.defaultBudget.amountCents,
          rolloverCents,
          overlapped.map((p) => p.startDate),
        ),
      )
      .catch(reportAppError);
  };

  const copyCode = async () => {
    if (inviteCode === null) return;
    try {
      await navigator.clipboard.writeText(inviteCode);
      flashCopied(2000);
    } catch {
      // Clipboard unavailable — the code is visible to copy by hand.
    }
  };

  // Left-aligned, not centred: centred, this column put the title 226px to
  // the right of every other screen's, and it jumped sideways on each switch
  // of tab.
  //
  // From xl up, two columns, as wide as Inicio and Gastos: the budget and the
  // preferences on the left with the household under them, everything about
  // categories and charges on the right. Three wrappers rather than two, so
  // that below xl the DOM order IS the single column's order, unchanged — the
  // grid places them, nothing is reordered.
  return (
    <div className="flex w-[660px] max-w-full flex-col gap-3.5 xl:grid xl:w-full xl:grid-cols-2 xl:grid-rows-[auto_auto_1fr] xl:items-start xl:gap-x-4">
      <h1 className="mb-1 text-[22px] font-bold text-ink xl:col-span-2">{t("title")}</h1>

      <div className="flex flex-col gap-3.5 xl:col-start-1 xl:row-start-2">
      {/* Default budget + this period — side by side only in the lg..xl
          single column; stacked below lg (iPad portrait) and in xl's
          half-width column. */}
      <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-2 xl:grid-cols-1">
        <div className="flex flex-col gap-2.5 rounded-[18px] border border-line bg-surface px-[18px] py-4">
          <span className="section-label">{t("defaultBudget")}</span>
          <div className="flex items-center justify-between">
            <span className="text-sm font-semibold text-ink">
              {t("amount")}
            </span>
            <div className="flex items-center gap-1">
              <EditableAmount
                cents={household.defaultBudget.amountCents}
                currency={household.currency}
                locale={locale}
                onSave={(cents) =>
                  withDb((db) =>
                    updateDefaultBudget(db, household.id, {
                      amountCents: cents,
                    }),
                  )
                }
              />
              <span className="text-sm font-semibold text-ink-2">
                {household.currency}
              </span>
            </div>
          </div>
          <div className="flex items-center gap-3 border-t border-soft pt-2.5">
            <div className="flex flex-1 flex-col gap-0.5">
              <span className="text-sm font-semibold text-ink">
                {t("rollover")}
              </span>
              <span className="text-xs leading-[1.4] text-ink-3">
                {t("rolloverHint")}
              </span>
            </div>
            <Toggle
              checked={household.defaultBudget.rollover === true}
              ariaLabel={t("rollover")}
              onChange={(next) =>
                withDb((db) =>
                  updateDefaultBudget(db, household.id, { rollover: next }),
                )
              }
            />
          </div>
          <div className="flex items-center justify-between">
            <span className="text-sm font-semibold text-ink">
              {t("periodType")}
            </span>
            <Segmented<PeriodType>
              options={[
                { value: "weekly", label: tp("weekly") },
                { value: "fortnightly", label: tp("fortnightly") },
              ]}
              value={household.defaultBudget.period}
              onChange={(period) =>
                withDb((db) =>
                  updateDefaultBudget(db, household.id, { period }),
                )
              }
            />
          </div>
        </div>

        {currentPeriod !== null && (
          <div
            className="flex flex-col gap-2.5 rounded-[18px] bg-surface px-[18px] py-4"
            style={{ border: "1.5px solid rgba(255,92,57,.5)" }}
          >
            <span className="section-label">
              {t("thisPeriod", {
                range: formatPeriodRange(
                  currentPeriod.startDate,
                  currentPeriod.endDate,
                  locale,
                  "short",
                ),
              })}
            </span>
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold text-ink">
                {t("budget")}
              </span>
              <div className="flex items-center gap-2">
                <EditableAmount
                  cents={currentPeriod.amountCents}
                  currency={household.currency}
                  locale={locale}
                  bold
                  onSave={(cents) =>
                    withDb((db) =>
                      updatePeriodAmount(
                        db,
                        household.id,
                        currentPeriod.startDate,
                        cents,
                      ),
                    )
                  }
                />
                {currentPeriod.source === "custom" && (
                  <span className="rounded-full bg-accent-soft px-2 py-0.5 text-[10.5px] font-bold text-accent-strong">
                    {tp("adjusted")}
                  </span>
                )}
              </div>
            </div>
            <span className="text-xs leading-[1.4] text-ink-3">
              {t("thisPeriodNote")}
            </span>
            <div className="flex flex-wrap items-center gap-2">
              {/* Only while the period under way has not been started — put
                  off with "Después" — which is the one time "Iniciar la
                  semana" does what it says. It used to be offered always and
                  re-open the question for a week ALREADY started: on its last
                  day Cristian pressed it to close the week and got that
                  week's dates with the previous week's leftover ($13.69 for
                  the $90.55 he had). Closing the week is "Empezar la próxima
                  semana hoy" below; changing this week's amount is the row
                  above. */}
              {!currentPeriod.confirmed && (
                <button
                  type="button"
                  onClick={openStartPeriod}
                  className="flex items-center gap-2 rounded-full bg-accent-soft px-3.5 py-2 text-[13px] font-bold text-accent-strong"
                >
                  <Icon name="flag" size={15} style={{ color: "var(--accent-strong)" }} />
                  {t(
                    currentPeriod.period === "weekly"
                      ? "startPeriodWeekly"
                      : "startPeriodFortnightly",
                  )}
                </button>
              )}

              {/* Only a week can be stretched, and only into a fortnight, so
                  the button simply is not there once it has been. */}
              {currentPeriod.period === "weekly" && (
                <button
                  type="button"
                  onClick={() => setExtending(true)}
                  className="flex items-center gap-2 rounded-full border border-pill px-3.5 py-2 text-[13px] font-bold text-ink"
                >
                  <Icon name="calendar_today" size={15} className="text-ink-2" />
                  {tExtend("extend")}
                </button>
              )}

              {canStartEarly && (
                <button
                  type="button"
                  onClick={() => setStartingEarly(true)}
                  className="flex items-center gap-2 rounded-full border border-pill px-3.5 py-2 text-[13px] font-bold text-ink"
                >
                  <Icon name="arrow_forward" size={15} className="text-ink-2" />
                  {tEarly(
                    household.defaultBudget.period === "weekly"
                      ? "actionWeekly"
                      : "actionFortnightly",
                  )}
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Preferences */}
      <div className="rounded-[18px] border border-line bg-surface px-[18px] py-1.5">
        <div className="flex items-center gap-[11px] border-b border-soft py-3">
          <span className="flex-1 text-sm font-semibold text-ink">
            {t("language")}
          </span>
          <Segmented<Locale>
            options={[
              { value: "es", label: t("spanish") },
              { value: "en", label: t("english") },
            ]}
            value={locale}
            onChange={(next) => {
              setLocale(next);
              withDb((db) => updateUserLanguage(db, user.uid, next));
            }}
          />
        </div>
        <div className="flex items-center gap-[11px] py-3">
          <span className="flex-1 text-sm font-semibold text-ink">
            {t("theme")}
          </span>
          <Segmented<ThemePref>
            ariaLabel={t("theme")}
            options={[
              { value: "system", label: t("themeSystem") },
              { value: "light", label: t("themeLight") },
              { value: "dark", label: t("themeDark") },
            ]}
            value={theme}
            onChange={changeTheme}
          />
        </div>
      </div>

      </div>

      <div className="flex flex-col gap-3.5 xl:col-start-2 xl:row-span-2 xl:row-start-2">
      {/* Categories */}
      <CategoriesCard household={household} />

      {/* Which four digits are which card — routes the bank's charges */}
      <CardsCard household={household} />

      <RecurringRulesCard household={household} locale={locale} />

      {/* Importing a CSV. Here rather than on Datos, which is now for reading
          what is already there: this is the one control on either screen that
          writes rows, and nothing undoes it in bulk. */}
      <ImportExpenses />
      </div>

      <div className="flex flex-col gap-3.5 xl:col-start-1 xl:row-start-3">
      {/* Household + invite */}
      <div className="flex items-center gap-3.5 rounded-[18px] border border-line bg-surface px-[18px] py-4">
        <AvatarPair members={members} size={30} />
        <EditableHouseholdName
          name={household.name}
          onSave={(name) =>
            withDb((db) => updateHouseholdName(db, household.id, name))
          }
        />
        {!householdFull && inviteCode !== null && (
          <div
            className="flex items-center gap-2.5 rounded-xl px-3 py-2"
            style={{ border: "1.5px dashed color-mix(in srgb, var(--ink) 20%, transparent)" }}
          >
            <div className="flex flex-col">
              <span className="text-[10px] font-semibold uppercase tracking-[.05em] text-ink-3">
                {t("inviteCode")}
              </span>
              <span className="text-[13.5px] font-bold tracking-[.1em] text-ink">
                {inviteCode}
              </span>
            </div>
            <button
              type="button"
              onClick={() => void copyCode()}
              className="flex items-center gap-[5px] rounded-full bg-ink px-3 py-1.5"
            >
              <Icon name="content_copy" size={14} className="text-bg" />
              <span className="text-xs font-bold text-bg">
                {copied ? t("copied") : t("copy")}
              </span>
            </button>
          </div>
        )}
      </div>

      {/* One-way: a week becomes a fortnight, never the other way round. */}
      {extending && currentPeriod !== null && (
        <ExtendPeriodDialog
          period={currentPeriod}
          currency={household.currency}
          locale={locale}
          defaultAmountCents={household.defaultBudget.amountCents}
          onConfirm={(endDate, newTotalCents) => {
            // Whatever the longer week now runs over. Usually nothing — the
            // next period is materialized lazily and normally does not exist
            // yet — but if the extension happens after it appeared, leaving it
            // there gives those days two budgets at once.
            const swallowed = periods.find(
              (p) =>
                p.startDate > currentPeriod.startDate && p.startDate <= endDate,
            );
            withDb((db) =>
              extendPeriodToFortnight(
                db,
                household.id,
                currentPeriod.startDate,
                endDate,
                newTotalCents,
                swallowed?.startDate ?? null,
              ),
            );
            setExtending(false);
          }}
          onClose={() => setExtending(false)}
        />
      )}

      {startingEarly && early !== null && currentPeriod !== null && (
        <StartEarlyDialog
          currentEndDate={currentPeriod.endDate}
          early={early}
          locale={locale}
          onConfirm={confirmStartEarly}
          onClose={() => setStartingEarly(false)}
        />
      )}

      {/* Which build is actually running */}
      <VersionCard locale={locale} />

      {/* Sign out */}
      <button
        type="button"
        onClick={() => {
          const fb = getFirebaseClient();
          if (fb !== null) void signOut(fb.auth);
        }}
        className="flex items-center gap-2.5 rounded-[18px] border border-line bg-surface px-[18px] py-3.5 text-left"
      >
        <Icon name="logout" size={18} style={{ color: "var(--over-text)" }} />
        <span className="text-sm font-semibold" style={{ color: "var(--over-text)" }}>
          {tAuth("signOut")}
        </span>
      </button>
      </div>
    </div>
  );
}
