#!/usr/bin/env node
// Push the Gmail ingestion (tools/gmail-bank-ingest) to its Apps Script
// project and redeploy its web app, instead of pasting files by hand.
//
// Pasting was the step that got skipped: after the 2026-12-10 review the
// heartbeat still said the 2026-12-02 copy was running, so a fixed parser sat
// in the repo doing nothing. This does the whole thing with clasp (pinned in
// the ingest tool's devDependencies), logged in once with
// `pnpm --filter gmail-bank-ingest exec clasp login`.
//
//   pnpm ingest:push            push, new version, redeploy, report
//   pnpm ingest:push --dry-run  show what would be pushed, change nothing
//
// What it touches, and why each:
// - `clasp push --force` REPLACES every file in the project with the staged
//   ones. The staging folder holds exactly the files in project.json's
//   `ingest.files`, under the names they already have in the project
//   ("parse.js" etc.), so nothing is renamed and the tests stay home.
// - The trigger runs the saved code, so the push alone updates the sweep.
// - The web app ("Traer ahora") serves a VERSION, so each deployment in
//   `ingest.deploymentIds` is moved to the new one — same deployment id, so
//   the URL the apps call does not change. The iPhone and the web may use
//   different deployments; both are listed.
// - Secrets are not part of it: the service-account key lives in the
//   project's Script Properties, which clasp neither reads nor writes.

import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

import { ScriptError, run } from "./lib/errors.mjs";
import { loadProject } from "./lib/project.mjs";

async function main() {
  const dryRun = process.argv.includes("--dry-run");
  const { root, config } = loadProject();
  const { scriptId, dir, files, deploymentIds } = config.ingest ?? {};
  if (typeof scriptId !== "string" || typeof dir !== "string" || files === undefined ||
      !Array.isArray(deploymentIds)) {
    throw new ScriptError('scripts/project.json needs "ingest": {scriptId, dir, files, deploymentIds}.');
  }
  const source = join(root, dir);
  const clasp = join(source, "node_modules", ".bin", "clasp");

  // The version the copy stamps on its heartbeat, so the report can say what
  // to look for. Bumped by hand in Code.gs with every edit.
  const version = /var INGEST_VERSION = "([^"]+)"/.exec(
    readFileSync(join(source, "Code.gs"), "utf8"),
  )?.[1];
  if (version === undefined) throw new ScriptError("Code.gs has no INGEST_VERSION.");

  const stage = mkdtempSync(join(tmpdir(), "gastos-ingest-"));
  for (const [from, to] of Object.entries(files)) cpSync(join(source, from), join(stage, to));
  writeFileSync(join(stage, ".clasp.json"), JSON.stringify({ scriptId, rootDir: "." }));
  console.log(`staged ${Object.keys(files).length} files for INGEST_VERSION ${version}`);

  const claspRun = (args) => {
    const result = spawnSync(clasp, args, { cwd: stage, encoding: "utf8" });
    const out = `${result.stdout ?? ""}${result.stderr ?? ""}`;
    // clasp prints its own errors; a non-zero exit is the only thing trusted.
    if (result.status !== 0) {
      throw new ScriptError(`clasp ${args[0]} failed (exit ${result.status}):\n${out}`);
    }
    return out;
  };

  if (dryRun) {
    console.log(claspRun(["show-file-status"]));
    console.log("--dry-run: nothing pushed.");
    return;
  }

  console.log(claspRun(["push", "--force"]).trim());
  const created = claspRun(["create-version", `ingest ${version}`]);
  const number = /version (\d+)/i.exec(created)?.[1];
  if (number === undefined) throw new ScriptError(`No version number in:\n${created}`);
  console.log(`version ${number}`);
  for (const id of deploymentIds) {
    claspRun(["update-deployment", id, "-V", number, "-d", `ingest ${version}`]);
    console.log(`deployment ${id.slice(0, 12)}… -> version ${number}`);
  }
  console.log(
    `\nPushed. The next trigger run (at most 15 minutes) stamps version "${version}"\n` +
      "on households/{id}/ingestStatus/latest; until it does, the old copy's stamp stays.",
  );
}

run(main, {
  usage:
    "Usage: pnpm ingest:push [--dry-run]\n" +
    "  Pushes tools/gmail-bank-ingest to its Apps Script project and moves its\n" +
    "  web app deployments to the new version. --dry-run changes nothing.",
  flags: ["--dry-run"],
});
