import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { deploymentReport, versionNumber } from "../lib/ingest-push.mjs";

describe("versionNumber", () => {
  it("reads clasp's line", () => {
    assert.equal(versionNumber("Created version 9"), 9);
    assert.equal(versionNumber("✔ Created version 12.\n"), 12);
  });

  it("reads a grouped number whole, in either locale (INF-43)", () => {
    assert.equal(versionNumber("Created version 1,000"), 1000);
    assert.equal(versionNumber("Created version 1.234"), 1234);
  });

  it("is null when there is no number to read", () => {
    assert.equal(versionNumber("Something went wrong"), null);
    assert.equal(versionNumber(""), null);
  });
});

describe("deploymentReport", () => {
  const id = (n) => `AKfycb${String(n).repeat(20)}`;

  it("is fine when every deployment moved", () => {
    const r = deploymentReport([{ id: id(1), ok: true }, { id: id(2), ok: true }], 10);
    assert.equal(r.ok, true);
  });

  it("says HALF PUBLISHED, which one is behind, and that a re-run is safe (INF-42)", () => {
    const r = deploymentReport(
      [{ id: id(1), ok: true }, { id: id(2), ok: false, detail: "exit 1: quota" }],
      10,
    );
    assert.equal(r.ok, false);
    assert.match(r.message, /HALF PUBLISHED/);
    assert.match(r.message, /AKfycb222222…: exit 1: quota/);
    assert.match(r.message, /Moved: AKfycb111111…/);
    assert.match(r.message, /again/);
  });
});
