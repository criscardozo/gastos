# Gmail → Firestore: the bank's USD charges

The card is paid in AUD but the bank bills it in USD at its own rate and emails a
notification per purchase. This Apps Script files those emails into
`households/{id}/bankCharges`, where **either client** matches each charge to the
expense it belongs to and, once confirmed, writes `usdCents` + `verified` on that
expense. The matcher exists twice (`apps/web/src/lib/bank-match.ts`,
`apps/ios/Gastos/Core/BankMatch.swift`) and both run
`shared/bank-match-vectors.json`.

When the email names the card (`cardLast4`), the household can say which digits
are the debit card and which the credit one (Ajustes → Tarjetas), and the charge
is routed accordingly: debit charges wait to be matched to an expense, credit
ones land on the web's Tarjetas screen. Digits nobody configured show in both.

Apps Script was chosen because it is free, runs Google-side (no machine of ours
stays on) and can read the mailbox without any OAuth plumbing of our own — the
project's $0 infrastructure rule leaves no room for Cloud Functions or a server.

## Files

| File | Role |
|---|---|
| `parse.js` | Pure parsing of one email. Shared verbatim between Apps Script and the vitest suite here — this is the risky part, so it is the tested part. |
| `Code.gs` | The sweep: Gmail search → parse → Firestore create, plus the processed-message memory. Every run it finishes ends by stamping `households/{id}/ingestStatus/latest` (`ranAt`, `imported`, and `version` — `INGEST_VERSION` at the top of the file, a date to bump with every edit, which is the only way to tell which copy is published), which the apps read to say when the trigger has stopped — see `shared/schema.md`. Until the published copy has this, the apps say nothing either way. |
| `config.js` | Repairs the service-account key on its way out of the Script Properties box, which is where this setup most often breaks. Tested, for the same reason. |
| `ping.js` | Whether a manual "traer ahora" request counts as current — the entire safety of the public endpoint is that comparison —, the 30-second throttle that answers the public URL before it spends a token or a read, and the 36-hour cap on how old an email may be to be filed. Apart from `Code.gs` so they are tested. |
| `appsscript.json` | The project manifest, pinning the OAuth scopes to **read-only** Gmail plus outbound HTTPS. Without it Apps Script asks for full mailbox access; with it the script cannot modify or delete a single email even by accident. |
| `retry.test.js` | Loads `Code.gs` in a VM with Gmail stubbed, to prove the retry retries once and still raises a persistent failure. |
| `ping.test.js` | The freshness window (including a stamp from the future), the throttle and the message-age cap. |
| `fixtures/consumo-autorizado.html` | A real notification, with the cardholder name and card digits scrubbed. |

`pnpm test:ingest` runs the parser, key and retry tests (25 of them, including
the real email, the Argentina→Sydney date conversion, and every mangled shape a
pasted PEM arrives in).

## What the email gives us

> Queremos informarte que registramos una autorización de consumo de **U$S
> 63,90** en el establecimiento **COLES 0831**, el día **01/08/2026** a las
> **02:13hs** con la tarjeta de … finalizada en **1234**

USD, merchant, moment, card. **No AUD figure** — which is why both clients learn
the bank's rate from the pairs they already have instead of calling an FX API.

The timestamp is Argentine wall time (ART, a fixed −03). It is converted to the
household timezone before being stored, because a purchase at 9pm in Argentina is
already the next day in Sydney and the matcher looks at dates.

## One-time setup

### 1. Service account (its own, revocable on its own)

```sh
gcloud iam service-accounts create gmail-bank-ingest \
  --display-name="Gmail bank charge ingestion" \
  --project qcris-gastos-diarios

gcloud projects add-iam-policy-binding qcris-gastos-diarios \
  --member="serviceAccount:gmail-bank-ingest@qcris-gastos-diarios.iam.gserviceaccount.com" \
  --role="roles/datastore.user"

gcloud iam service-accounts keys create /tmp/gmail-bank-ingest.json \
  --iam-account=gmail-bank-ingest@qcris-gastos-diarios.iam.gserviceaccount.com
```

Deliberately a **different** key from the backup script's: either can be revoked
without breaking the other. The key file never goes near the repo — paste its
`private_key` into a Script Property and delete the file.

> `roles/datastore.user` lets it write any document in the project. Rules do not
> constrain IAM principals, so this key is the one credential in the system that
> is not fenced in by them — keep it out of the repo, and revoke it if the
> mailbox is ever compromised.

### 2. Apps Script project

1. In the Gmail account that receives the notifications, open
   <https://script.google.com> → **New project**.
2. Create four files matching this folder: `parse.js`, `config.js` and
   `ping.js` (as `.gs` files — paste the contents; Apps Script concatenates
   files, so their functions become available to `Code.gs`) and `Code.gs`.

   **After the first setup, do not paste: run `pnpm ingest:push`** (since
   2026-12-11). It pushes these files with clasp (pinned in this folder's
   devDependencies) into the project named in `scripts/project.json`
   (`ingest.scriptId`), makes a new version and moves every web app deployment
   in `ingest.deploymentIds` to it, so the URLs the apps call do not change.
   `--dry-run` shows what would go. Once per machine:
   `pnpm --filter gmail-bank-ingest exec clasp login`, with the Apps Script API
   turned on at <https://script.google.com/home/usersettings>. It replaces the
   project's files with these, so anything edited only in the browser is lost —
   which is the point: the repo is the copy that counts. Bump `INGEST_VERSION`
   in `Code.gs` with every change; the heartbeat says which copy runs.

   Pasting by hand is what this replaced, and it was the step that got skipped:
   after the 2026-12-10 review the heartbeat still showed the 2026-12-02 copy.
   "Script function not found: doGet" is what an out-of-date project looks
   like from the browser.
3. **Project Settings → check "Show appsscript.json manifest file"**, then
   replace that file with the `appsscript.json` here. This is what keeps the
   Gmail authorisation READ-ONLY: do it before the first run, because the scopes
   are granted on first authorisation and widening them later means
   re-authorising anyway.
4. **Project Settings → Script Properties**, add:

   | Property | Value |
   |---|---|
   | `PROJECT_ID` | `qcris-gastos-diarios` |
   | `HOUSEHOLD_ID` | the `households/{id}` document id |
   | `TIMEZONE` | `Australia/Sydney` |
   | `SA_EMAIL` | `gmail-bank-ingest@qcris-gastos-diarios.iam.gserviceaccount.com` |
   | `SA_PRIVATE_KEY` | the key's `private_key`, newlines included |
   | `GMAIL_QUERY` | *(optional)* overrides the sender/subject search |
   | `LOOKBACK_DAYS` | *(optional)* defaults to 7. The search window only: a message older than 36 hours is skipped whatever this says |

5. Run **`checkConfig`** once. It touches neither Gmail nor Firestore: it lists
   the properties, describes the key's shape (never the key itself) and does a
   real token exchange with Google, so a credentials problem is named here
   rather than surfacing later as `Invalid argument: key`.
6. Run `debugLatest` once. It asks for Gmail + external-request authorisation
   (accept), then logs the parsed charge for the newest matching email — the
   quickest way to confirm the parser still fits the bank's format.
7. Run `run` once and check `bankCharges` in the Firestore console.
8. **Triggers → Add trigger**: function `run`, event source *Time-driven*,
   *Minutes timer*, **every 15 minutes**.

Apps Script quotas on a free account are generous for this: a 15-minute trigger
is ~2,900 runs a month against a 90 min/day runtime allowance, and each run is a
Gmail search plus a couple of HTTPS calls.

## The "traer ahora" button (optional)

Without this, a charge shows up within fifteen minutes. With it, the apps can
ask for a run immediately.

9. With the current code in the project (`pnpm ingest:push`, step 2),
   **Deploy → New deployment → Web app**. Execute as *me*,
   access **Anyone**. Copy the `/exec` URL.

   Already deployed once? `pnpm ingest:push` publishes the new version on the
   same deployment. Editing the code is not enough: the URL keeps serving the
   version it was published from. A new deployment's id goes in
   `scripts/project.json` → `ingest.deploymentIds`, or it is left behind.
   (The manifest here carries the `webapp` block — anonymous access, executed
   as the deployer — because a push replaces the project's manifest too.)
10. Give it to the clients:
    - web: `NEXT_PUBLIC_INGEST_URL` in the Vercel project's env vars;
    - iOS: `xcodebuild ... GD_INGEST_URL=https://script.google.com/.../exec`,
      or set `GD_INGEST_URL` in the target's build settings.

    With no URL configured the button is not rendered at all, so this step is
    genuinely optional.

**Why "Anyone" is not a hole.** The endpoint is public because an Apps Script
web app has no auth mode a native app can use. It does no work on its own: the
apps first stamp `households/{id}.ingestRequestedAt`, a write the security rules
only allow to a MEMBER and only with the server's clock, and the endpoint
ignores any ping without a stamp from the last two minutes (`ping.js`, tested).

So the authorisation is that write, not the request. Somebody who finds the URL
gets `{"status":"ignored"}` and costs one Firestore read — and since 2026-12-02
at most one every 30 seconds: a ping inside that window answers
`{"status":"throttled"}` before spending anything, so a loop against the URL
cannot use up the free tier's daily reads. The price, accepted: the window is
stamped by every ping, so somebody hitting the URL every 29 seconds keeps a
member's "Traer ahora" answering `throttled` too. That costs nothing and
loses nothing — the 15-minute trigger still runs — it only makes the button
wait (2026-12-10 review, INF-20). The alternative was a
shared secret in the clients, which would have been theatre: the web bundle is
public, so the secret would be too.

Pasting the URL into a browser is a valid smoke test — `doGet` answers the same
JSON, so you can see `ignored` before anyone has pressed anything.

## How duplicates are prevented

Two independent layers, because Gmail groups these emails into a single thread by
subject (so a thread label would hide every later charge):

1. **Processed message ids** in Script Properties, per message, capped at 400 and
   paired with a `newer_than:Nd` search. Ids are remembered when an email is not
   a purchase notice (a reversal, a statement), so nothing is re-parsed forever.
   A purchase notice the parser cannot read is NOT remembered: the run fails
   and reads it again every 15 minutes, until a fixed `parse.js` is published (`pnpm ingest:push`) or
   36 hours pass. Past 36 hours it is dropped, and the run's log counts it as
   "purchase notice(s) past 36 h" and warns "expired unread".
2. **The document id is built from the charge** — `bbva-<date>-<usdCents>-<card>`
   (`bankChargeId` in `parse.js`, shared/bank-charge-id-vectors.json). A create
   for a charge already there comes back `409 ALREADY_EXISTS` and is treated as
   done. That protects a *pending* charge if the properties store is ever lost,
   and since 2026-10-26 it also deduplicates against the iOS action "Cargo del
   banco", which files the same purchases from the BBVA app's notification under
   the same id. (It used to be the Gmail message id, which only this script
   knows.) The day before and after are looked up too, because the two sources
   can date one purchase a day apart near midnight — but a neighbour counts only
   when the OTHER source filed it (`neighbourIsSamePurchase`), so the same
   purchase on two consecutive days is two charges. A lookup that answers
   anything but 200 or 404 leaves the message for the next run.

A **matched** charge is stamped (`assignedAt`, since 2026-10-27) and a
**discarded** one too (`dismissedAt`); both stay for 48 hours before a client
sweep deletes them — see `shared/schema.md`. Either way it is layer 1 that stops
the next sweep re-creating it, which is why the memory is not optional: without
it, discarding a charge would just make it come back fifteen minutes later.

## `Invalid argument: key`

Apps Script says this whenever the PEM it was handed is not a PEM, and the
properties box is good at producing exactly that — most often by swallowing the
line breaks and leaving the key on a single line. `config.js` now rebuilds the
key from whatever survived: one line, `\n` escapes, surrounding quotes, or the
whole service-account JSON pasted by mistake. Run `checkConfig` to see which
shape yours is in; it prints `OK · N base64 lines` or names what is wrong.

If you would rather paste a key that needs no repair, this puts the real
multi-line value on the clipboard:

```sh
python3 -c "import json,sys;print(json.load(open(sys.argv[1]))['private_key'])" ~/Downloads/<key>.json | pbcopy
```

## When the bank changes the wording

`classifyBankNotification` never guesses. A mail that says it is a purchase
("autorización de consumo") but whose amount or date it cannot read comes back
`unparsed`, and that is loud on purpose: the message is NOT remembered as seen,
the run fails after filing everything else (so Apps Script sends its failure
email, naming the message ids), and the heartbeat is not stamped, so the apps
say the mailbox has stopped being read. Until 2026-10-24 such a mail was
remembered as seen and the run ended green — a wording change would have
stopped every charge with nothing saying so.

Run `debugLatest`, look at the logged text, and adjust the regexes in
`parse.js` (the tests here will tell you if the old cases break). Once the new
`parse.js` is published (`pnpm ingest:push`), the next run reads the held messages.
