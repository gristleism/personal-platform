// node --test (part of the root `pnpm test`).
import assert from "node:assert/strict";
import { test } from "node:test";
import { decide, localDay, profileChannel, profileEnv, touchesApp } from "../src/mobile-release.mjs";

const appPaths = ["apps/mobile/", "packages/shared/", "pnpm-lock\\.yaml$"];
const now = new Date("2026-12-05T15:00:00Z"); // 10:00 in New York
const base = { appPaths, runtimeVersion: "abc", runtimeBuilds: [], profileBuilds: [], now, timeZone: "America/New_York", maxBuildsPerDay: 3 };
const build = (createdAt, status = "FINISHED") => ({ id: createdAt, appBuildVersion: "9", status, createdAt });

test("touchesApp anchors each fragment at the start of the path", () => {
  assert.equal(touchesApp(["apps/api/src/index.ts"], appPaths), false);
  assert.equal(touchesApp(["apps/mobile/src/app/index.tsx"], appPaths), true);
  assert.equal(touchesApp(["pnpm-lock.yaml"], appPaths), true);
});

test("skip when nothing the app is made from changed; unknown changes count", () => {
  assert.equal(decide({ ...base, changed: ["apps/api/src/index.ts"] }).action, "skip");
  assert.equal(decide({ ...base, changed: null }).action, "build");
});

test("update when a live build has the runtime version", () => {
  assert.equal(decide({ ...base, changed: null, runtimeBuilds: [build("2026-12-01T00:00:00Z")] }).action, "update");
  assert.equal(decide({ ...base, changed: null, runtimeBuilds: [build("2026-12-05T14:00:00Z", "IN_PROGRESS")] }).action, "update");
  assert.equal(decide({ ...base, changed: null, runtimeBuilds: [build("2026-12-05T14:00:00Z", "ERRORED")] }).action, "build");
});

test("the daily cap counts today's live builds in the configured time zone", () => {
  const today = ["2026-12-05T06:00:00Z", "2026-12-05T12:00:00Z", "2026-12-05T14:00:00Z"].map((t) => build(t));
  assert.equal(decide({ ...base, changed: null, profileBuilds: today }).action, "capped");
  // 04:00Z is still Dec 4 in New York; a cancelled one does not count.
  const mixed = [build("2026-12-05T04:00:00Z"), build("2026-12-05T12:00:00Z"), build("2026-12-05T13:00:00Z", "CANCELED")];
  assert.equal(decide({ ...base, changed: null, profileBuilds: mixed }).action, "build");
  assert.equal(localDay(new Date("2026-12-05T04:00:00Z"), "America/New_York"), "2026-12-04");
});

test("profile env and channel follow extends", () => {
  const eas = { build: { base: { env: { A: "1", B: "1" }, channel: "beta" }, testflight: { extends: "base", env: { B: "2" } } } };
  assert.deepEqual(profileEnv(eas, "testflight"), { A: "1", B: "2" });
  assert.equal(profileChannel(eas, "testflight"), "beta");
  assert.equal(profileChannel({ build: { x: {} } }, "x"), undefined);
  assert.throws(() => profileEnv(eas, "nope"), /no build profile/);
});
