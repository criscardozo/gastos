# Web review — 2026-12-01

Status: complete

Scope: `apps/web` (desktop layout; the deprecated mobile-web/PWA is skipped). Read-only review; nothing fixed.

## Findings (most severe first)

### 1. — medium — Saving a recurring rule files matching CREDIT-card charges as expenses (the 2026-10-24 A1 fix covers only the run)
`apps/web/src/app/gastos/page.tsx:185,868-871` (`pendingCharges = charges.filter(isPending)`) and `apps/web/src/components/recurring-rules-card.tsx:88-92` (`charges.filter(isPending)`)

A1 of the previous review made the automatic run filter `belongsToExpenses(c.cardLast4, household.cards)` (gastos/page.tsx:220). The OTHER way rules file charges — "save the rule and immediately file what it already recognises" (`claimsOfOneRule`) — still passes every pending charge, credit card included, both from the Gastos rule dialog and from Ajustes' rules card. Scenario: a credit-card charge "NETFLIX.COM" is waiting in the Tarjetas inbox; somebody creates (or edits) a rule with pattern "netflix" from a debit charge or from Ajustes → `fileRecurringExpense` books it as an AUD expense against the weekly budget and stamps `dismissedAt`, so it also vanishes from the Tarjetas inbox. iOS does not have this: `claims(of:)` iterates `expenseBankCharges` (AppModel+Recurring.swift:62-63).
Fix: filter with `belongsToExpenses(c.cardLast4, household.cards)` in both places (ideally compute one `expensePendingCharges` list in the page and reuse it for the run, the prompt and the dialog, so the next caller cannot pick the unfiltered one).

### 2. — medium — Gastos add row pins "today" on the first keystroke, so a tab left open files expenses on a past day
`apps/web/src/app/gastos/page.tsx:265-281, 387, 954-955` + `apps/web/src/app/gastos/pieces.tsx:124,131,148`

`addForm.date === ""` is meant to mean "today" (`effectiveAddForm.date = addForm.date || todayDate`). But the add row is rendered with `form={effectiveAddForm}` and `setForm={setAddForm}`, and every field writes back `setForm({ ...form, amount })` — so the first character typed in the amount (or note, or category) stores the resolved date string into `addForm.date`. From then on the field no longer follows `today`, and `submitAdd` keeps it on purpose (`date: addForm.date`). Scenario: add an expense on Monday, leave the tab open (Gastos is the screen the household lives on, and `today` is refreshed every minute by providers.tsx precisely for this), add another on Tuesday evening → it is filed on Monday; across a period boundary it lands in the previous period's budget. The field does show the old date, but nothing invites checking it and "Hoy" in the list headings has moved on.
Fix: only write `date` into `addForm` when the person changes the date field; keep it `""` otherwise (e.g. `setForm({ ...addForm, amount })` with the raw state, or strip `date` when it equals `todayDate`). Optionally reset a typed date back to "" after a submit when it equals the day that was today at the time.

### 3. — medium — Listener failures still render as "empty" on Inicio, Tarjetas, Servicios and the rules run
`useLiveList` (`apps/web/src/lib/firebase/hooks.ts:83-145`) carefully returns `failed: true`, but only `/gastos` reads it (`app/gastos/page.tsx:165,1003`). Every other caller destructures `{items, loading}` and drops it:
- **Inicio** `apps/web/src/app/page.tsx:95-107` — the selected/current period's `useExpensesRange` fails (permission-denied, a missing index, or Spark's daily read quota running out → `resource-exhausted`) → `expenses = []`, `loading = false` → the hero shows the WHOLE budget remaining with a "comfortable" pill, the per-day card the full daily allowance, and the trend bar for the current period $0. This is exactly the "error drawn as zero" the 2026-10-24 review fixed for `pastTotals`, still present for the main figure.
- **Tarjetas** `apps/web/src/app/tarjetas/page.tsx:100,213` — a failed `useCardStatements` gives `statements = []`, which renders the "no statement has ever been opened" empty state with an **"Open first statement"** button that writes a new `cardStatements/{closingDate}` from `firstProposal(today)` — a write offered on the strength of a read that failed. `useCardCharges` failure (line 129) shows US$0 for the statement.
- **Servicios** `apps/web/src/app/servicios/page.tsx:99,113` — failed (or still-loading) month expenses mark every service as not charged yet; failed services list shows the add-first empty state.
- **Gastos recurring run** `apps/web/src/app/gastos/page.tsx:145` — `useRecurringRules` documents (hooks.ts:400-405) that a failed read must not look like "no rules", but the page ignores `failed`, so charges silently stop being filed.
Fix: thread `failed` through on these four screens (a "couldn't read" line like `/gastos` and Datos have; on Tarjetas, never show the open-first-statement CTA when `failed`). Consider making `failed` a required (non-optional) field so a new caller cannot forget it.

### 4. — medium — DateInput: editing anywhere but the end scrambles the whole date
`apps/web/src/components/ui/date-input.tsx:45-56` + `apps/web/src/lib/dates.ts:188-194` (`maskDayMonthYear`)

The mask throws away every non-digit and re-slices the first 8 digits into DD/MM/YYYY. That is fine for typing left-to-right into an empty field, and wrong for every other edit:
- Select the day "12" in "12/03/2026" and type "0" (to make "05"): DOM text "0/03/2026" → digits "0032026" → shows "00/32/026". Every later part has shifted one slot left.
- Caret after the "1" of "12/03/2026", type "5": digits "152032026" → sliced to 8 → "15/20/3202" (the year lost its last digit).
- Typing a one-digit day the way people do, "3/1/2027": the "/" is discarded, so it becomes "31/20/27" (invalid). `parseDayMonthYear` explicitly accepts one-digit day/month, but the mask makes that input unreachable by typing.
- Backspace with the caret just after a "/" re-inserts the same slash: the value does not change, nothing is deleted.
Also, whenever the masked string differs from the DOM text React rewrites `value`, so the caret jumps to the end after each such keystroke.
None of these commit a wrong date (only a complete, valid, in-range date reaches `onChange`, and blur reverts), so the damage is "the field fights you", not data loss — but this field replaced the native date input in 10 places in the last release.
Fix: keep the typed slashes as separators (split on "/" and pad/clamp each part, so "3/1/2027" works and a mid-field edit only changes its own segment), and restore the caret position after re-masking (compute it from the digit count before the caret). Add `dates.test.ts` cases for the mid-edit and one-digit inputs.

### 5. — medium — Recurring run can plan before the learned rate has loaded, and then asks for amounts it could have estimated
`apps/web/src/app/gastos/page.tsx:196-262`, `apps/web/src/lib/firebase/hooks.ts:263-275` (`useLearnedRate`)

The run effect waits for `chargesLoading` and `rulesLoading`, but not for the rate. `useLearnedRate` is its own 46-day `useExpensesRange` listener and exposes no loading flag: until its first snapshot it returns `learnRate([]) = null`. If the charges and rules snapshots land first (separate listeners, separate renders — order not guaranteed, more likely on a cold cache), `planRecurringRun` runs with `learnedRate = null`: every rule with no fixed amount goes to `ask`, the charges are added to `seenChargeIds`, and the prompt opens asking for AUD figures. When the rate arrives a render later the effect re-runs but `fresh` is now empty, so nothing is re-planned — the household types amounts by hand that the rate would have priced (`estimateAudCents`). Same shape if the rate listener fails (permanently null, no signal).
Not reproduced in a browser — derived from the code; how often the ordering occurs in practice is uncertain.
Fix: have `useLearnedRate` return `{rate, loading}` (it already has `loading` from `useExpensesRange`) and add `rateLoading` to the run's gate, as was done for charges and rules. `recurring-rules-card.tsx:51` uses the same hook to preview prices and would benefit too.

### 6. — low/medium — Bank charges for the last days of a period cannot be matched once the next period starts
`apps/web/src/app/gastos/page.tsx:829-842` → `apps/web/src/components/bank-charges-panel.tsx:63-64,142-145`

`suggestMatches` only sees `expenses` of the range on screen (the current period by default). Charges arrive 0–3 days after the purchase (`MAX_DAY_GAP = 3`), so for a weekly household every Monday/Tuesday the charges for Saturday/Sunday's expenses get no suggestion (and the manual picker lists only this period's unverified expenses) unless somebody walks the selector back one period. iOS has the same limitation (`suggestionExpenses = currentExpenses + viewedExpenses`), so this is a shared design gap rather than a web regression.
The web already pays for the fix: `useLearnedRate` keeps a live listener on the last 45 days of expenses (hooks.ts:263-275), which contains every candidate a charge can match. Fix: have `useLearnedRate` also return its `expenses` and pass the union (rate-window ∪ range on screen, de-duplicated by id) as the panel's pool — no extra reads. Same for `filedChargeIds`, which would then also cover charges filed into the previous period.

### 7. — low — PDF export failures are silent (and unhandled)
`apps/web/src/app/datos/page.tsx:285-288`
`exportPdf` has no try/catch and sets no phase, unlike Excel/Drive. If `import("jspdf")` fails — the classic case is a tab left open across a Vercel deploy, so the old chunk hash 404s — the menu closes, nothing downloads, nothing is said, and the promise rejection is unhandled (`void exportPdf()`). Fix: wrap like `exportExcel` (`setExportPhase("error")` in the catch; optionally a "pdf" busy label).

### 8. — low — An inverted custom range reads as "no expenses in this range"
`apps/web/src/app/datos/page.tsx:144-149, 482-488`; `apps/web/src/app/estadisticas/page.tsx:93-98`
With From after To, `range` becomes null, `useExpensesOnce` returns `{rows: [], loading: false}`, and Datos shows `exportEmpty` (the "nothing in this range" message) — a claim about the ledger that is not true. Estadísticas shows nothing at all. Now that dates are typed (DateInput) rather than picked, an inverted range is easier to produce. Fix: when `preset === "custom"` and both dates are set but `from > to`, render a "From is after To" line instead of the empty state (or pass `min`/`max` between the two DateInputs, which the component already supports).

### 9. — low — DateInput placeholder is Spanish in English
`apps/web/src/components/ui/date-input.tsx:78` — `placeholder="DD/MM/AAAA"` is hard-coded; with the app in English an empty field (Datos/Estadísticas custom range, `start-period-screen` stretch field, card dialogs) reads "AAAA" (año). Not caught by `messages.test.ts` because it is a literal, not a `t()` key. Fix: take the placeholder from next-intl (`DD/MM/YYYY` in en).

## Improvements (not bugs)

1. **`useLearnedRate` should return `{ rate, loading, expenses }`** (`apps/web/src/lib/firebase/hooks.ts:263-275`). One change unlocks findings 5 and 6: gate the rules run on the rate having loaded, and give the bank panel the 45-day pool it already pays for.
2. **Make `failed` required** on `ExpensesState`, `BankChargesState`, `ServicesState`, `StatementsState`, `CardChargesState`, `RecurringRulesState` (hooks.ts). Today it is `failed?: boolean`, so a screen that ignores it compiles cleanly (finding 3). Required + `false` by default makes the omission visible in review.
3. **`useModalFocus`'s FOCUSABLE list includes `tabIndex=-1` controls** (`apps/web/src/components/ui/use-modal-focus.ts:24-31`): only the last selector excludes `[tabindex='-1']`, so DateInput's aria-hidden calendar button and its 0×0 native `<input type="date">` count as "first"/"last" for the Tab wrap and as candidates for initial focus (`getClientRects()` returns a rect for a 0×0 box). No dialog has a DateInput at either end today, so it is latent. Add `:not([tabindex='-1']):not([aria-hidden='true'])` to every selector.
4. **Datos' ExportMenu and CategoryFilter use `role="menu"` without menu keyboard behaviour** (`apps/web/src/app/datos/pieces.tsx:87-135` and the filter below it): no Escape to close, no arrow keys, focus not moved into the popup, and a checkbox inside `role="menu"` is not a `menuitemcheckbox`. Simplest correct fix: drop `role="menu"/"menuitem"` (a plain disclosure: button + `aria-expanded` + panel) and add Escape-to-close returning focus to the trigger.
5. **Cap the span of custom ranges** in Datos and Estadísticas (`datos/page.tsx:144-149`, `estadisticas/page.tsx:93-98`). `useExpensesOnce` has no `limit()`, so a mistyped year in the now-typed DateInput ("2016" for "2026") is one `getDocs` over ten years of ledger. Small for two people today, but it is the one read the free-tier rule cannot bound. E.g. refuse ranges over 2 years with a message, or add `limit()` plus a "truncated" notice.
6. **Revoke download object URLs after a tick** (`apps/web/src/lib/export/csv.ts:85-93`, `apps/web/src/lib/export/spreadsheet.ts:215-222`). `URL.revokeObjectURL` right after `a.click()` can cancel the download in some browsers (Firefox has historically done this for larger blobs). `setTimeout(() => URL.revokeObjectURL(url), 0)` or a few seconds costs nothing.
7. **Stale comment that contradicts the code**: `deleteBankCharge`'s doc (`apps/web/src/lib/firebase/mutations.ts:741-746`) still says matching a charge deletes it ("the batch that matches a charge to an expense (there deleting is right)"), while `assignBankCharge` (lines 666-690) now deliberately keeps it with `assignedAt`. The next person to read the delete path will believe the wrong thing about the `bbva-…` id collision that `assignedAt` exists for.
8. **Start-period screen re-reads the leftover on every household snapshot** (`apps/web/src/components/start-period-screen.tsx:82-112`): the effect depends on the whole `household` object, and `fetchPeriodSpent` bypasses the cache, so any household change (a category rename on the other phone, a `memberProfiles` update) while the screen is up costs another aggregation read. Depend on the derived `categoryIds` string instead.

## Checked and found fine (so they are not re-reviewed)

- `bank-match.ts` window (`today-45 … today`, filtered in `learnRateAsOf`), `assignBankCharge` batch + `assigned` decoding with `serverTimestamps: "estimate"`, `partitionCharges` hiding assigned charges, sweep idempotence.
- `reckoning-cycle.ts` and the `useReckonings` sharing between card and grid; Datos' range-change reset of category filter and export consent (done in render, correctly keyed on household+range).
- `useExpensesOnce` / `useLiveList` key-in-render handling (no stale rows from a previous range).
- `pnpm-workspace.yaml` overrides: every pin resolves in the lockfile to a patched version (postcss 8.5.31, dompurify 3.4.17, re2js 2.10.0, `exceljs>uuid` 11.1.1); nothing looked wrong.
- `pnpm exec tsc --noEmit -p .` in `apps/web`: clean.
- Money stays integer cents throughout the paths read (`parseAmountToCents`, exports, stats); no device-timezone `new Date()` was found where the household `today` is required.

## Not reviewed

- The deprecated mobile-web/PWA surface (`components/mobile-nav.tsx`, `app/nuevo`, below-`lg` layouts, `public/sw.js`), by instruction.
- `components/categories-card.tsx`, `components/card-charges-inbox.tsx`, `components/service-dialog.tsx`, `components/recurring-rule-dialog.tsx`, `components/extend-period-dialog.tsx`, `components/start-early-dialog.tsx`, `components/onboarding/*` were only skimmed or not opened; `app/ajustes/page.tsx` only partly (version card, period-amount mutation).
- `lib/services.ts`, `lib/service-payments.ts`, `lib/periods.ts` cascade logic, `lib/statements.ts` beyond the proposal/closing helpers, `lib/export/pdf.ts` and `spreadsheet.ts` rendering, `lib/export/drive.ts` — read only where a finding touched them.
- Firestore rules and the iOS app (out of scope), except for the two parity checks cited in findings 1 and 6.
- Nothing was run in a browser: every finding is from reading the code. Findings 4 and 5 in particular describe behaviour derived from React/DOM semantics and the effect ordering, not observed.
