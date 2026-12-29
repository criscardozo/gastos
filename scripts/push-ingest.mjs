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

import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

import { ScriptError, run } from "./lib/errors.mjs";
import { deploymentReport, versionNumber } from "./lib/ingest-push.mjs";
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

  if (!existsSync(clasp)) {
    throw new ScriptError(`clasp is not installed at ${clasp}. Run pnpm install.`);
  }

  const stage = mkdtempSync(join(tmpdir(), "gastos-ingest-"));
  try {
    for (const [from, to] of Object.entries(files)) cpSync(join(source, from), join(stage, to));
    writeFileSync(join(stage, ".clasp.json"), JSON.stringify({ scriptId, rootDir: "." }));
    console.log(`staged ${Object.keys(files).length} files for INGEST_VERSION ${version}`);

    // { ok, out }: clasp prints its own errors, and a non-zero exit (or no
    // exit at all, when the binary could not be started) is the only thing
    // trusted.
    const clasped = (args) => {
      const result = spawnSync(clasp, args, { cwd: stage, encoding: "utf8" });
      const out = `${result.stdout ?? ""}${result.stderr ?? ""}`.trim();
      const ok = result.status === 0;
      const why = result.error ? result.error.message : `exit ${result.status}`;
      return { ok, out, detail: ok ? "" : `${why}${out === "" ? "" : `: ${out}`}` };
    };
    const claspRun = (args) => {
      const result = clasped(args);
      if (!result.ok) throw new ScriptError(`clasp ${args[0]} failed (${result.detail})`);
      return result.out;
    };

    // Who this publishes AS. The web app runs as whoever deploys it, so a
    // push from a clasp session on another Google account would have "Traer
    // ahora" read THAT account's mailbox (2026-12-28 review, INF-52). Printed
    // rather than compared: the right address has no business in a public
    // repository, and the person at the keyboard knows it on sight.
    console.log(claspRun(["show-authorized-user"]).split("\n")[0]);

    if (dryRun) {
      console.log(claspRun(["show-file-status"]));
      console.log("--dry-run: nothing pushed.");
      return;
    }

    console.log(claspRun(["push", "--force"]));
    const created = claspRun(["create-version", `ingest ${version}`]);
    const number = versionNumber(created);
    if (number === null) throw new ScriptError(`No version number in:\n${created}`);
    console.log(`version ${number}`);
    // Every deployment is tried, even after one fails: the code is already
    // pushed, so stopping at the first failure only leaves more of them behind.
    const results = deploymentIds.map((id) => {
      const moved = clasped(["update-deployment", id, "-V", String(number), "-d", `ingest ${version}`]);
      return { id, ok: moved.ok, detail: moved.detail };
    });
    const report = deploymentReport(results, number);
    if (!report.ok) throw new ScriptError(report.message);
    console.log(report.message);
    console.log(
      `\nPushed. The next trigger run (at most 15 minutes) stamps version "${version}"\n` +
        "on households/{id}/ingestStatus/latest; until it does, the old copy's stamp stays.",
    );
  } finally {
    // Five small files and a project id; removed all the same, on every path.
    rmSync(stage, { recursive: true, force: true });
  }
}

run(main, {
  usage:
    "Usage: pnpm ingest:push [--dry-run]\n" +
    "  Pushes tools/gmail-bank-ingest to its Apps Script project and moves its\n" +
    "  web app deployments to the new version. --dry-run changes nothing.",
  flags: ["--dry-run"],
});
