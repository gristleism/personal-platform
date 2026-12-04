// node --test packages/tooling/test/*.test.mjs (part of the root `pnpm test`).
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { parseConfig, shellQuote, shellVars } from "../src/config.mjs";

const minimal = {
  name: "x",
  staging: { url: "https://x.example" },
  ci: { appPaths: ["apps/"] },
  verify: { steps: [{ name: "lint", cmd: "pnpm lint" }] },
};

test("defaults are filled in", () => {
  const c = parseConfig(minimal);
  assert.equal(c.github.mainBranch, "main");
  assert.equal(c.github.mergeQueue.label, "merge-queue");
  assert.equal(c.ci.defaultRunner, "self-hosted");
  assert.equal(c.deploy.graceMinutes, 20);
  assert.equal(c.verify.outDir, "verify-results");
  assert.deepEqual(c.verify.steps[0], { name: "lint", cmd: "pnpm lint", quick: false, optIn: false, reuseBuild: false, env: {} });
  assert.equal(c.cloudflare, undefined);
});

test("problems are listed with their paths", () => {
  assert.throws(() => parseConfig({ ...minimal, staging: {}, ci: { appPaths: [] }, extra: 1 }), (e) => {
    assert.match(e.message, /staging\.url: required/);
    assert.match(e.message, /ci\.appPaths: needs at least 1/);
    assert.match(e.message, /extra: unknown key/);
    return true;
  });
  assert.throws(() => parseConfig({ ...minimal, stagingCheck: { command: "c", checks: ["nope"] } }), /stagingCheck\.checks\[0\]: must be one of/);
});

test("shell variables", () => {
  const v = shellVars(parseConfig({ ...minimal, ci: { appPaths: ["a/", "b\\.json$"] } }), "/r");
  assert.equal(v.PC_CI_APP_PATHS_REGEX, "^(a/|b\\.json$)");
  assert.equal(v.PC_GITHUB_MERGE_QUEUE_TTL_SECONDS, "1500");
  assert.equal(v.PC_ROOT, "/r");
  assert.equal(shellQuote("it's"), `'it'\\''s'`);
});

// Vendored into an app at platform/packages/tooling, this is the app's own config; in the platform repo
// there is none at that path and the test is skipped.
const appConfig = new URL("../../../../platform.config.json", import.meta.url);
test("the app's platform.config.json is valid", { skip: !existsSync(appConfig) && "no app around this copy" }, () => {
  const raw = JSON.parse(readFileSync(appConfig, "utf8"));
  assert.equal(typeof parseConfig(raw).name, "string");
});
