// node --test (part of the root `pnpm test`).
import assert from "node:assert/strict";
import { test } from "node:test";
import { decide, profileChannel, profileEnv, touchesApp } from "../src/mobile-release.mjs";

const appPaths = ["apps/mobile/", "packages/shared/", "pnpm-lock\\.yaml$"];
const base = { appPaths, runtimeVersion: "abc", runtimeBuilds: [] };
const build = (createdAt, status = "FINISHED") => ({ id: createdAt, appBuildVersion: "9", status, createdAt });

test("touchesApp anchors each fragment at the start of the path", () => {
  assert.equal(touchesApp(["apps/api/src/index.ts"], appPaths), false);
  assert.equal(touchesApp(["apps/mobile/src/app/index.tsx"], appPaths), true);
  assert.equal(touchesApp(["pnpm-lock.yaml"], appPaths), true);
});

test("skip when nothing the app is made from changed; unknown changes count", () => {
  assert.equal(decide({ ...base, changed: ["apps/api/src/index.ts"] }).action, "skip");
  assert.equal(decide({ ...base, changed: null }).action, "awaiting-approval");
});

test("update when a live build has the runtime version", () => {
  assert.equal(decide({ ...base, changed: null, runtimeBuilds: [build("2026-12-01T00:00:00Z")] }).action, "update");
  assert.equal(decide({ ...base, changed: null, runtimeBuilds: [build("2026-12-05T14:00:00Z", "IN_PROGRESS")] }).action, "update");
  assert.equal(decide({ ...base, changed: null, runtimeBuilds: [build("2026-12-05T14:00:00Z", "ERRORED")] }).action, "awaiting-approval");
});

test("a native change never builds by itself: it waits for approval, then builds", () => {
  const waiting = decide({ ...base, changed: ["apps/mobile/app.json"] });
  assert.equal(waiting.action, "awaiting-approval");
  assert.match(waiting.why, /build=true/);
  assert.equal(decide({ ...base, changed: null, approved: true }).action, "build");
  // Approval does not force a build when one already has the runtime: the update goes out instead.
  assert.equal(decide({ ...base, changed: null, approved: true, runtimeBuilds: [build("2026-12-01T00:00:00Z")] }).action, "update");
});

test("profile env and channel follow extends", () => {
  const eas = { build: { base: { env: { A: "1", B: "1" }, channel: "beta" }, testflight: { extends: "base", env: { B: "2" } } } };
  assert.deepEqual(profileEnv(eas, "testflight"), { A: "1", B: "2" });
  assert.equal(profileChannel(eas, "testflight"), "beta");
  assert.equal(profileChannel({ build: { x: {} } }, "x"), undefined);
  assert.throws(() => profileEnv(eas, "nope"), /no build profile/);
});
