// Proves that the package works for someone who installs it, without publishing anything.
//
//   npm run build && node scripts/pack-check.mjs
//
// It packs the package exactly as `npm publish` would, checks what is in the tarball,
// unpacks it into a fresh project's node_modules, and then:
//   1. imports it from plain JavaScript (an ES module) and runs the README's example;
//   1b. loads it from CommonJS the way the README says to, with `await import(...)`;
//   2. type-checks a TypeScript file that uses it, including a call that must be refused.
// Nothing is sent anywhere. The temporary project is deleted afterwards.

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const manifest = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
const problems = [];
const need = (ok, message) => {
  if (!ok) problems.push(message);
};

// ---- the manifest ------------------------------------------------------------------
need(manifest.private !== true, 'package.json says "private": true, so npm will refuse to publish it');
need(/^@?[a-z0-9][a-z0-9._/-]*$/.test(manifest.name ?? ""), "the package name is missing or not valid");
need(/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(manifest.version ?? ""), "the version is not a semantic version");
need(manifest.license === "Apache-2.0", "the licence is not Apache-2.0");
need(Boolean(manifest.repository?.url), "no repository URL");
need(manifest.exports?.["."]?.types && manifest.exports?.["."]?.default, 'exports["."] needs "types" and "default"');
need(manifest.type === "module", 'the README says the package is an ES module; package.json needs "type": "module"');
need(manifest.engines?.node === ">=22", 'the README says it needs Node 22 or newer; engines.node should be ">=22"');
need(existsSync(join(ROOT, "dist", "index.js")), "dist/index.js is missing: run `npm run build` first");
need(existsSync(join(ROOT, "dist", "index.d.ts")), "dist/index.d.ts is missing: run `npm run build` first");
if (problems.length > 0) fail();

// ---- pack it as npm publish would --------------------------------------------------------
const work = mkdtempSync(join(tmpdir(), "reserve-pack-"));
const run = (command, args, options = {}) => spawnSync(command, args, { encoding: "utf8", ...options });
// This script also runs from `prepublishOnly`. Under `npm publish --dry-run`, npm sets
// npm_config_dry_run for its children, and a nested `npm pack` would then write no
// tarball. The packing here must always be real; nothing is sent anywhere.
const npmEnv = { ...process.env, npm_config_dry_run: "false" };
// Launch npm through its own script when we know where it is (it is set under `npm run`),
// so that no shell is needed; otherwise fall back to the npm launcher.
const runNpm = (args, options = {}) =>
  process.env.npm_execpath && /npm-cli\.[cm]?js$/.test(process.env.npm_execpath)
    ? run(process.execPath, [process.env.npm_execpath, ...args], { env: npmEnv, ...options })
    : spawnSync(process.platform === "win32" ? "npm.cmd" : "npm", args, { encoding: "utf8", shell: process.platform === "win32", env: npmEnv, ...options });

try {
  const packed = runNpm(["pack", "--json", "--pack-destination", work], { cwd: ROOT });
  if (packed.status !== 0) throw new Error(`npm pack failed: ${packed.stderr.trim().slice(0, 300)}`);
  const info = JSON.parse(packed.stdout)[0];
  const files = info.files.map((f) => f.path.replace(/\\/g, "/")).sort();

  const allowed = (p) =>
    p === "package.json" || p === "LICENSE" || p === "README.md" || /^dist\/[A-Za-z0-9_.-]+\.(js|d\.ts)$/.test(p);
  const unexpected = files.filter((p) => !allowed(p));
  need(unexpected.length === 0, `the tarball holds files it should not: ${unexpected.join(", ")}`);
  for (const required of ["package.json", "LICENSE", "README.md", "dist/index.js", "dist/index.d.ts", "dist/plan.js", "dist/account.js", "dist/types.d.ts"]) {
    need(files.includes(required), `the tarball is missing ${required}`);
  }
  need(info.size < 100_000, `the tarball is unexpectedly large (${info.size} bytes)`);
  if (problems.length > 0) fail();

  // ---- unpack it into a fresh project, as an installer would -----------------------------
  const project = join(work, "consumer");
  const target = join(project, "node_modules", ...manifest.name.split("/"));
  mkdirSync(target, { recursive: true });
  // Relative paths, run from the working folder: GNU tar reads "C:" in an absolute path
  // as a remote host name.
  const relativeTarget = ["consumer", "node_modules", ...manifest.name.split("/")].join("/");
  const untar = run("tar", ["-xzf", info.filename, "-C", relativeTarget, "--strip-components=1"], { cwd: work });
  if (untar.status !== 0) throw new Error(`could not unpack the tarball: ${untar.stderr.trim().slice(0, 200)}`);
  writeFileSync(join(project, "package.json"), JSON.stringify({ name: "consumer", private: true, type: "module" }));

  // ---- 1. plain JavaScript, ES module ----------------------------------------------------------
  writeFileSync(
    join(project, "use.mjs"),
    `import assert from "node:assert/strict";
import * as reserve from ${JSON.stringify(manifest.name)};
const expected = ["ASSUMED_FEE_PER_OPERATION","InputError","MAX_ADDITIONAL_SIGNERS","MAX_AMOUNT","MAX_FEE","MAX_WEIGHT","SUB_ENTRY_LIMIT","available","checkPlan","minimumBalance","validateAccount"];
assert.deepEqual(Object.keys(reserve).sort(), [...expected].sort());
const account = { accountId: "GA...OWNER", balance: 20_000_100n, sellingLiabilities: 0n, subentryCount: 1, numSponsoring: 0, numSponsored: 0, baseReserve: 5_000_000n, signers: ["GB...B"] };
assert.equal(reserve.minimumBalance(account), 15_000_000n);
assert.equal(reserve.available(account), 5_000_100n);
const plan = [{ id: "add-c", operations: [{ key: "GC...C", weight: 1 }] }];
const ok = reserve.checkPlan(account, plan);
assert.equal(ok.allAccepted, true);
assert.equal(ok.account.available, 0n);
const short = reserve.checkPlan({ ...account, balance: 20_000_099n }, plan);
assert.equal(short.transactions[0].outcome, "failed");
assert.equal(short.transactions[0].reason, "low_reserve");
assert.equal(short.transactions[0].shortfall, 1n);
assert.equal(short.transactions[0].feeCharged, 100n);
assert.throws(() => reserve.checkPlan({ ...account, balance: 20_000_100 }, plan), reserve.InputError);
console.log("javascript consumer ok");
`,
  );
  const js = run(process.execPath, ["use.mjs"], { cwd: project });
  need(js.status === 0 && js.stdout.includes("javascript consumer ok"), `the JavaScript consumer failed: ${(js.stderr || js.stdout).trim().slice(0, 400)}`);

  // ---- 1b. CommonJS, as the README documents it: `await import(...)` ---------------------------
  // The consumer's package.json says "type": "module", so a .cjs file is the way to get a
  // CommonJS module here. The package is an ES module, so a CommonJS file loads it with a
  // dynamic import, which is what the README tells CommonJS users to do.
  writeFileSync(
    join(project, "use.cjs"),
    `const assert = require("node:assert/strict");
(async () => {
  const reserve = await import(${JSON.stringify(manifest.name)});
  const account = { accountId: "GA...OWNER", balance: 20_000_100n, sellingLiabilities: 0n, subentryCount: 1, numSponsoring: 0, numSponsored: 0, baseReserve: 5_000_000n, signers: ["GB...B"] };
  const plan = [{ id: "add-c", operations: [{ key: "GC...C", weight: 1 }] }];
  assert.equal(reserve.minimumBalance(account), 15_000_000n);
  assert.equal(reserve.checkPlan(account, plan).allAccepted, true);
  const short = reserve.checkPlan({ ...account, balance: 20_000_099n }, plan);
  assert.equal(short.transactions[0].outcome, "failed");
  assert.throws(() => reserve.checkPlan({ ...account, balance: 20_000_100 }, plan), reserve.InputError);
  console.log("commonjs consumer ok");
})().catch((error) => { console.error(error); process.exit(1); });
`,
  );
  const cjs = run(process.execPath, ["use.cjs"], { cwd: project });
  need(cjs.status === 0 && cjs.stdout.includes("commonjs consumer ok"), `the CommonJS consumer failed: ${(cjs.stderr || cjs.stdout).trim().slice(0, 400)}`);

  // ---- 2. TypeScript, strict, with a call that has to be refused ------------------------------
  writeFileSync(
    join(project, "use.ts"),
    `import { checkPlan, minimumBalance, InputError, type Account, type PlanResult, type TransactionResult } from ${JSON.stringify(manifest.name)};

const account: Account = {
  accountId: "GA...OWNER",
  balance: 20_000_100n,
  sellingLiabilities: 0n,
  subentryCount: 1,
  numSponsoring: 0,
  numSponsored: 0,
  baseReserve: 5_000_000n,
  signers: ["GB...B"],
};
const result: PlanResult = checkPlan(account, [{ operations: [{ key: "GC...C", weight: 1 }] }]);
const first: TransactionResult | undefined = result.transactions[0];
const minimum: bigint = minimumBalance(account);
const refused: unknown = InputError;
export { first, minimum, refused };

// An amount that is a number and not a bigint must not compile.
// @ts-expect-error
checkPlan({ ...account, balance: 20_000_100 }, []);
// A weight must be a number.
// @ts-expect-error
checkPlan(account, [{ operations: [{ key: "GC...C", weight: "1" }] }]);
`,
  );
  writeFileSync(
    join(project, "tsconfig.json"),
    JSON.stringify({
      compilerOptions: { target: "ES2022", module: "NodeNext", moduleResolution: "NodeNext", strict: true, noEmit: true, skipLibCheck: false, types: [], lib: ["ES2022"] },
      files: ["use.ts"],
    }),
  );
  const tsc = join(ROOT, "node_modules", "typescript", "bin", "tsc");
  need(existsSync(tsc), "typescript is not installed; run `npm ci` first");
  if (existsSync(tsc)) {
    const ts = run(process.execPath, [tsc, "-p", "tsconfig.json"], { cwd: project });
    need(ts.status === 0, `the TypeScript consumer did not type-check: ${(ts.stdout || ts.stderr).trim().slice(0, 500)}`);
  }

  if (problems.length === 0) {
    console.log(`package ok: ${info.name}@${info.version}, ${files.length} files, ${info.size} bytes packed, ${info.unpackedSize} unpacked`);
    console.log(`  files: ${files.join(", ")}`);
  }
} catch (error) {
  problems.push(String(error?.message ?? error));
} finally {
  rmSync(work, { recursive: true, force: true });
}
if (problems.length > 0) fail();

function fail() {
  console.error("package check FAILED:");
  for (const p of problems) console.error(` - ${p}`);
  process.exit(1);
}
