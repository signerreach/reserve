// Evidence is never overwritten. The output folder is named by date, so a second run on the
// same day (or any run into a folder that already holds a record) used to truncate the
// first run's files without a word. This refuses to start instead, before anything is
// funded or submitted.

import { existsSync } from "node:fs";
import { join } from "node:path";

/** The files a run writes into its output folder. */
export const EVIDENCE_FILES = ["predictions.jsonl", "results.json"];

/**
 * Throws if `dir` already holds a record from an earlier run. A folder that does not exist
 * yet, or exists but holds none of those files, is fine.
 */
export function assertNoEvidenceThere(dir) {
  const present = EVIDENCE_FILES.filter((name) => existsSync(join(dir, name)));
  if (present.length > 0) {
    throw new Error(
      `${dir} already holds ${present.join(" and ")} from an earlier run, and a run would overwrite it. ` +
        "Choose a new folder with --out docs/evidence/<name> (for example testnet-<date>-<what>), or move the old record first.",
    );
  }
}
