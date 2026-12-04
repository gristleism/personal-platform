// platform-vendor: update from a local git repo, then check / status.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { buildManifest, checkReport, diffAgainstManifest, parseManifest, parseVersion, update } from "../src/vendor.mjs";

const BIN = fileURLToPath(new URL("../bin/vendor.mjs", import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), "vendor-test-"));
after(() => rmSync(tmp, { recursive: true, force: true }));

function git(cwd, ...args) {
  const r = spawnSync("git", args, {
    cwd,
    encoding: "utf8",
    env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" },
  });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
}

function write(file, text) {
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, text);
}

/** A tiny platform repo: v1 tagged, then a second commit on main. */
function makePlatformRepo() {
  const repo = join(tmp, "platform-repo");
  mkdirSync(repo);
  git(repo, "init", "-q", "-b", "main");
  write(join(repo, "packages/api/src/index.ts"), "export const v = 1;\n");
  write(join(repo, "packages/tooling/bin/x.sh"), "#!/bin/sh\necho hi\n");
  chmodSync(join(repo, "packages/tooling/bin/x.sh"), 0o755);
  write(join(repo, "tsconfig.base.json"), "{}\n");
  write(join(repo, "eslint.config.base.mjs"), "export default () => [];\n");
  write(join(repo, "template/README.md"), "not vendored\n");
  write(join(repo, "README.md"), "not vendored\n");
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "one");
  git(repo, "tag", "v1.0.0");
  const v1 = git(repo, "rev-parse", "HEAD");
  write(join(repo, "packages/api/src/index.ts"), "export const v = 2;\n");
  git(repo, "commit", "-q", "-am", "two");
  const v2 = git(repo, "rev-parse", "HEAD");
  return { repo, v1, v2 };
}

const { repo, v1, v2 } = makePlatformRepo();

function makeApp(name) {
  const app = join(tmp, name);
  mkdirSync(app);
  writeFileSync(join(app, "platform.config.json"), "{}\n");
  return app;
}

test("update vendors exactly the platform paths at a tag, with version and manifest", () => {
  const app = makeApp("app-tag");
  const r = update({ appRoot: app, source: repo, ref: "v1.0.0" });
  assert.equal(r.commit, v1);
  const p = join(app, "platform");
  assert.equal(readFileSync(join(p, "packages/api/src/index.ts"), "utf8"), "export const v = 1;\n");
  assert.ok(existsSync(join(p, "tsconfig.base.json")));
  assert.ok(existsSync(join(p, "eslint.config.base.mjs")));
  assert.ok(!existsSync(join(p, "template")));
  assert.ok(!existsSync(join(p, "README.md")));
  assert.ok(!existsSync(join(p, ".git")));
  assert.ok(statSync(join(p, "packages/tooling/bin/x.sh")).mode & 0o100, "bins stay executable");
  assert.deepEqual(parseVersion(readFileSync(join(p, "PLATFORM_VERSION"), "utf8")), { ref: "v1.0.0", commit: v1, source: "local checkout" });
  const manifest = parseManifest(readFileSync(join(p, "MANIFEST.sha256"), "utf8"));
  assert.deepEqual([...manifest.keys()], [
    "PLATFORM_VERSION",
    "eslint.config.base.mjs",
    "packages/api/src/index.ts",
    "packages/tooling/bin/x.sh",
    "tsconfig.base.json",
  ]);
  assert.equal(checkReport(app), null);
});

test("update by branch, by sha and by default HEAD; replaces the old copy but keeps node_modules", () => {
  const app = makeApp("app-refs");
  update({ appRoot: app, source: repo, ref: v1 });
  const p = join(app, "platform");
  write(join(p, "packages/api/node_modules/dep/index.js"), "installed\n");
  write(join(p, "packages/api/stale.ts"), "left from an older version\n");
  assert.equal(update({ appRoot: app, source: repo, ref: "main" }).commit, v2);
  assert.equal(readFileSync(join(p, "packages/api/src/index.ts"), "utf8"), "export const v = 2;\n");
  assert.ok(!existsSync(join(p, "packages/api/stale.ts")), "files gone from the platform are removed");
  assert.ok(existsSync(join(p, "packages/api/node_modules/dep/index.js")), "installs are kept");
  assert.equal(checkReport(app), null, "node_modules is not part of the check");
  assert.equal(update({ appRoot: app, source: repo }).commit, v2);
  assert.equal(update({ appRoot: app, source: repo, ref: v1.slice(0, 10) }).commit, v1);
});

test("check lists changed, added and missing files and says to change the platform repo", () => {
  const app = makeApp("app-edit");
  update({ appRoot: app, source: repo, ref: "v1.0.0" });
  const p = join(app, "platform");
  writeFileSync(join(p, "packages/api/src/index.ts"), "export const v = 99;\n");
  writeFileSync(join(p, "packages/api/src/extra.ts"), "\n");
  rmSync(join(p, "tsconfig.base.json"));
  assert.deepEqual(diffAgainstManifest(p), {
    changed: ["packages/api/src/index.ts"],
    added: ["packages/api/src/extra.ts"],
    missing: ["tsconfig.base.json"],
  });
  const r = spawnSync(process.execPath, [BIN, "check", "--root", app], { encoding: "utf8" });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /changed: platform\/packages\/api\/src\/index\.ts/);
  assert.match(r.stderr, /added: platform\/packages\/api\/src\/extra\.ts/);
  assert.match(r.stderr, /missing: platform\/tsconfig\.base\.json/);
  assert.match(r.stderr, /change the platform repo/);
});

test("editing PLATFORM_VERSION is caught too", () => {
  const app = makeApp("app-version");
  update({ appRoot: app, source: repo, ref: "v1.0.0" });
  writeFileSync(join(app, "platform/PLATFORM_VERSION"), "ref=v9\n");
  assert.match(checkReport(app).join("\n"), /changed: platform\/PLATFORM_VERSION/);
});

test("CLI update, status and check (root found from platform.config.json)", () => {
  const app = makeApp("app-cli");
  const run = (...args) => spawnSync(process.execPath, [BIN, ...args], { cwd: app, encoding: "utf8", env: { ...process.env, PLATFORM_ROOT: "" } });
  const u = run("update", "--from", repo, "--ref", "v1.0.0");
  assert.equal(u.status, 0, u.stderr);
  assert.match(u.stdout, /is now v1\.0\.0/);
  const s = run("status");
  assert.equal(s.status, 0, s.stderr);
  assert.match(s.stdout, new RegExp(`platform v1\\.0\\.0 \\(${v1}\\)`));
  assert.match(s.stdout, /intact/);
  assert.equal(run("check").status, 0);
  const bad = run("update", "--from", repo, "--ref", "no-such-ref");
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /platform-vendor: could not fetch no-such-ref from .*couldn.t find remote ref/);
  assert.equal(run("check").status, 0, "a failed update leaves the copy alone");
});

test("check without a vendored copy fails with how to make one", () => {
  const app = makeApp("app-none");
  assert.match(checkReport(app).join("\n"), /pnpm platform:update/);
  mkdirSync(join(app, "platform"));
  assert.throws(() => checkReport(app), /MANIFEST\.sha256 is missing/);
});

test("manifest is sha256sum-compatible", () => {
  const d = join(tmp, "plain");
  write(join(d, "b.txt"), "b\n");
  write(join(d, "a/c.txt"), "c\n");
  const m = buildManifest(d);
  assert.equal(m, "a3a5e715f0cc574a73c3f9bebb6bc24f32ffd5b67b387244c2c909da779a1478  a/c.txt\n0263829989b6fd954f72baaf2fc64bc2e2f01d692d4de72986ea808f6e99813f  b.txt\n");
});
