// The vendored copy of the platform in an app (`<app>/platform/`): fetch it from the
// platform repo at a ref, write PLATFORM_VERSION and MANIFEST.sha256, and check that
// nobody edited it in place. No dependencies (runs before `pnpm install`): Node and git.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve, sep } from "node:path";

export const DEFAULT_SOURCE = "https://github.com/gristleism/personal-platform";
export const VENDOR_DIR = "platform";
export const VERSION_FILE = "PLATFORM_VERSION";
export const MANIFEST_FILE = "MANIFEST.sha256";
/** What an app gets from the platform repo, relative to the repo root. Nothing else is copied. */
export const VENDORED_PATHS = ["packages", "tsconfig.base.json", "eslint.config.base.mjs"];
/** Never part of the copy, never checked: installs and OS litter inside platform/. */
const IGNORED_NAMES = new Set(["node_modules", ".DS_Store"]);

export const EDIT_HINT =
  "platform/ is a vendored, read-only copy of the personal-platform repo. Do not edit it here: change the platform repo, " +
  "tag a release, then run `pnpm platform:update --ref <tag>` in this app.";

export class VendorError extends Error {}

/** Every file below `dir` (paths relative to `dir`, `/`-separated, sorted), skipping node_modules. */
export function listFiles(dir) {
  const out = [];
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (IGNORED_NAMES.has(e.name)) continue;
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.isFile()) out.push(relative(dir, p).split(sep).join("/"));
      else if (e.isSymbolicLink()) throw new VendorError(`${relative(dir, p)}: symlinks are not supported in the vendored copy`);
    }
  };
  walk(dir);
  return out.sort();
}

export const sha256File = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");

/** `<sha256>  <path>` per file (the `sha256sum` format, so `sha256sum -c MANIFEST.sha256` works in platform/). */
export function buildManifest(dir) {
  return listFiles(dir)
    .filter((f) => f !== MANIFEST_FILE)
    .map((f) => `${sha256File(join(dir, f))}  ${f}\n`)
    .join("");
}

export function parseManifest(text) {
  const map = new Map();
  for (const [i, line] of text.split("\n").entries()) {
    if (!line.trim()) continue;
    const m = /^([0-9a-f]{64}) [ *](.+)$/.exec(line);
    if (!m) throw new VendorError(`${MANIFEST_FILE} line ${i + 1} is not "<sha256>  <path>"`);
    map.set(m[2], m[1]);
  }
  return map;
}

/** Compares `dir` with its manifest: `{changed, added, missing}` (sorted paths). */
export function diffAgainstManifest(dir) {
  const manifestPath = join(dir, MANIFEST_FILE);
  if (!existsSync(manifestPath)) throw new VendorError(`${VENDOR_DIR}/${MANIFEST_FILE} is missing: run \`pnpm platform:update\` to vendor the platform`);
  const expected = parseManifest(readFileSync(manifestPath, "utf8"));
  const actual = listFiles(dir).filter((f) => f !== MANIFEST_FILE);
  const changed = [];
  const added = [];
  for (const f of actual) {
    const want = expected.get(f);
    if (want === undefined) added.push(f);
    else if (want !== sha256File(join(dir, f))) changed.push(f);
  }
  const present = new Set(actual);
  const missing = [...expected.keys()].filter((f) => !present.has(f)).sort();
  return { changed, added, missing };
}

export function parseVersion(text) {
  const out = {};
  for (const line of text.split("\n")) {
    const m = /^([a-z]+)=(.*)$/.exec(line.trim());
    if (m) out[m[1]] = m[2];
  }
  return out;
}

function git(args, opts = {}) {
  const r = spawnSync("git", args, { encoding: "utf8", ...opts, env: { ...process.env, GIT_TERMINAL_PROMPT: "0", ...opts.env } });
  if (r.error) throw new VendorError(`git ${args.join(" ")}: ${r.error.message}`);
  if (r.status !== 0) throw new VendorError(`git ${args.join(" ")} failed (exit ${r.status}): ${(r.stderr || r.stdout).trim().slice(-600)}`);
  return r.stdout.trim();
}

const isLocal = (source) => !/^[a-z][a-z0-9+.-]*:\/\//i.test(source) && !/^[^/]+@[^/]+:/.test(source);

/**
 * Fetches `ref` (tag, branch, full or abbreviated sha of a local repo, or HEAD) from
 * `source` (git URL or local path) into a fresh temp checkout, shallow.
 * Returns `{dir, commit, cleanup}`.
 */
export function fetchSource(source, ref = "HEAD") {
  const from = isLocal(source) ? resolve(source) : source;
  if (isLocal(source) && !existsSync(from)) throw new VendorError(`--from ${source}: no such directory`);
  const dir = mkdtempSync(join(tmpdir(), "platform-vendor-"));
  const cleanup = () => rmSync(dir, { recursive: true, force: true });
  try {
    git(["init", "-q", dir]);
    // A local abbreviated sha cannot be fetched by name; resolve it in the source repo first.
    let want = ref;
    if (isLocal(source) && /^[0-9a-f]{4,39}$/i.test(ref)) want = git(["-C", from, "rev-parse", "--verify", `${ref}^{commit}`]);
    try {
      git(["-C", dir, "fetch", "-q", "--depth", "1", from, want]);
    } catch (e) {
      // A tag that the server does not resolve by its short name.
      if (/^[0-9a-f]{40}$/i.test(want) || want === "HEAD" || want.startsWith("refs/"))
        throw new VendorError(`could not fetch ${ref} from ${source}: ${e.message.replace(/^.*?failed \(exit \d+\): /s, "")}`);
      try {
        git(["-C", dir, "fetch", "-q", "--depth", "1", from, `refs/tags/${want}`]);
      } catch {
        throw new VendorError(`could not fetch ${ref} from ${source}: ${e.message.replace(/^.*?failed \(exit \d+\): /s, "")}`);
      }
    }
    git(["-C", dir, "-c", "advice.detachedHead=false", "checkout", "-q", "FETCH_HEAD"]);
    const commit = git(["-C", dir, "rev-parse", "HEAD"]);
    return { dir, commit, cleanup };
  } catch (e) {
    cleanup();
    throw e;
  }
}

/** Removes everything in `dir` except node_modules directories (kept so a later `pnpm install` is quick). */
function clearKeepingInstalls(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name === "node_modules") continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) {
      clearKeepingInstalls(p);
      if (readdirSync(p).length === 0) rmSync(p, { recursive: true });
    } else rmSync(p, { force: true });
  }
}

/**
 * Replaces `<appRoot>/platform/` with the platform repo's vendored paths at `ref`
 * and writes PLATFORM_VERSION and MANIFEST.sha256. Returns `{ref, commit, files}`.
 */
export function update({ appRoot, source = DEFAULT_SOURCE, ref, log = () => {} }) {
  const label = ref ?? "HEAD";
  log(`Fetching ${label} from ${source}`);
  const fetched = fetchSource(source, label);
  try {
    for (const p of VENDORED_PATHS) {
      if (!existsSync(join(fetched.dir, p))) throw new VendorError(`${source} at ${label} has no ${p}: is it the personal-platform repo?`);
    }
    const target = join(appRoot, VENDOR_DIR);
    if (existsSync(target)) {
      if (!statSync(target).isDirectory()) throw new VendorError(`${target} is not a directory`);
      clearKeepingInstalls(target);
    }
    mkdirSync(target, { recursive: true });
    for (const p of VENDORED_PATHS) {
      cpSync(join(fetched.dir, p), join(target, p), {
        recursive: true,
        filter: (src) => !IGNORED_NAMES.has(src.split(sep).pop()),
      });
    }
    const shownSource = isLocal(source) ? "local checkout" : source;
    writeFileSync(join(target, VERSION_FILE), `ref=${label}\ncommit=${fetched.commit}\nsource=${shownSource}\n`);
    const manifest = buildManifest(target);
    writeFileSync(join(target, MANIFEST_FILE), manifest);
    return { ref: label, commit: fetched.commit, files: manifest.split("\n").filter(Boolean).length };
  } finally {
    fetched.cleanup();
  }
}

/** The check's report: null when the copy matches its manifest, else the lines to print. */
export function checkReport(appRoot) {
  const dir = join(appRoot, VENDOR_DIR);
  if (!existsSync(dir)) return [`${VENDOR_DIR}/ does not exist: run \`pnpm platform:update\` to vendor the platform`];
  const { changed, added, missing } = diffAgainstManifest(dir);
  if (!changed.length && !added.length && !missing.length) return null;
  const lines = ["platform-vendor check: the vendored platform differs from its manifest."];
  for (const [title, list] of [["changed", changed], ["added", added], ["missing", missing]]) {
    for (const f of list) lines.push(`  ${title}: ${VENDOR_DIR}/${f}`);
  }
  lines.push("", EDIT_HINT);
  return lines;
}
