#!/usr/bin/env node
// One command to verify a change end to end, with a machine-readable result.
//
//   pnpm verify                 typecheck, lint, unit tests, e2e, perf, screenshots
//   pnpm verify --quick         typecheck, lint, unit tests only (about 30 s)
//   pnpm verify --only e2e,perf
//   pnpm verify --skip screenshots
//   pnpm verify --staging       also run the staging contract check (needs the API token)
//
// Every step runs even if an earlier one fails. Each step's full output goes to
// verify-results/<step>.log and the summary to verify-results/latest.json
// (the steps and the output directory come from platform.config.json "verify")
// ({ ok, sha, branch, dirty, steps: [{ name, status, seconds, log }] }).
// Exit code is 1 if any step failed.
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfigOrExit } from "../src/config.mjs";

const { root, config } = loadConfigOrExit("verify");
const outDir = join(root, config.verify.outDir);
const outRel = config.verify.outDir;

// A step with `buildMarker` makes the web build once (Playwright's webServer);
// steps with `reuseBuild` then reuse it through SKIP_BUILD=1.
const STEPS = config.verify.steps;

function parseArgs(argv) {
  const opts = { quick: false, staging: false, only: null, skip: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const list = () => (argv[++i] ?? "").split(",").map((s) => s.trim()).filter(Boolean);
    if (a === "--quick") opts.quick = true;
    else if (a === "--staging") opts.staging = true;
    else if (a === "--only") opts.only = list();
    else if (a === "--skip") opts.skip = list();
    else if (a === "--help" || a === "-h") opts.help = true;
    else throw new Error(`unknown argument: ${a}`);
  }
  const known = STEPS.map((s) => s.name);
  for (const n of [...(opts.only ?? []), ...opts.skip]) {
    if (!known.includes(n)) throw new Error(`unknown step "${n}" (steps: ${known.join(", ")})`);
  }
  return opts;
}

function git(args) {
  const r = spawnSync("git", args, { cwd: root, encoding: "utf8" });
  return r.status === 0 ? r.stdout.trim() : null;
}

function tail(file, lines = 40) {
  if (!existsSync(file)) return "";
  return readFileSync(file, "utf8").trimEnd().split("\n").slice(-lines).join("\n");
}

let opts;
try {
  opts = parseArgs(process.argv.slice(2));
} catch (err) {
  console.error(`verify: ${err.message}`);
  process.exit(2);
}
if (opts.help) {
  console.log(readFileSync(fileURLToPath(import.meta.url), "utf8").split("\n").slice(1, 14).map((l) => l.replace(/^\/\/ ?/, "")).join("\n"));
  process.exit(0);
}

const selected = STEPS.filter((s) => {
  if (opts.only) return opts.only.includes(s.name);
  if (s.optIn && !opts.staging) return false;
  if (opts.skip.includes(s.name)) return false;
  return opts.quick ? s.quick : true;
});

mkdirSync(outDir, { recursive: true });
const startedAt = new Date();
const results = [];
let builtThisRun = false;

for (const step of selected) {
  const log = join(outDir, `${step.name}.log`);
  const env = { ...process.env, ...step.env };
  // Reuse dist only when this run's e2e step just built it; otherwise the
  // step builds for itself so it never measures a stale bundle.
  if (step.reuseBuild && builtThisRun) env.SKIP_BUILD = "1";
  process.stdout.write(`verify: ${step.name} ... `);
  const t0 = Date.now();
  const r = spawnSync(`${step.cmd} > "${log}" 2>&1`, { cwd: root, shell: true, env });
  const seconds = +((Date.now() - t0) / 1000).toFixed(1);
  const status = r.status === 0 ? "passed" : "failed";
  if (step.buildMarker && existsSync(join(root, step.buildMarker))) builtThisRun = true;
  if (step.reuseBuild && status === "passed") builtThisRun = true;
  console.log(`${status} (${seconds}s)`);
  if (status === "failed") console.log(`${tail(log)}\n--- full log: ${log}`);
  results.push({ name: step.name, cmd: step.cmd, status, seconds, log: `${outRel}/${step.name}.log` });
}

const summary = {
  ok: results.every((r) => r.status === "passed"),
  startedAt: startedAt.toISOString(),
  seconds: +((Date.now() - startedAt.getTime()) / 1000).toFixed(1),
  sha: git(["rev-parse", "HEAD"]),
  branch: git(["rev-parse", "--abbrev-ref", "HEAD"]),
  dirty: (git(["status", "--porcelain"]) ?? "") !== "",
  steps: results,
  skipped: STEPS.filter((s) => !selected.includes(s)).map((s) => s.name),
};
writeFileSync(join(outDir, "latest.json"), `${JSON.stringify(summary, null, 2)}\n`);
console.log(
  `verify: ${summary.ok ? "PASS" : "FAIL"} in ${summary.seconds}s` +
    (summary.skipped.length ? ` (not run: ${summary.skipped.join(", ")})` : "") +
    ` -> ${outRel}/latest.json`,
);
process.exit(summary.ok ? 0 : 1);
