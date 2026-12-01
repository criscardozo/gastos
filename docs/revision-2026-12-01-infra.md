# Infra review 2026-12-01

Status: complete

Scope: firebase/firestore.rules + indexes + rules tests, shared/ (schema + vectors), tools/gmail-bank-ingest, scripts/, .github/workflows/ci.yml + root package.json/pnpm-workspace.yaml, cross-platform vector coverage. Read-only review; nothing edited, run or deployed except this file and two read-only commands (`xcrun devicectl list devices`, `gh api` for the repo's default workflow permissions).

Items already fixed or dismissed in the 2026-10-24 review (memory note review-2026-10-24) are not repeated. Nothing high-severity found: no path lets a signed-in non-member read or write household data, and every client write I traced (bankCharges stamps, reckonings, rule filing/undo, assign) passes the rules as written.

## Findings (most severe first)

### 1. MEDIUM — The public "traer ahora" endpoint spends a Firestore read and a token exchange on every anonymous hit
- Where: tools/gmail-bank-ingest/Code.gs:242-266 (handlePing), URL committed in apps/ios/project.yml:97 (public repo).
- Scenario: the web-app URL is in the public repo. Anyone can loop GET/POST on it. Each hit runs `getAccessToken` (one UrlFetch to oauth2) and `readIngestRequestedAt` (one UrlFetch + one billed Firestore read) before deciding "ignored". The doc comment says the blast radius is "one Firestore read", but it is one read PER REQUEST, unbounded. Spark gives 50k reads/day for the whole project and Apps Script consumer quota is ~20k UrlFetch/day: a modest loop exhausts the day's Firestore reads (both apps stop loading) and/or the UrlFetch quota (the 15-min trigger then fails too). No money at risk (Spark hard-caps), but a trivial denial of service.
- Fix: put a cheap gate before any network call — e.g. `CacheService.getScriptCache()` remembering "checked, not fresh" for ~30-60 s and the access token for its lifetime, so repeated pokes cost nothing. Optionally move the URL out of the committed project.yml (it still ends up in the bundle, so the cache is the real fix).

### 2. MEDIUM — The 48 h sweep deletes the very documents the ingest relies on for dedupe, while the ingest can still (re)file up to 7 days back
- Where: apps/ios/Gastos/App/AppModel.swift:305-325 and apps/web/src/lib/bank-charges.ts (`partitionCharges` puts assigned AND dismissed charges in `expired` after 48 h; both clients delete them) vs tools/gmail-bank-ingest/Code.gs:102-150 (`newer_than:7d`, 409 = "already filed").
- Scenario: dedupe between the two sources (and against a lost seen-list) is "the document is still there". After 48 h it is not. Any email processed more than 48 h after its purchase is filed again as a NEW pending charge: (a) the parser hits a new wording, the run fails loudly, the fix is pasted in 3 days later, and every purchase of those 3 days that the notification path already matched comes back pending; (b) Script Properties lose `processedMessageIds` (or someone clears it while debugging) and 2-7 days of swept charges return. A resurrected charge is offered for matching again (can verify a second expense of the same USD) and, for a rule merchant, the rule run tries `auto_<chargeId>` again — that id is already an existing expense, so the `set` becomes an update that the rules refuse (createdAt differs), i.e. a refusal loop rather than a double count. The Code.gs header claim "even a lost properties store cannot produce a duplicate charge" only holds within 48 h.
- Fix: keep the UI rule at 48 h but only DELETE dismissed/assigned charges once they are older than the ingest lookback (e.g. `importedAt`/`dismissedAt` > 8 days), or have the ingest skip messages whose parsed date is older than 48 h unless explicitly re-run. One constant shared by both clients and the script.

### 3. MEDIUM — The two charge sources can compute different dates for one purchase, so the shared id does not dedupe it
- Where: apps/ios/Gastos/App/LogBankChargeIntent.swift:86-91 vs tools/gmail-bank-ingest/parse.js:141-152.
- Scenario: the email path dates the charge from the bank's ART timestamp converted to the household zone; the Shortcuts path uses "today in the household zone at the moment the intent runs". A purchase at 23:58 Sydney whose notification automation runs at 00:01 (or later: phone locked/offline, Shortcuts queued, BBVA pushing late) gets `bbva-<next day>-…` from the phone and `bbva-<day>-…` from the email. Two pending charges for one purchase: the second can be auto-matched to a different expense of the same USD, and if a recurring rule covers the merchant it files the expense twice (`auto_<chargeId>` differs). Same thing in reverse if the phone's household timezone and the script's `TIMEZONE` property ever differ (the script's is a Script Property, not read from the household doc).
- Fix: in the app, before creating, also check the neighbouring day's id (`date±1`, same cents/card) and treat an existing doc as "already there"; the ingest can do the same via one extra GET on 409-miss. Cheap, and it keeps the id scheme. Add a vector for the "near midnight" case.

### 4. MEDIUM — install-ios-bg.sh: reachability check matches "unavailable", and a stale lock silently disables every later install
- Where: scripts/install-ios-bg.sh:24 and :30-36.
- Scenario 1: `grep -q "available"` also matches devicectl's `unavailable` state (the phone away from the Mac / off Wi-Fi), so the "skip quietly when not reachable" path does not skip: each `upd` moves the profiles aside, runs a multi-minute build that fails on the destination, restores them and posts "No se pudo instalar". (Uncertain only about the exact state string devicectl prints for an out-of-range paired phone; on this machine the reachable one reads `available (paired)`.)
- Scenario 2: the lock is a directory removed by an EXIT trap in the subshell. If the background job is killed (logout, shutdown, SIGTERM/SIGKILL — zsh does not run the EXIT trap on an untrapped fatal signal) the directory stays, and every later `upd` prints "an install is already running" and exits 0. Nobody re-signs; the app dies after 7 days with the only hint being a one-liner in `upd`'s output. Also install-ios.mjs handles SIGINT only, so a SIGTERM leaves the profiles in the temp stash (harmless for the next run, which reissues, but the stash leaks).
- Fix: match the state column exactly (`grep -E "available \\(paired\\)|connected"`), write the PID into the lock and treat it as stale when that PID is gone (or older than ~30 min); add `SIGTERM` to install-ios.mjs's handler.

### 5. LOW — An "assigned" charge can be reset to pending by clearing both stamps at once
- Where: firebase/firestore.rules:545-556; test firebase/rules-tests/tests/rules.test.ts:1080-1102.
- Scenario: the comment and the test say an assigned charge cannot be restored "as if it had been discarded", and the test only tries removing `dismissedAt` alone. `updateDoc(charge, { assignedAt: deleteField(), dismissedAt: deleteField() })` passes every clause (both absent ⇒ both conditions true), so a client bug (or a stale web/iOS "Restaurar" that clears both) puts a charge that already verified an expense back in the pending list, where it can verify a second expense. Not exploitable by an outsider; a member-level integrity hole.
- Fix: add `!('assignedAt' in resource.data) || 'assignedAt' in request.resource.data` (assignedAt is write-once), plus the matching assertFails in the test.

### 6. LOW — Extend (b) and stretch (d) have no time fence, unlike start-early (e)
- Where: firebase/firestore.rules:636-665 (compare :687).
- Scenario: (e) was fenced to "within three days of the server clock" precisely so a settled week from last month cannot be cut and its expenses re-bucketed. (b) and (d) move `endDate` forward on ANY period, confirmed or not, of any age: a client bug or a stale screen that extends/stretches an old period makes it overlap every later one (two periods claiming the same days, both confirmed, so neither can be deleted by the client). Same re-bucketing of history (e) was written to prevent, from the other side.
- Fix: require `!('confirmedAt' in resource.data)` or the same `calendarDateInstant(resource.data.endDate) >= request.time - duration.value(3,'d')` on (b) and (d) — they are only ever used on the period under way / the last one.

### 7. LOW — Any Google account can create users/households/invites without limit (free-tier exhaustion)
- Where: firebase/firestore.rules:223-227 (users create), :336-342 (households create), :894-897 (invites create, needs only membership of a household the caller just created).
- Scenario: the Firebase web config is public by design and Google sign-in is open to any account. Nothing in the rules ties creation to the two real people, so a stranger can script household creation. Each household may carry a `categories`/`cards` map whose entries are unvalidated (rules:280-283), up to the 1 MiB doc limit. A loop burns the project's 20k writes/day and 1 GiB storage on Spark; once writes are exhausted the household cannot log an expense until the quota resets. No data is exposed and nothing is billed, so it is a denial of service only, and it needs someone who targets this app.
- Fix: the household is two fixed people, so an allowlist of the two UIDs (not emails, the repo is public) on `users`/`households`/`invites` create costs one line; or turn on App Check (free for App Attest / reCAPTCHA v3 at this volume) once both clients support it.

### 8. LOW — `restore --production` does not require a fresh backup, unlike `check-periods --fix`
- Where: scripts/restore.mjs:84-151 vs scripts/check-periods.mjs:62-96.
- Scenario: the restore overwrites every document in the dump, one `set()` at a time and not atomically (restore.mjs:144-151). Interrupted half way (network, Ctrl-C), production is left part-old, part-new, and the only way back to "just before the restore" is a backup nobody was required to take. docs/reglas/publicar.md makes "backup before a restore" the rule; check-periods --fix enforces it, restore does not.
- Fix: reuse check-periods' `recentBackup()` gate (production backup under a day old, or take one automatically before writing), and print how many documents were written before a failure so a partial restore is visible.

### 9. LOW — Several pieces of logic are implemented in both TS and Swift with no shared vector
- Covered properly (both suites load the JSON — verified by grep): period-test, bank-match, bank-charge-id (JS ingest + Swift + one literal in the rules test), ingest health, merchant-name, recurring, service-name, service-payments.
- NOT covered by a shared vector, each tested separately on each side:
  - card statements: `addMonthsKeepingDay` / `nextStatementProposal` / `isPastClosing` — apps/web/src/lib/statements.ts:54-93 vs apps/ios/Gastos/Core/CardLogic.swift:37-95;
  - card taxes (money!): apps/web/src/lib/card-taxes.ts `usdToArsCents`/`percepcion`/`taxLines` vs CardLogic.swift:135-205 (CardTaxesTests.swift and card-taxes.test.ts hold their own numbers);
  - USD→ARS rate choice (closing-day vs today, decode, fallback): apps/web/src/lib/usd-rate.ts:70-120 vs apps/ios/Gastos/Core/UsdArsRate.swift:37-77 — and there is no Swift test for it at all;
  - bank-charge inbox (48 h window, `>=` edge, assigned hidden from Descartados): apps/web/src/lib/bank-charges.ts vs apps/ios/Gastos/Core/BankChargeInbox.swift;
  - the bank's USD amount shape: tools/gmail-bank-ingest/parse.js:86-94 `moneyToCents` vs apps/ios/Gastos/Core/BankNotification.swift:70-82 `usdCents` — both feed the shared charge id, so a disagreement (e.g. "7,2" or a trailing separator: Swift trims `,.`, JS does not) is a duplicate charge, not a display glitch;
  - also limits.ts/Limits.swift, period-gate, period-source, ledger-signature, services.ts/ServiceLogic.swift due dates.
- I read the statement, tax, rate and inbox pairs and they agree TODAY (same rounding: JS Math.round and Swift .rounded() match for positive values). The risk is the next edit to one side — exactly what the project rule "duplicated logic ⇒ shared vectors" exists for.
- Fix: in priority order, add `shared/usd-amount-vectors.json` (feeds the charge id), `card-tax-vectors.json`, `statement-vectors.json`, and a `bank-inbox` group; move the existing per-side cases into them.

### 10. LOW — The rules header and Code.gs header still describe the pre-2026-10-26 bankCharges model
- Where: firebase/firestore.rules:58-68 (doc id "the Gmail message id", "written ONLY by the Gmail ingestion service account … clients may read … and delete … nothing else"; field list lacks `source`, `dismissedAt`, `assignedAt`, `ruleUndoneAt`); same header omits `cardFees`, `ingestRequestedAt`, `defaultBudget.rollover`, expense `usdCents/verified/autoRuleId/autoEstimated`, period `confirmedAt`, and the `reckonings`/`recurringRules`/`ingestStatus` collections. tools/gmail-bank-ingest/Code.gs:14-26 ("creates bankCharges/{gmailMessageId}", "The doc id IS the Gmail message id", "this script is the only writer").
- Scenario: the file says "Contract: shared/schema.md (any change there must be mirrored here)", and schema.md is up to date, but the summary at the top of the security boundary now states the opposite of what the rules below it allow (member creates are allowed). The next reviewer reasoning from the header gets the threat model wrong.
- Fix: cut the header down to a pointer to schema.md (one source of truth) or bring it in line; fix the three Code.gs sentences.

## Improvement ideas (not bugs)

1. Put a code version in the ingest heartbeat (`ingestStatus/latest.version`, a constant in Code.gs). The script is pasted into Apps Script by hand, so today nothing can tell which parser is actually running; the apps or `rules:drift` could compare it to the repo. (Or deploy with `clasp push`, which is free.)
2. Test `runLocked` itself in the same VM harness retry.test.js already uses: seen-list handling, 409 = exists, unparsed kept unseen and failing, heartbeat only on a clean run. Only `readMailbox` is covered now.
3. `handlePing` answers `{"status":"ran"}` when `run()` could not get the lock and did nothing (Code.gs:86-91 returns silently, :256-257). Have `run()` return whether it ran, so the button can say "ya se está trayendo".
4. Have the rules test loop over `shared/bank-charge-id-vectors.json` instead of one literal id (rules.test.ts:965), so the third implementation of the id is held to the vectors like the other two.
5. `check-rules-drift.mjs` compares rules only; firestore.indexes.json can drift from the deployed indexes unseen. One more GET to the Firestore Admin API would cover it.
6. ci.yml: add an explicit `permissions: contents: read` (the repo default is already read, verified with `gh api`, but the file should not depend on a settings toggle) and pin third-party actions by SHA. This is a public repo, so supply-chain hygiene matters more than cost here.
7. The ingest's `TIMEZONE` is a Script Property set by hand, separate from `households/{id}.timezone`. It could read the household doc it already fetches in `handlePing`, so the two sources cannot date a charge differently (see finding 3).
8. Ingest: skip messages whose own date is older than the lookback. `newer_than:7d` filters threads, not messages, and Gmail groups these notices into one thread, so every run re-reads the whole thread. It is harmless while the seen-list holds them (400 ids is plenty at this volume), but it is the path that turns a lost seen-list into re-filed old charges.

## Not reviewed

- firebase/rules-tests/tests: read only the bankCharges, invite and period-test titles plus the bankCharges bodies, not all 2,379 lines line by line.
- shared/period-test-vectors.json and recurring-vectors.json: contents not checked case by case, only that both suites load them.
- scripts: set-version.mjs, verify-pwa.mjs (PWA deprecated), lib/dump.mjs codec, lib/pwa.mjs, lib/crash-logs.mjs, scripts/test/*. check-periods.mjs and seed-emulator.mjs were only skimmed for their production guards, which look right.
- config.js / normalizePrivateKey and the README's deployment steps (web app "execute as" / access settings) were not checked against the live Apps Script deployment. That deployment is not visible from the repo, so I could not verify whether the pasted Code.gs matches git.
- Client code was only read where a rules or schema question needed it (bankCharges writes, reckonings, rule filing). The full web/iOS write audit against schema.md is not done.
- Not run: no tests, emulators or builds were executed. Every finding comes from reading code. The devicectl `unavailable` string in finding 4 is from memory of the tool's output, not observed on this machine today.
