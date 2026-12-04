// node --test platform/packages/tooling/test/*.test.mjs (part of the root `pnpm test`).
import assert from "node:assert/strict";
import { test } from "node:test";
import { healSha, reportBody, verdict } from "../src/deploy-status.mjs";

const A = "a".repeat(40);
const B = "b".repeat(40);
const done = (conclusion, sha = A) => ({ status: "completed", conclusion, sha, url: `https://gh/run/${conclusion}` });

test("ok when staging serves main", () => {
  assert.equal(verdict({ mainSha: A, mainAgeMin: 90, ci: done("success"), deploy: done("success"), stagingSha: A }).state, "ok");
});

test("CI failure on main's head is reported even when staging is unreachable", () => {
  const v = verdict({ mainSha: A, mainAgeMin: 5, ci: done("failure"), deploy: done("success", B), stagingSha: null });
  assert.deepEqual([v.state, v.ok], ["ci_failed", false]);
  assert.match(v.line, /not deployed/);
});

test("a failed deploy of main's head", () => {
  const v = verdict({ mainSha: A, mainAgeMin: 5, ci: done("success"), deploy: done("failure"), stagingSha: B });
  assert.deepEqual([v.state, v.ok], ["deploy_failed", false]);
});

test("drift: pending inside the grace period or while a run is going, a problem after", () => {
  const base = { mainSha: A, ci: done("success"), deploy: done("success", B), stagingSha: B };
  assert.equal(verdict({ ...base, mainAgeMin: 10 }).state, "pending");
  assert.equal(verdict({ ...base, mainAgeMin: 60, deploy: { status: "in_progress", conclusion: null, sha: A, url: "u" } }).state, "pending");
  const v = verdict({ ...base, mainAgeMin: 60 });
  assert.deepEqual([v.state, v.ok], ["drift", false]);
  assert.match(v.line, /no deploy run for main's head/);
  assert.match(verdict({ ...base, mainAgeMin: 60, deploy: done("cancelled") }).line, /last deploy cancelled/);
});

test("unknown without main or staging", () => {
  assert.equal(verdict({ mainSha: null, mainAgeMin: 0, ci: null, deploy: null, stagingSha: A }).ok, null);
  assert.match(verdict({ mainSha: A, mainAgeMin: 0, ci: done("success"), deploy: done("success"), stagingSha: null }).line, /deploy of main aaaaaaa: success/);
});

test("report body is a valid POST /v1/errors request", () => {
  const status = { mainSha: A, stagingSha: B, ci: done("failure"), deploy: null };
  const body = reportBody(status, verdict({ ...status, mainAgeMin: 1 }), { name: "CI", conclusion: "failure", url: "https://gh/run/1" });
  assert.equal(body.errors.length, 1);
  assert.match(body.errors[0].message, /^\[deploy\] ci_failed: .* \(CI failure https:\/\/gh\/run\/1\)$/);
  assert.equal(body.errors[0].detail.kind, "deploy_status");
});

test("heal: only when CI passed on main's head and no deploy ran for it", () => {
  const base = { mainSha: A, mainAgeMin: 60, ci: done("success"), deploy: done("success", B), stagingSha: B };
  const heal = (s) => healSha(s, verdict(s));
  assert.equal(heal(base), A);
  assert.equal(heal({ ...base, deploy: null }), A);
  assert.equal(heal({ ...base, deploy: done("cancelled") }), A);
  // Inside the grace period, CI not green on the head, a deploy that ran or failed: leave it.
  assert.equal(heal({ ...base, mainAgeMin: 5 }), null);
  assert.equal(heal({ ...base, ci: done("success", B) }), null);
  assert.equal(heal({ ...base, ci: done("failure") }), null);
  assert.equal(heal({ ...base, deploy: done("failure") }), null);
  assert.equal(heal({ ...base, deploy: done("success") }), null);
  assert.equal(heal({ ...base, stagingSha: A }), null);
});
