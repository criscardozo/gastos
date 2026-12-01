// The newest production backup in backups/, if one is recent enough.
//
// The guard every script that writes to production runs first: check-periods
// --fix deletes, restore --production overwrites, and both are only allowed
// with the current state already on disk. One copy of the rule, so the two
// cannot drift (2026-12-01 review, INF-8: restore had none).

import { existsSync, readdirSync, statSync } from "node:fs";
import { basename, join } from "node:path";

/**
 * File name of the newest `*production*.json` in `dir` younger than `maxAgeMs`,
 * or null. `except` (a path or a name) is never counted: restoring a backup
 * does not make that same backup a record of what is about to be overwritten.
 */
export function recentProductionBackup(dir, maxAgeMs, { except = null, now = Date.now() } = {}) {
  if (!existsSync(dir)) return null;
  const skip = except === null ? null : basename(except);
  const fresh = readdirSync(dir)
    .filter((f) => f.endsWith(".json") && f.includes("production") && f !== skip)
    .map((f) => ({ f, at: statSync(join(dir, f)).mtimeMs }))
    .filter(({ at }) => now - at < maxAgeMs)
    .sort((a, b) => b.at - a.at);
  return fresh[0]?.f ?? null;
}
