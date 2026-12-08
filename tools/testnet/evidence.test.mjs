import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { EVIDENCE_FILES, assertNoEvidenceThere } from "./evidence.mjs";

function scratch(run) {
  const dir = mkdtempSync(join(tmpdir(), "reserve-evidence-"));
  try {
    run(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("a run never overwrites an earlier record", () => {
  it("covers both files a run writes", () => {
    assert.deepEqual([...EVIDENCE_FILES].sort(), ["predictions.jsonl", "results.json"]);
  });

  it("accepts a folder that does not exist yet", () => {
    scratch((dir) => assert.doesNotThrow(() => assertNoEvidenceThere(join(dir, "testnet-new"))));
  });

  it("accepts an existing folder that holds neither file (a README alone is fine)", () => {
    scratch((dir) => {
      mkdirSync(join(dir, "folder"));
      writeFileSync(join(dir, "folder", "README.md"), "notes");
      assert.doesNotThrow(() => assertNoEvidenceThere(join(dir, "folder")));
    });
  });

  it("refuses a folder that holds results.json, and names the file", () => {
    scratch((dir) => {
      writeFileSync(join(dir, "results.json"), "{}");
      assert.throws(() => assertNoEvidenceThere(dir), /results\.json/);
    });
  });

  it("refuses a folder that holds only predictions.jsonl", () => {
    scratch((dir) => {
      writeFileSync(join(dir, "predictions.jsonl"), "");
      assert.throws(() => assertNoEvidenceThere(dir), /predictions\.jsonl/);
    });
  });

  it("tells the user how to get out of it", () => {
    scratch((dir) => {
      writeFileSync(join(dir, "results.json"), "{}");
      assert.throws(() => assertNoEvidenceThere(dir), /--out/);
    });
  });
});
