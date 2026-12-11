// Whether `restore --production` may go ahead, as a pure decision.
//
// Pulled out of restore.mjs so its order and every refusal are tested: the
// chain guards the one command that overwrites production, and none of it
// was covered (2026-12-10 review, INF-16). The script gathers the facts and
// this says no, or nothing.

/**
 * The reason to refuse, or null to go ahead. Checked in this order, because
 * the first answer is the one a person needs:
 *   1. the dump is from another project;
 *   2. it was not read from production (or does not say where from);
 *   3. FIRESTORE_EMULATOR_HOST is set alongside --production;
 *   4. there is no production backup under an hour old other than this file;
 *   5. there is no terminal to type the project id into.
 */
export function productionRestoreRefusal({
  dumpProject,
  dumpSource,
  projectId,
  emulatorHost,
  hasRecentBackup,
  isTTY,
}) {
  if (dumpProject !== projectId) {
    return `This dump is from "${dumpProject}", not "${projectId}". Refusing.`;
  }
  // A project whose emulator runs under the production project id produces
  // rehearsal dumps that pass the check above while holding seed data.
  // Restoring one into production would not fail — it would succeed, and
  // overwrite real data with a fixture. No `source` predates the field and is
  // refused rather than assumed either way.
  if (dumpSource !== "production") {
    return dumpSource === undefined
      ? 'This dump has no "source" field, so it cannot be told apart from a\n' +
          "  rehearsal. Open it, make sure it is real data, and add\n" +
          '  "source": "production" by hand — or take a fresh backup.'
      : `This dump was read from the ${dumpSource}, not production. Refusing.`;
  }
  if (emulatorHost !== undefined && emulatorHost !== "") {
    return "FIRESTORE_EMULATOR_HOST is set and --production was passed. Pick one.";
  }
  // What is in production now goes to disk first, the same rule as
  // check-periods --fix: the state a restore overwrites is the one thing
  // nobody can get back afterwards.
  if (!hasRecentBackup) {
    return (
      "--production overwrites production: take a backup of it first (pnpm backup).\n" +
      "  No production backup under an hour old in backups/, other than the\n" +
      "  file being restored. Nothing was written."
    );
  }
  // The confirmation is a person typing the project id. With no terminal
  // there is no person, and the question used to sit there forever.
  if (!isTTY) {
    return (
      "--production asks for the project id typed, and stdin is not a terminal.\n" +
      "  Run it from an interactive shell. Nothing was written."
    );
  }
  return null;
}
