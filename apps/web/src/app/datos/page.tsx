"use client";

// Datos (Data): the household's expenses for a range, on screen, exactly as an
// export would render them — same columns, same order, same totals.
//
// The grid IS the page. Exporting used to be the page, which meant the only way
// to find out what a file would contain was to open it; now the file is
// whatever is on screen, filtered and sorted, and the buttons are a footnote.
// Importing moved to Ajustes: it is a rare, one-way write that had no business
// sitting next to four read-only buttons.
//
// Reads are one-shot and date-bounded (getDocs, not a live listener — this is a
// page you visit, not one you live in).

import { DateInput } from "@/components/ui/date-input";
import { useMemo, useState } from "react";
import { Reckonings, useReckonings } from "@/components/reckonings";
import { useTranslations } from "next-intl";

import { useAuth, useHousehold, useLocale } from "@/components/providers";
import {
  CategoryFilter,
  ExportMenu,
  SortHeader,
  type SortKey,
} from "./pieces";
import { Segmented } from "@/components/ui/segmented";
import { getFirebaseClient } from "@/lib/firebase/client";
import { useExpensesOnce } from "@/lib/firebase/hooks";
import type { Expense } from "@/lib/firebase/converters";
import { formatCents, formatUsd } from "@/lib/money";
import { formatShortDate } from "@/lib/dates";
import { addDays, monthRange, type PeriodRange } from "@/lib/periods";
import {
  currentCycle,
  previousCycle,
  type CycleResult,
} from "@/lib/reckoning-cycle";
import { buildExpensesCsv, downloadCsv } from "@/lib/export/csv";
import { exportExpensesPdf, type PdfExportOptions } from "@/lib/export/pdf";
import { buildExportPayload } from "@/lib/export/payload";
import {
  buildExpensesWorkbook,
  downloadWorkbook,
} from "@/lib/export/spreadsheet";
import { DriveExportError, exportToGoogleDrive } from "@/lib/export/drive";

/* ── Pure helpers ──────────────────────────────────────────────────────── */

type RangePreset = "week" | "cycle" | "lastCycle" | "custom";

/** Monday–Sunday week containing `today` (already a household-tz date). */
function weekRange(today: string): PeriodRange {
  const [y, m, d] = today.split("-").map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0=Sun..6=Sat
  const backToMonday = (dow + 6) % 7;
  const start = addDays(today, -backToMonday);
  return { startDate: start, endDate: addDays(start, 6) };
}

/** Which column the grid is ordered by. */

/* ── Page ──────────────────────────────────────────────────────────────── */

export default function DataPage() {
  const t = useTranslations("data");
  const tCat = useTranslations("categories");
  const { locale } = useLocale();
  const { user } = useAuth();
  const { household, today } = useHousehold();

  // The cycle by default: Datos is where the household looks at what the next
  // "Hacemos las cuentas" will cover (Cristian, 28/10/2026) — not the calendar
  // month it opened on for a day, nor the budget period, which Gastos shows.
  const [preset, setPreset] = useState<RangePreset>("cycle");
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");
  /**
   * Which categories the grid is showing; null = all of them.
   *
   * Null rather than "every id": a fresh range brings different categories with
   * it, and a list captured from the previous one would silently hide the new
   * ones. Null means "whatever is here", which stays true as the range moves.
   */
  const [categoryFilter, setCategoryFilter] = useState<string[] | null>(null);
  const [exportPhase, setExportPhase] = useState<
    | "idle"
    | "excel"
    | "drive"
    | "error"
    | "driveStandalone"
    | "driveBlocked"
    | "driveWrongAccount"
  >("idle");
  /** The sheet the last Drive export made, shown as a link (see exportDrive). */
  const [driveUrl, setDriveUrl] = useState<string | null>(null);
  /** Ticked consent to export a range that still has unverified expenses. */
  const [acceptUnverified, setAcceptUnverified] = useState(false);
  /** How the grid is ordered — and therefore how the export is ordered too. */
  const [sortKey, setSortKey] = useState<SortKey>("date");
  const [sortAsc, setSortAsc] = useState(true);

  /* Localized category list + lookup maps (must be before any early return
     since hooks can't be conditional). */
  const categories = useMemo(() => {
    if (household === null) return [] as { id: string; label: string }[];
    return Object.entries(household.categories)
      .map(([id, def]) => ({
        id,
        label: def.key !== undefined ? tCat(def.key) : (def.name ?? id),
        sortOrder: def.sortOrder,
      }))
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map(({ id, label }) => ({ id, label }));
  }, [household, tCat]);

  const catLabelOf = useMemo(() => {
    const map = new Map(categories.map((c) => [c.id, c.label]));
    return (id: string): string => map.get(id) ?? tCat("deleted");
  }, [categories, tCat]);

  const memberNames = useMemo(() => {
    if (household === null) return {} as Record<string, string>;
    return Object.fromEntries(
      Object.entries(household.memberProfiles).map(([uid, p]) => [
        uid,
        p.displayName,
      ]),
    );
  }, [household]);

  const householdId = household?.id ?? null;
  // Shared with the "Hacemos las cuentas" card: a press there closes the cycle
  // the grid is showing, and the grid follows.
  const reckonings = useReckonings(householdId);

  /* The cycle presets, resolved; null for the others, or while the
     reckonings are still loading. */
  const cycle = useMemo<CycleResult | null>(() => {
    if (today === null || reckonings.entries === null) return null;
    if (preset === "cycle") return currentCycle(reckonings.entries, today);
    if (preset === "lastCycle") return previousCycle(reckonings.entries);
    return null;
  }, [preset, today, reckonings.entries]);
  const isCycle = preset === "cycle" || preset === "lastCycle";

  /* Resolve the [from, to] range for the current preset. */
  const range = useMemo<PeriodRange | null>(() => {
    if (preset === "week") return today !== null ? weekRange(today) : null;
    if (preset === "custom") {
      if (customFrom === "" || customTo === "" || customFrom > customTo) {
        return null;
      }
      return { startDate: customFrom, endDate: customTo };
    }
    return cycle?.kind === "range" ? cycle.range : null;
  }, [preset, today, customFrom, customTo, cycle]);

  /* One-shot bounded read for the resolved range. */
  const rangeFrom = range?.startDate ?? null;
  const rangeTo = range?.endDate ?? null;
  const loadState = useExpensesOnce(householdId, rangeFrom, rangeTo, "datos");

  // A new range is a new decision: the category filter and the consent to
  // export unverified rows never carry across. Adjusted during render, which
  // is how React says to reset state on a prop change, rather than inside the
  // read's effect where it used to sit.
  const rangeKey = `${householdId}/${rangeFrom}/${rangeTo}`;
  const [seenRange, setSeenRange] = useState(rangeKey);
  if (seenRange !== rangeKey) {
    setSeenRange(rangeKey);
    setCategoryFilter(null);
    setAcceptUnverified(false);
  }
  // The consent was to the unverified rows on screen, so it also goes when
  // the category filter changes: ticked with one category shown, then
  // widened to all, it exported rows nobody had agreed to (2026-12-10
  // review, WEB-33).
  const consentKey = `${rangeKey}|${categoryFilter?.join(",") ?? "*"}`;
  const [seenConsent, setSeenConsent] = useState(consentKey);
  if (seenConsent !== consentKey) {
    setSeenConsent(consentKey);
    setAcceptUnverified(false);
  }

  if (household === null || user === null) return null;

  // Everything the range returned, before the category picker narrows it.
  const rangeRows = loadState.rows;
  // ONE list: what the grid draws is what every export writes, in the same
  // order. The old page filtered for the file and showed nothing, so the only
  // way to check an export was to open it.
  // `null` = every category (the default, and what a fresh range resets to).
  const filtered = rangeRows.filter(
    (e) => categoryFilter === null || categoryFilter.includes(e.categoryId),
  );

  const compare = (a: Expense, b: Expense): number => {
    switch (sortKey) {
      case "amount":
        return a.amountCents - b.amountCents;
      case "amountUsd":
        // Unverified rows have no USD at all. They sort as zero rather than
        // being dropped: the column is blank in the file too, and a row that
        // vanished from the grid when you sorted by it would look like a bug.
        return (a.usdCents ?? 0) - (b.usdCents ?? 0);
      case "category":
        return catLabelOf(a.categoryId).localeCompare(catLabelOf(b.categoryId));
      case "note":
        return a.note.localeCompare(b.note);
      default:
        return a.date.localeCompare(b.date);
    }
  };
  const rows = [...filtered].sort((a, b) => {
    const primary = compare(a, b);
    // Date breaks every tie, so equal amounts stay in a sensible order instead
    // of whatever the previous sort happened to leave behind.
    const resolved = primary !== 0 ? primary : a.date.localeCompare(b.date);
    return sortAsc ? resolved : -resolved;
  });
  const total = rows.reduce((sum, e) => sum + e.amountCents, 0);
  // USD only ever sums what the bank has actually reported.
  const totalUsd = rows.reduce((sum, e) => sum + (e.usdCents ?? 0), 0);
  const unverifiedCount = rows.filter((e) => !e.verified).length;
  // Exporting a range with expenses the bank has not confirmed yet is allowed,
  // but only deliberately: the checkbox has to be ticked first.
  const exportBlocked = unverifiedCount > 0 && !acceptUnverified;
  const canExport =
    !loadState.loading && rows.length > 0 && range !== null && !exportBlocked;

  /** Categories actually present in the loaded range — no point offering to
   * filter by one with nothing in it. */
  const rangeCategoryIds = [...new Set(rangeRows.map((e) => e.categoryId))];
  const fileBase =
    range !== null ? `gastos-${range.startDate}_${range.endDate}` : "gastos";

  /** Same column twice flips the direction; a new one starts ascending. */
  const onSort = (key: SortKey) => {
    if (key === sortKey) {
      setSortAsc((asc) => !asc);
    } else {
      setSortKey(key);
      setSortAsc(true);
    }
  };

  const changePreset = (next: RangePreset) => {
    if (next === "custom" && customFrom === "") {
      // Start from what is on screen, so "Personalizado" is a nudge to it.
      const seed = range ?? (today !== null ? monthRange(today) : null);
      if (seed !== null) {
        setCustomFrom(seed.startDate);
        setCustomTo(seed.endDate);
      }
    }
    setPreset(next);
  };

  /* ── Export ──────────────────────────────────────────────────────────── */

  const exportCsv = () => {
    const csv = buildExpensesCsv(rows, {
      categories,
      members: memberNames,
      deletedLabel: tCat("deleted"),
    });
    downloadCsv(`${fileBase}.csv`, csv);
  };

  /**
   * `null` when there is no range yet: the three branded exports need one and
   * the CSV does not, which is why this is the only one that can refuse.
   */
  const payloadFor = (extension: string): PdfExportOptions | null =>
    range === null
      ? null
      : buildExportPayload({
          rows,
          range,
          fileBase,
          extension,
          household,
          memberNames,
          catLabelOf,
          locale,
          totalCents: total,
          totalUsdCents: totalUsd,
          unverifiedCount,
          t,
        });

  // Same error state as the workbook: a PDF that failed (the jsPDF chunk not
  // loading, say) used to end in nothing at all — no file, no message, and
  // an unhandled rejection in the console (2026-12-01 review, WEB-7).
  const exportPdf = async () => {
    const payload = payloadFor("pdf");
    if (payload === null) return;
    try {
      await exportExpensesPdf(payload);
    } catch (error) {
      console.error("[gastos] pdf export", error);
      setExportPhase("error");
    }
  };

  const exportExcel = async () => {
    const payload = payloadFor("xlsx");
    if (payload === null) return;
    setExportPhase("excel");
    try {
      downloadWorkbook(payload.filename, await buildExpensesWorkbook(payload));
      setExportPhase("idle");
    } catch {
      setExportPhase("error");
    }
  };

  const exportDrive = async () => {
    const payload = payloadFor("xlsx");
    const fb = getFirebaseClient();
    if (payload === null || fb === null) return;
    setExportPhase("drive");
    setDriveUrl(null);
    try {
      // The workbook is built inside, after Google's popup: awaiting it here
      // first is what got the popup blocked.
      const url = await exportToGoogleDrive(fb.auth, payload.filename, () =>
        buildExpensesWorkbook(payload),
      );
      setExportPhase("idle");
      // A link, not window.open: by now the click is long gone — an upload
      // later — so a new tab would be blocked like the popup was.
      setDriveUrl(url);
    } catch (error) {
      // Closing Google's dialog is a choice, not a failure worth shouting
      // about; the installed app hitting Google's popup limit is neither, and
      // deserves the one instruction that actually helps.
      const kind =
        error instanceof DriveExportError ? error.kind : "upload";
      setExportPhase(
        kind === "cancelled"
          ? "idle"
          : kind === "standalone"
            ? "driveStandalone"
            : kind === "blocked"
              ? "driveBlocked"
              : kind === "wrongAccount"
                ? "driveWrongAccount"
                : "error",
      );
    }
  };

  return (
    <div className="flex w-full flex-col gap-3.5">
      <div className="mb-1 flex flex-col gap-0.5">
        <h1 className="text-[22px] font-bold text-ink">{t("title")}</h1>
        <p className="text-[13px] text-ink-3">{t("subtitle")}</p>
      </div>

      {today !== null && (
        <Reckonings
          householdId={household.id}
          today={today}
          locale={locale}
          {...reckonings}
        />
      )}

      {/* Range on the left, everything you can do with it on the right.
          The card that used to be here held four export buttons, category
          chips, a person select and a note search — all of them ways to
          describe a file nobody could see. The table below is the file. */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <Segmented<RangePreset>
            ariaLabel={t("rangeLabel")}
            options={[
              { value: "week", label: t("rangeWeek") },
              { value: "cycle", label: t("rangeCycle") },
              { value: "lastCycle", label: t("rangeLastCycle") },
              { value: "custom", label: t("rangeCustom") },
            ]}
            value={preset}
            onChange={changePreset}
          />
          {rangeRows.length > 0 && (
            <CategoryFilter
              available={rangeCategoryIds}
              selected={categoryFilter}
              labelOf={catLabelOf}
              onChange={setCategoryFilter}
            />
          )}
        </div>
        <ExportMenu
          disabled={!canExport}
          busy={exportPhase}
          blocked={exportBlocked}
          unverifiedCount={unverifiedCount}
          acceptUnverified={acceptUnverified}
          onAcceptUnverified={setAcceptUnverified}
          onCsv={exportCsv}
          onPdf={() => void exportPdf()}
          onExcel={() => void exportExcel()}
          onDrive={() => void exportDrive()}
        />
      </div>

      {preset === "custom" && (
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-[13px] font-semibold text-ink-2">
            {t("from")}
            <DateInput
              value={customFrom}
              onChange={(value) => setCustomFrom(value)}
              aria-label={t("from")}
              className="rounded-[10px] border border-pill bg-bg px-2.5 py-2 text-[13.5px] font-semibold text-ink"
            />
          </label>
          <label className="flex items-center gap-2 text-[13px] font-semibold text-ink-2">
            {t("to")}
            <DateInput
              value={customTo}
              onChange={(value) => setCustomTo(value)}
              aria-label={t("to")}
              className="rounded-[10px] border border-pill bg-bg px-2.5 py-2 text-[13.5px] font-semibold text-ink"
            />
          </label>
        </div>
      )}

      {exportPhase === "error" && (
        <span className="text-[12.5px] font-semibold text-over-text">
          {t("exportError")}
        </span>
      )}
      {exportPhase === "driveStandalone" && (
        <span className="text-[12.5px] font-semibold text-warn-text">
          {t("exportDriveStandalone")}
        </span>
      )}
      {exportPhase === "driveBlocked" && (
        <span className="text-[12.5px] font-semibold text-warn-text">
          {t("exportDriveBlocked")}
        </span>
      )}
      {exportPhase === "driveWrongAccount" && (
        <span className="text-[12.5px] font-semibold text-warn-text">
          {t("exportDriveWrongAccount")}
        </span>
      )}
      {driveUrl !== null && exportPhase === "idle" && (
        <span className="text-[12.5px] font-semibold text-ink-2">
          {t("exportDriveDone")}{" "}
          <a
            href={driveUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="text-accent underline underline-offset-2"
          >
            {t("exportDriveOpen")}
          </a>
        </span>
      )}

      {/* ── The grid ─────────────────────────────────────────────────── */}
      <div className="flex flex-col gap-3 rounded-[18px] border border-line bg-surface px-[18px] py-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <span className="section-label">
            {t("gridTitle")}
            {/* The cycle presets have no date inputs, so the dates they
                resolved to are said here. */}
            {range !== null &&
              ` · ${formatShortDate(range.startDate, locale)} – ${formatShortDate(range.endDate, locale)}`}
          </span>
          <span className="text-[11.5px] text-ink-3">{t("gridHint")}</span>
        </div>

        {preset === "custom" && customFrom !== "" && customTo !== "" && customFrom > customTo ? (
          // Its own message: it read "no expenses in this range", which is
          // true of a range that does not exist and says nothing about why
          // (2026-12-01 review, WEB-8).
          <p className="py-6 text-center text-[13px] font-semibold text-over-text">
            {t("rangeBackwards")}
          </p>
        ) : isCycle && reckonings.failed ? (
          <p className="py-6 text-center text-[13px] font-semibold text-over-text">
            {t("cycleUnknown")}
          </p>
        ) : cycle?.kind === "startsTomorrow" ? (
          <p className="py-6 text-center text-[13px] text-ink-3">
            {t("cycleStartsTomorrow")}
          </p>
        ) : cycle?.kind === "noPrevious" ? (
          <p className="py-6 text-center text-[13px] text-ink-3">
            {t("cycleNoPrevious")}
          </p>
        ) : loadState.loading || (isCycle && reckonings.entries === null) ? (
          <p className="py-6 text-center text-[13px] text-ink-3">
            {t("loading")}
          </p>
        ) : loadState.failed === true ? (
          <p className="py-6 text-center text-[13px] font-semibold text-over-text">
            {t("loadFailed")}
          </p>
        ) : rangeRows.length === 0 ? (
          // Only when the RANGE is empty. When it is the category filter that
          // left nothing, the grid stays and says so, rather than reading as
          // a range with no expenses.
          <p className="py-6 text-center text-[13px] text-ink-3">
            {t("exportEmpty")}
          </p>
        ) : (
          <div className="overflow-x-auto rounded-2xl border border-line">
            <table className="w-full min-w-[620px] text-left text-[13px]">
              <thead>
                <tr className="border-b border-soft text-ink-3">
                  <SortHeader
                    label={t("colDate")}
                    columnKey="date"
                    sortKey={sortKey}
                    sortAsc={sortAsc}
                    onSort={onSort}
                  />
                  <SortHeader
                    label={t("colCategory")}
                    columnKey="category"
                    sortKey={sortKey}
                    sortAsc={sortAsc}
                    onSort={onSort}
                  />
                  <SortHeader
                    label={t("colNote")}
                    columnKey="note"
                    sortKey={sortKey}
                    sortAsc={sortAsc}
                    onSort={onSort}
                  />
                  <SortHeader
                    label={t("colAmount")}
                    columnKey="amount"
                    sortKey={sortKey}
                    sortAsc={sortAsc}
                    onSort={onSort}
                    align="right"
                  />
                  <SortHeader
                    label={t("colAmountUsd")}
                    columnKey="amountUsd"
                    sortKey={sortKey}
                    sortAsc={sortAsc}
                    onSort={onSort}
                    align="right"
                  />
                </tr>
              </thead>
              <tbody className="divide-y divide-soft">
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={5} className="px-3 py-6 text-center text-[13px] text-ink-3">
                      {t("filterLeftNothing")}
                    </td>
                  </tr>
                )}
                {rows.map((e) => (
                  <tr key={e.id}>
                    <td className="tnum whitespace-nowrap px-3 py-2 text-ink">
                      {formatShortDate(e.date, locale)}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2 text-ink">
                      {catLabelOf(e.categoryId)}
                    </td>
                    <td className="max-w-[220px] truncate px-3 py-2 text-ink-2">
                      {e.note !== "" ? e.note : "—"}
                    </td>
                    <td className="tnum whitespace-nowrap px-3 py-2 text-right text-ink-2">
                      {formatCents(e.amountCents, household.currency, locale)}
                    </td>
                    {/* Bold, and blank rather than zero when the bank has not
                        reported it — exactly what the spreadsheet writes into
                        that cell. */}
                    <td className="tnum whitespace-nowrap px-3 py-2 text-right font-bold text-ink">
                      {e.usdCents !== null ? formatUsd(e.usdCents, locale) : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t border-line font-bold text-ink">
                  <td className="px-3 py-2.5" colSpan={3}>
                    {t("expensesCount", { count: rows.length })}
                  </td>
                  <td className="tnum px-3 py-2.5 text-right font-semibold text-ink-2">
                    {formatCents(total, household.currency, locale)}
                  </td>
                  <td className="tnum px-3 py-2.5 text-right">
                    {totalUsd > 0 ? formatUsd(totalUsd, locale) : "—"}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * Everything you can do with the rows on screen, behind one button.
 *
 * Four formats that all write the SAME payload deserve one control, not four
 * competing for the top of the page — the choice between them is a detail of
 * where the file lands, and the interesting decision (the range, the filters)
 * is made on the table itself.
 *
 * The unverified consent lives in here too, with the action it gates: exporting
 * a range whose USD column is partly blank stays a deliberate act.
 */
