import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { productionRestoreRefusal } from "../lib/restore-guard.mjs";

const ok = {
  dumpProject: "p",
  dumpSource: "production",
  projectId: "p",
  emulatorHost: undefined,
  hasRecentBackup: true,
  isTTY: true,
};
const refusal = (overrides) => productionRestoreRefusal({ ...ok, ...overrides });

describe("productionRestoreRefusal", () => {
  it("goes ahead only when every condition holds", () => {
    assert.equal(refusal({}), null);
  });

  it("refuses another project's dump, first of all", () => {
    assert.match(refusal({ dumpProject: "other", hasRecentBackup: false }), /from "other"/);
  });

  it("refuses a dump read from the emulator, or one that does not say", () => {
    assert.match(refusal({ dumpSource: "emulator" }), /read from the emulator/);
    assert.match(refusal({ dumpSource: undefined }), /no "source" field/);
  });

  it("refuses with FIRESTORE_EMULATOR_HOST set; an empty one is not set", () => {
    assert.match(refusal({ emulatorHost: "emulator.local:1" }), /Pick one/);
    assert.equal(refusal({ emulatorHost: "" }), null);
  });

  it("refuses without a recent backup, before asking anything", () => {
    assert.match(refusal({ hasRecentBackup: false, isTTY: false }), /take a backup/);
  });

  it("refuses with no terminal to type the project id into", () => {
    assert.match(refusal({ isTTY: false }), /not a terminal/);
  });
});
