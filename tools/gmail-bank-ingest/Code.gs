/**
 * Gmail → Firestore ingestion of the bank's USD charge notifications.
 *
 * Runs as an Apps Script project bound to the mailbox that receives them, on a
 * time-driven trigger (see README). Apps Script is free and needs no server,
 * which is the whole point: the project has a $0 infrastructure budget and no
 * machine that stays on.
 *
 * What one run does:
 *   1. Search Gmail for recent notification emails.
 *   2. Skip the messages a previous run already filed (message ids remembered
 *      in Script Properties — per MESSAGE, because Gmail groups these into one
 *      thread by subject, so a thread label would hide every later charge).
 *   3. Parse each one (parse.js) and create
 *      households/{id}/bankCharges/bbva-<date>-<usdCents>-<card> — the id the
 *      BBVA app's notification uses too, so a purchase arriving both ways is
 *      one document (shared/bank-charge-id-vectors.json).
 *   4. Remember the message id, whether or not a charge came out of it, so a
 *      reversal or a format change is not re-parsed forever.
 *
 * A create that finds the document already there (ALREADY_EXISTS) is done:
 * the notification filed it first, or a previous run did. Matched and
 * discarded charges are KEPT, stamped, for 48 hours before the apps sweep
 * them, which is what such a re-read collides with; a message older than
 * that window is skipped (isTooOldToFile in ping.js).
 *
 * It authenticates as a SERVICE ACCOUNT (its own key, not the backup one, so it
 * can be revoked on its own). A service account is an IAM principal, so the
 * security rules do not apply to it. Since 2026-10-26 members may file
 * charges too (the BBVA notification path); see firestore.rules.
 *
 * Required Script Properties:
 *   PROJECT_ID      qcris-gastos-diarios
 *   HOUSEHOLD_ID    the households/{id} document id
 *   TIMEZONE        IANA household timezone, e.g. Australia/Sydney
 *   SA_EMAIL        gmail-bank-ingest@<project>.iam.gserviceaccount.com
 *   SA_PRIVATE_KEY  the key's private_key value. Paste it however it comes —
 *                   config.js repairs the shapes the properties box mangles
 * Optional:
 *   GMAIL_QUERY     defaults to the sender + subject below
 *   LOOKBACK_DAYS   defaults to 7
 */

var DEFAULT_QUERY =
  'from:alertas@infomistarjetas.com subject:"Novedades de tus transacciones"';
var DEFAULT_LOOKBACK_DAYS = 7;

/**
 * The date of this code, written into the heartbeat. What runs in Apps Script
 * is whatever was last published (`pnpm ingest:push`), which need not be what
 * is in the repo: this says which one is running.
 * Change it with every edit to this file, parse.js, config.js or ping.js.
 */
var INGEST_VERSION = "2026-12-29";
var SEEN_PROPERTY = "processedMessageIds";
/** Enough ids to cover the lookback window many times over. */
var SEEN_LIMIT = 400;

/**
 * Read the matching messages, retrying once on a transient Gmail failure.
 *
 * Gmail occasionally refuses a call for no lasting reason — a single run died
 * with "Gmail operation not allowed" at 02:17 one morning while the runs either
 * side of it, fifteen minutes apart, were fine. Apps Script emails the owner
 * about every failed trigger, so without this a blip that healed itself before
 * anyone read the message still sent an alarm.
 *
 * Deliberately ONE extra attempt after a short pause, not a long backoff: the
 * trigger already runs every fifteen minutes, so anything that outlives a couple
 * of seconds is better left to the next tick than to an execution held open
 * against Apps Script's six-minute ceiling. If the second attempt fails too, the
 * error is rethrown — at that point the alarm is worth having.
 */
function readMailbox(query) {
  var attempts = 2;
  for (var attempt = 1; attempt <= attempts; attempt++) {
    try {
      var threads = GmailApp.search(query, 0, 50);
      return GmailApp.getMessagesForThreads(threads);
    } catch (error) {
      if (attempt === attempts) throw error;
      console.warn(
        "bank-ingest: Gmail read failed (" + error.message +
          "), retrying once in 2s",
      );
      Utilities.sleep(2000);
    }
  }
}

/**
 * Entry point for the time-driven trigger, and for the app's "traer ahora".
 *
 * Under a script lock: the two can overlap, and both end by writing the whole
 * seen-list, so the slower one used to drop ids the other had just filed. A
 * run that cannot get the lock leaves the work to the one that has it.
 */
function run() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(30 * 1000)) {
    console.log("bank-ingest: another run is in progress; leaving it to that one");
    return;
  }
  try {
    runLocked();
  } finally {
    lock.releaseLock();
  }
}

function runLocked() {
  var config = readConfig();
  var seen = readSeen();
  var query =
    config.query + " newer_than:" + config.lookbackDays + "d";

  var messages = readMailbox(query);
  var token = null;
  var imported = 0;
  var skipped = 0;
  // Purchase notices past the 36-hour window, counted apart: dropped on
  // purpose, but a person should be able to see that it happened.
  var expired = 0;
  // Purchase notices that could not be read, and charges that could not be
  // written. Either makes the run fail at the end — see below.
  var unparsed = [];
  var failed = [];

  for (var t = 0; t < messages.length; t++) {
    for (var m = 0; m < messages[t].length; m++) {
      var message = messages[t][m];
      var id = message.getId();
      if (seen.indexOf(id) !== -1) continue;
      var result = classifyBankNotification(message.getBody(), config.timeZone);
      if (result.status === "ignored") {
        // Not a purchase notice: remember it so it is not re-read every 15
        // minutes, and move on.
        seen.push(id);
        skipped++;
        continue;
      }
      // See isTooOldToFile in ping.js. Remembered, so it is not re-read —
      // and checked AFTER classifying, so what is dropped is counted as a
      // purchase notice. Before, an unreadable one failed the run for 36
      // hours and then went green by itself, counted as "ignored", with
      // nobody having fixed anything (2026-12-10 review, INF-19).
      if (isTooOldToFile(message.getDate(), new Date())) {
        seen.push(id);
        expired++;
        if (result.status === "unparsed") {
          console.warn("bank-ingest: purchase notice " + id + " expired unread");
        }
        continue;
      }
      if (result.status === "unparsed") {
        // A purchase this cannot read. NOT remembered: it stays to be read
        // again by a parser that understands it, instead of being lost.
        unparsed.push(id);
        continue;
      }
      var charge = result.charge;

      if (token === null) token = getAccessToken(config);
      // The charge's own id, not the message's: the same purchase may already
      // be there from the BBVA app's notification. See bankChargeId.
      // Already filed under the day before or after by the NOTIFICATION
      // (which dated it by when the Shortcut ran)? Then it is this one. Filed
      // there by another email, it is a second purchase: see
      // neighbourIsSamePurchase.
      var neighbours = neighbourChargeIds(charge.date, charge.usdCents, charge.cardLast4);
      var written = null;
      for (var n = 0; n < neighbours.length && written === null; n++) {
        var found = chargeLookup(config, token, neighbours[n]);
        if (found.status === "error") written = found.detail;
        else if (
          found.status === "present" &&
          neighbourIsSamePurchase("email", found.source, found.bothSources)
        ) {
          written = "exists";
          // That neighbour has now been reported by both sources: say so on
          // it, so the NEXT identical purchase beside it is not taken for
          // this one's late half (INF-41). Best effort — a failed stamp only
          // costs that distinction.
          markBothSources(config, token, neighbours[n]);
        }
      }
      if (written === null) {
        var ownId = bankChargeId(charge.date, charge.usdCents, charge.cardLast4);
        written = createCharge(config, token, ownId, charge);
        // Already there under its own day: the notification filed it first.
        // Both sources have reported it now.
        if (written === "exists") markBothSources(config, token, ownId);
      }
      if (written === "created" || written === "exists") {
        seen.push(id);
        if (written === "created") imported++;
      } else {
        // Not marked seen, so the next run retries.
        console.warn("bank-ingest: could not file message " + id + ": " + written);
        failed.push(id + " (" + written + ")");
      }
    }
  }

  writeSeen(seen);
  console.log(
    "bank-ingest: " + imported + " imported, " + skipped + " ignored, " +
      expired + " purchase notice(s) past 36 h, " + seen.length + " remembered",
  );

  // A run that met a purchase it could not read, or a charge it could not
  // write, FAILS — after saving what it did file. Two things follow from that,
  // and both are the point: Apps Script emails its failure notice, and the
  // heartbeat below is not stamped, so the apps say the mailbox has stopped
  // being read once it has been long enough. Both used to end green, with
  // the run logging a warning nobody reads.
  if (unparsed.length > 0 || failed.length > 0) {
    throw new Error(
      "bank-ingest: " + unparsed.length + " purchase notice(s) could not be read" +
        (unparsed.length > 0 ? " [" + unparsed.join(", ") + "]" : "") +
        " and " + failed.length + " charge(s) could not be written" +
        (failed.length > 0 ? " [" + failed.join(", ") + "]" : "") +
        ". Imported " + imported + ".",
    );
  }

  // Last, and only on a run that got here: the heartbeat the apps read to say
  // the mailbox has stopped being read. A run that threw half way leaves the
  // old stamp, which is exactly what should go stale. A failure to write it is
  // logged and not thrown — the charges above are already filed.
  if (token === null) token = getAccessToken(config);
  var status = writeIngestStatus(config, token, imported);
  if (status !== "ok") console.warn("bank-ingest: could not stamp the heartbeat: " + status);
}

/**
 * households/{id}/ingestStatus/latest — when this run finished, and what it
 * filed. A separate document, not a field on the household: a write every 15
 * minutes there would wake both apps' household listeners 96 times a day.
 * Written whole (PATCH with no mask replaces the document), on purpose: these
 * fields are the whole record and nothing else belongs in it.
 */
function writeIngestStatus(config, token, imported) {
  var url =
    "https://firestore.googleapis.com/v1/projects/" +
    encodeURIComponent(config.projectId) +
    "/databases/(default)/documents/households/" +
    encodeURIComponent(config.householdId) +
    "/ingestStatus/latest";
  var response = UrlFetchApp.fetch(url, {
    method: "patch",
    contentType: "application/json",
    headers: { Authorization: "Bearer " + token },
    payload: JSON.stringify({
      fields: {
        ranAt: { timestampValue: new Date().toISOString() },
        imported: { integerValue: String(imported) },
        version: { stringValue: INGEST_VERSION },
      },
    }),
    muteHttpExceptions: true,
  });
  var code = response.getResponseCode();
  if (code >= 200 && code < 300) return "ok";
  return "HTTP " + code + " " + response.getContentText().slice(0, 300);
}

/**
 * The manual "traer ahora" button, from the phone or the web.
 *
 * The mailbox is only reachable from here, so the apps cannot do the ingestion
 * themselves. They stamp `households/{id}.ingestRequestedAt` — a write only a
 * member can make, which the security rules enforce and which must carry the
 * SERVER's clock — and then ping this URL.
 *
 * The authorisation is that write, not this request. This endpoint is public
 * because an Apps Script web app has no other useful auth mode from a native
 * app, so anyone who finds the URL can call it: without a fresh stamp they get
 * `ignored` and one Firestore read, which is the whole blast radius. A shared
 * secret was the alternative and would have been theatre — the web bundle is
 * public, so the secret would be too.
 *
 * Never throws at the caller: the button is a convenience, and the 15-minute
 * trigger is the actual guarantee. A failure here just means waiting for it.
 */
function doPost() {
  return handlePing();
}

/** Same from a browser, which makes it testable by pasting the URL. */
function doGet() {
  return handlePing();
}

function handlePing() {
  var result;
  // Before anything that costs: see isThrottled in ping.js. CacheService is
  // free and shared by every request to this deployment.
  var cache = CacheService.getScriptCache();
  var now = Date.now();
  if (isThrottled(Number(cache.get("lastPing")), now)) {
    return ContentService.createTextOutput(
      JSON.stringify({ status: "throttled" }),
    ).setMimeType(ContentService.MimeType.JSON);
  }
  cache.put("lastPing", String(now), 600);
  try {
    var config = readConfig();
    var token = getAccessToken(config);
    var requestedAt = readIngestRequestedAt(config, token);
    // isRequestFresh lives in ping.js so it can be tested — see ping.test.js.
    // Everything about this endpoint's safety is that one check.
    if (!isRequestFresh(requestedAt, new Date())) {
      result = {
        status: "ignored",
        reason: requestedAt === null ? "no request" : "request is not recent",
      };
    } else {
      run();
      result = { status: "ran" };
    }
  } catch (error) {
    console.error("bank-ingest: ping failed: " + error);
    result = { status: "error", reason: String(error).slice(0, 200) };
  }
  return ContentService.createTextOutput(JSON.stringify(result)).setMimeType(
    ContentService.MimeType.JSON,
  );
}

/** `households/{id}.ingestRequestedAt`, or null when it is not set. */
function readIngestRequestedAt(config, token) {
  var url =
    "https://firestore.googleapis.com/v1/projects/" +
    encodeURIComponent(config.projectId) +
    "/databases/(default)/documents/households/" +
    encodeURIComponent(config.householdId) +
    "?mask.fieldPaths=ingestRequestedAt";

  var response = UrlFetchApp.fetch(url, {
    method: "get",
    headers: { Authorization: "Bearer " + token },
    muteHttpExceptions: true,
  });
  if (response.getResponseCode() !== 200) {
    throw new Error(
      "could not read the household: HTTP " + response.getResponseCode(),
    );
  }
  var fields = JSON.parse(response.getContentText()).fields;
  if (!fields || !fields.ingestRequestedAt) return null;
  return new Date(fields.ingestRequestedAt.timestampValue);
}

/**
 * One-off helper: check the Script Properties without touching Gmail or
 * Firestore. Logs the shape of the key, never the key itself. Run this first
 * when `run` fails with a credentials error.
 */
function checkConfig() {
  var props = PropertiesService.getScriptProperties();
  var required = ["PROJECT_ID", "HOUSEHOLD_ID", "SA_EMAIL", "SA_PRIVATE_KEY"];
  for (var i = 0; i < required.length; i++) {
    var name = required[i];
    var value = props.getProperty(name);
    if (!value) {
      console.log(name + ": MISSING");
    } else if (name === "SA_PRIVATE_KEY") {
      console.log(name + ": " + describePrivateKey(value));
    } else {
      console.log(name + ": " + value);
    }
  }
  console.log("TIMEZONE: " + (props.getProperty("TIMEZONE") || "Australia/Sydney (default)"));
  console.log("GMAIL_QUERY: " + (props.getProperty("GMAIL_QUERY") || DEFAULT_QUERY + " (default)"));

  // Prove the credentials end to end without writing anything.
  try {
    getAccessToken(readConfig());
    console.log("Google token exchange: OK");
  } catch (error) {
    console.log("Google token exchange: FAILED — " + error.message);
  }
}

/** One-off helper: log what the newest matching email parses to. */
function debugLatest() {
  var config = readConfig();
  var threads = GmailApp.search(config.query, 0, 1);
  if (threads.length === 0) {
    console.log("bank-ingest: no matching email found");
    return;
  }
  var message = threads[0].getMessages()[0];
  console.log(message.getId());
  console.log(bankEmailText(message.getBody()).slice(0, 800));
  console.log(JSON.stringify(parseBankNotification(message.getBody(), config.timeZone)));
}

/* ── Config + processed-id memory ──────────────────────────────────────── */

function readConfig() {
  var props = PropertiesService.getScriptProperties();
  var config = {
    projectId: props.getProperty("PROJECT_ID"),
    householdId: props.getProperty("HOUSEHOLD_ID"),
    timeZone: props.getProperty("TIMEZONE") || "Australia/Sydney",
    saEmail: props.getProperty("SA_EMAIL"),
    saKey: props.getProperty("SA_PRIVATE_KEY"),
    query: props.getProperty("GMAIL_QUERY") || DEFAULT_QUERY,
    lookbackDays: Number(props.getProperty("LOOKBACK_DAYS") || DEFAULT_LOOKBACK_DAYS),
  };
  var missing = [];
  if (!config.projectId) missing.push("PROJECT_ID");
  if (!config.householdId) missing.push("HOUSEHOLD_ID");
  if (!config.saEmail) missing.push("SA_EMAIL");
  if (!config.saKey) missing.push("SA_PRIVATE_KEY");
  if (missing.length > 0) {
    throw new Error("bank-ingest: missing Script Properties: " + missing.join(", "));
  }
  return config;
}

function readSeen() {
  var raw = PropertiesService.getScriptProperties().getProperty(SEEN_PROPERTY);
  if (!raw) return [];
  try {
    var parsed = JSON.parse(raw);
    return Object.prototype.toString.call(parsed) === "[object Array]" ? parsed : [];
  } catch (error) {
    return [];
  }
}

function writeSeen(ids) {
  var trimmed = ids.length > SEEN_LIMIT ? ids.slice(ids.length - SEEN_LIMIT) : ids;
  PropertiesService.getScriptProperties().setProperty(
    SEEN_PROPERTY,
    JSON.stringify(trimmed),
  );
}

/* ── Firestore REST ────────────────────────────────────────────────────── */

/**
 * Create the charge document. Returns "created", "exists" (someone already
 * filed this message — nothing to do) or an error string to retry later.
 */
/**
 * households/{id}/bankCharges/{chargeId}: {status: "present", source} with
 * the doc's `source` (null when absent), {status: "absent"}, or
 * {status: "error", detail} for anything else. One read.
 *
 * Only a 404 is "absent". This used to read every non-200 that way, so a
 * passing 429 or 503 on the neighbour filed the purchase a second time under
 * its own day — the duplicate the neighbour check exists to stop (2026-12-10
 * review, INF-18). An error leaves the message unseen, for the next run.
 */
function chargeLookup(config, token, chargeId) {
  var url =
    "https://firestore.googleapis.com/v1/projects/" +
    encodeURIComponent(config.projectId) +
    "/databases/(default)/documents/households/" +
    encodeURIComponent(config.householdId) +
    "/bankCharges/" +
    encodeURIComponent(chargeId) +
    "?mask.fieldPaths=source&mask.fieldPaths=bothSources";
  var response = UrlFetchApp.fetch(url, {
    headers: { Authorization: "Bearer " + token },
    muteHttpExceptions: true,
  });
  var code = response.getResponseCode();
  if (code === 404) return { status: "absent" };
  if (code !== 200) return { status: "error", detail: "lookup HTTP " + code };
  var fields = JSON.parse(response.getContentText()).fields || {};
  var source = fields.source && fields.source.stringValue ? fields.source.stringValue : null;
  var both = !!(fields.bothSources && fields.bothSources.booleanValue === true);
  return { status: "present", source: source, bothSources: both };
}

/**
 * Stamp `bothSources: true` on a charge the notification filed and this email
 * has now reported too. Only that field (updateMask), only when the document
 * exists, and never fatal: the charge is filed either way.
 */
function markBothSources(config, token, chargeId) {
  var url =
    "https://firestore.googleapis.com/v1/projects/" +
    encodeURIComponent(config.projectId) +
    "/databases/(default)/documents/households/" +
    encodeURIComponent(config.householdId) +
    "/bankCharges/" +
    encodeURIComponent(chargeId) +
    "?updateMask.fieldPaths=bothSources&currentDocument.exists=true";
  try {
    var response = UrlFetchApp.fetch(url, {
      method: "patch",
      contentType: "application/json",
      headers: { Authorization: "Bearer " + token },
      payload: JSON.stringify({ fields: { bothSources: { booleanValue: true } } }),
      muteHttpExceptions: true,
    });
    if (response.getResponseCode() !== 200) {
      console.warn("bank-ingest: could not mark " + chargeId + " as seen by both sources");
    }
  } catch (error) {
    console.warn("bank-ingest: could not mark " + chargeId + ": " + error);
  }
}

function createCharge(config, token, chargeId, charge) {
  var url =
    "https://firestore.googleapis.com/v1/projects/" +
    encodeURIComponent(config.projectId) +
    "/databases/(default)/documents/households/" +
    encodeURIComponent(config.householdId) +
    "/bankCharges?documentId=" +
    encodeURIComponent(chargeId);

  var fields = {
    usdCents: { integerValue: String(charge.usdCents) },
    date: { stringValue: charge.date },
    merchant: { stringValue: charge.merchant },
    importedAt: { timestampValue: new Date().toISOString() },
  };
  if (charge.cardLast4 !== null) {
    fields.cardLast4 = { stringValue: charge.cardLast4 };
  }

  var response = UrlFetchApp.fetch(url, {
    method: "post",
    contentType: "application/json",
    headers: { Authorization: "Bearer " + token },
    payload: JSON.stringify({ fields: fields }),
    muteHttpExceptions: true,
  });
  var code = response.getResponseCode();
  if (code >= 200 && code < 300) return "created";
  if (code === 409) return "exists";
  return "HTTP " + code + " " + response.getContentText().slice(0, 300);
}

/** Service-account JWT → OAuth access token for the Datastore scope. */
function getAccessToken(config) {
  var now = Math.floor(Date.now() / 1000);
  var header = { alg: "RS256", typ: "JWT" };
  var claims = {
    iss: config.saEmail,
    scope: "https://www.googleapis.com/auth/datastore",
    aud: "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3600,
  };
  var unsigned =
    base64UrlEncode(JSON.stringify(header)) +
    "." +
    base64UrlEncode(JSON.stringify(claims));
  // normalizePrivateKey (config.js) repairs the shapes a PEM arrives in from
  // the Script Properties box; anything it cannot repair throws with a message
  // that says what to paste, instead of Apps Script's "Invalid argument: key".
  var signature = Utilities.computeRsaSha256Signature(
    unsigned,
    normalizePrivateKey(config.saKey),
  );
  var jwt = unsigned + "." + base64UrlEncodeBytes(signature);

  var response = UrlFetchApp.fetch("https://oauth2.googleapis.com/token", {
    method: "post",
    payload: {
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: jwt,
    },
    muteHttpExceptions: true,
  });
  if (response.getResponseCode() !== 200) {
    throw new Error(
      "bank-ingest: token exchange failed: " + response.getContentText().slice(0, 300),
    );
  }
  return JSON.parse(response.getContentText()).access_token;
}

function base64UrlEncode(text) {
  return base64UrlEncodeBytes(Utilities.newBlob(text).getBytes());
}

function base64UrlEncodeBytes(bytes) {
  return Utilities.base64EncodeWebSafe(bytes).replace(/=+$/, "");
}
