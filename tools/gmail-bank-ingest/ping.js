/**
 * Whether a manual "run now" request counts as current.
 *
 * Plain ES5-ish JavaScript, like parse.js and config.js: the same source is
 * pasted into the Apps Script project and imported by the vitest suite here.
 *
 * The apps cannot reach the mailbox, so the button stamps
 * `households/{id}.ingestRequestedAt` — a write only a member can make, with
 * the server's clock, enforced by the security rules — and then pings the
 * script's public URL. This decides whether that stamp is recent enough to act
 * on, which is what keeps a poke at the URL from doing any work.
 *
 * The window is deliberately short. It only has to cover the round trip between
 * the write and the ping; anything longer would let an old stamp turn a stray
 * request into a real run.
 */

var REQUEST_WINDOW_MS = 2 * 60 * 1000;

/**
 * `requestedAt` is null when the household has never been stamped.
 *
 * A stamp in the FUTURE is refused rather than trusted: the rules require the
 * server's clock, so a future one means something is wrong, and treating it as
 * fresh would make the window permanent.
 */
function isRequestFresh(requestedAt, now) {
  if (requestedAt === null || requestedAt === undefined) return false;
  var age = now.getTime() - requestedAt.getTime();
  return age >= 0 && age <= REQUEST_WINDOW_MS;
}

/**
 * How often the public URL does any work at all.
 *
 * The URL is in the repo (the app needs it, and the repo is public), and
 * checking the stamp above already costs a token exchange and a Firestore
 * read. Unthrottled, a loop against the URL spends the free tier's daily reads
 * without ever passing the stamp check (2026-12-01 review, INF-1). One ping per
 * window caps that at ~2,900 reads a day; a person pressing "Traer" twice in a
 * row loses nothing, the first press is still running.
 */
var PING_THROTTLE_MS = 30 * 1000;

/** `lastMs` is when the previous ping was let through, or null. */
function isThrottled(lastMs, nowMs) {
  if (lastMs === null || lastMs === undefined || isNaN(lastMs)) return false;
  var since = nowMs - lastMs;
  return since >= 0 && since < PING_THROTTLE_MS;
}

/**
 * The oldest message this files, whatever the search window says.
 *
 * The apps delete a resolved charge 48 hours after resolving it; until then
 * its document is what a re-read of the same email collides with ("exists").
 * Past that, a re-read — after the seen-list was lost, or a parser outage —
 * found no document and filed a long-settled purchase as pending again
 * (2026-12-01 review, INF-2). A message younger than this is always still
 * covered by its charge's document, so re-reading it is harmless. The cost: a
 * mail the script did not read within 36 hours is not filed, which only an
 * outage that long would do, and the BBVA notification has filed it by then.
 */
var MAX_MESSAGE_AGE_MS = 36 * 3600 * 1000;

function isTooOldToFile(messageDate, now) {
  return now.getTime() - messageDate.getTime() > MAX_MESSAGE_AGE_MS;
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    REQUEST_WINDOW_MS: REQUEST_WINDOW_MS,
    isRequestFresh: isRequestFresh,
    PING_THROTTLE_MS: PING_THROTTLE_MS,
    isThrottled: isThrottled,
    MAX_MESSAGE_AGE_MS: MAX_MESSAGE_AGE_MS,
    isTooOldToFile: isTooOldToFile,
  };
}
