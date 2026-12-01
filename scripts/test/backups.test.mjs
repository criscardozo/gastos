import { mkdtempSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { recentProductionBackup } from "../lib/backups.mjs";

function dirWith(files) {
  const dir = mkdtempSync(join(tmpdir(), "backups-"));
  for (const [name, ageMs] of files) {
    const path = join(dir, name);
    writeFileSync(path, "{}");
    const at = (Date.now() - ageMs) / 1000;
    utimesSync(path, at, at);
  }
  return dir;
}

describe("recentProductionBackup", () => {
  it("finds the newest production backup inside the window", () => {
    const dir = dirWith([
      ["gastos-production-old.json", 5 * 3_600_000],
      ["gastos-production-new.json", 10 * 60_000],
      ["gastos-emulator-newer.json", 60_000],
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
});
