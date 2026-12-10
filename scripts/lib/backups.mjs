// The newest production backup in backups/, if one is recent enough.
//
// The guard every script that writes to production runs first: check-periods
// --fix deletes, restore --production overwrites, and both are only allowed
// with the current state already on disk. One copy of the rule, so the two
// cannot drift (2026-12-01 review, INF-8: restore had none).
//
// "Recent" is when the dump says it was TAKEN (`exportedAt`), and "production"
// is what the dump says it read (`source`) — not the file's mtime or name. The
// weekly dumps live in the private backups repository, so restoring one means
// copying files into backups/, and a plain `cp` gives an old dump today's
// mtime: two copied candidates were enough to pass this guard with no backup
// of the state about to be overwritten (2026-12-10 review, INF-15).

import { existsSync, readFileSync, readdirSync } from "node:fs";
import { basename, join } from "node:path";

/** When a dump says it was taken, in ms, if it is a production dump at all. */
function productionExportTime(path) {
  try {
    const dump = JSON.parse(readFileSync(path, "utf8"));
    if (dump?.source !== "production") return null;
    const at = Date.parse(dump.exportedAt);
    return Number.isFinite(at) ? at : null;
  } catch {
    return null;
  }
}

/**
 * File name of the newest production dump in `dir` taken less than `maxAgeMs`
 * ago, or null. `except` (a path or a name) is never counted: restoring a
 * backup does not make that same backup a record of what is about to be
 * overwritten.
 */
export function recentProductionBackup(dir, maxAgeMs, { except = null, now = Date.now() } = {}) {
  if (!existsSync(dir)) return null;
  const skip = except === null ? null : basename(except);
  const fresh = readdirSync(dir)
    .filter((f) => f.endsWith(".json") && f !== skip)
    .map((f) => ({ f, at: productionExportTime(join(dir, f)) }))
    .filter(({ at }) => at !== null && now - at < maxAgeMs && at <= now + 60_000)
    .sort((a, b) => b.at - a.at);
  return fresh[0]?.f ?? null;
}
