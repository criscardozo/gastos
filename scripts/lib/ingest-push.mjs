// The parts of push-ingest.mjs that decide something, apart from it so they
// are tested (2026-12-28 review, INF-42 and INF-43).

/**
 * The version number in `clasp create-version`'s output, or null.
 *
 * clasp prints "Created version N" through a number format, so from version
 * 1,000 on the digits come grouped ("1,000", or "1.000" under another locale).
 * Reading `\d+` would have taken that for version 1 and pointed both web apps
 * at the first version ever published.
 */
export function versionNumber(output) {
  const match = /version\s+(\d[\d.,\u00a0\u202f ]*)/i.exec(output);
  if (match === null) return null;
  const digits = match[1].replace(/\D/g, "");
  return digits === "" ? null : Number(digits);
}

/**
 * What to tell the person after moving the deployments, and whether it went
 * wrong. `results` is [{ id, ok, detail }] in the order they were tried.
 *
 * The code is pushed BEFORE any deployment moves, and the trigger runs pushed
 * code at once. So a deployment that failed to move is not "nothing happened":
 * the sweep is on the new code and that one web app — a "Traer ahora" button
 * on one of the two clients — still serves the old version. That used to be
 * reported as clasp's raw error and nothing else.
 */
export function deploymentReport(results, version) {
  const failed = results.filter((r) => !r.ok);
  if (failed.length === 0) return { ok: true, message: `all ${results.length} deployment(s) on version ${version}` };
  const moved = results.filter((r) => r.ok).map((r) => short(r.id));
  return {
    ok: false,
    message:
      `HALF PUBLISHED. The code is pushed and the 15-minute trigger already runs it,\n` +
      `but ${failed.length} of ${results.length} web app deployment(s) did not move to version ${version}:\n` +
      failed.map((r) => `  ${short(r.id)}: ${r.detail}`).join("\n") +
      `\n` +
      (moved.length > 0 ? `Moved: ${moved.join(", ")}.\n` : "") +
      `"Traer ahora" on a client using one that did not move still runs the OLD code.\n` +
      `Run pnpm ingest:push again: it is safe to repeat.`,
  };
}

function short(id) {
  return `${id.slice(0, 12)}…`;
}
