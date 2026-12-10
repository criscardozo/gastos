import { mkdtempSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { recentProductionBackup } from "../lib/backups.mjs";

/** A backups/ dir of dumps: [name, ageMs, source]. Every file's mtime is NOW. */
function dirWith(files) {
  const dir = mkdtempSync(join(tmpdir(), "backups-"));
  for (const [name, ageMs, source = "production"] of files) {
    const path = join(dir, name);
    const exportedAt = new Date(Date.now() - ageMs).toISOString();
    writeFileSync(path, JSON.stringify({ source, exportedAt, collections: {} }));
    const now = Date.now() / 1000;
    utimesSync(path, now, now);
  }
  return dir;
}

describe("recentProductionBackup", () => {
  it("finds the newest production backup inside the window", () => {
    const dir = dirWith([
      ["gastos-production-old.json", 5 * 3_600_000],
      ["gastos-production-new.json", 10 * 60_000],
      ["gastos-emulator-newer.json", 60_000, "emulator"],
    ]);
    assert.equal(recentProductionBackup(dir, 3_600_000), "gastos-production-new.json");
  });

  it("is null when the only recent one is the file being restored", () => {
    const dir = dirWith([["gastos-production-a.json", 60_000]]);
    assert.equal(recentProductionBackup(dir, 3_600_000, { except: join(dir, "gastos-production-a.json") }), null);
  });

  it("is null with nothing recent, or no directory at all", () => {
    assert.equal(recentProductionBackup(dirWith([["gastos-production-x.json", 2 * 3_600_000]]), 3_600_000), null);
    assert.equal(recentProductionBackup("/nonexistent/backups", 3_600_000), null);
  });

  it("goes by when the dump was taken, not by the file: copied old dumps do not count (INF-15)", () => {
    // Both copied in a minute ago (fresh mtime), both taken last week.
    const dir = dirWith([
      ["gastos-production-2026-12-03.json", 7 * 24 * 3_600_000],
      ["gastos-production-2026-12-04.json", 6 * 24 * 3_600_000],
    ]);
    assert.equal(
      recentProductionBackup(dir, 3_600_000, { except: join(dir, "gastos-production-2026-12-03.json") }),
      null,
    );
  });

  it("goes by what the dump read, not by its name", () => {
    const dir = dirWith([
      ["gastos-production-renamed.json", 60_000, "emulator"],
      ["unnamed.json", 60_000, "production"],
      ["broken.json", 60_000],
    ]);
    writeFileSync(join(dir, "broken.json"), "{not json");
    assert.equal(recentProductionBackup(dir, 3_600_000), "unnamed.json");
  });
});
