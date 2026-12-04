#!/usr/bin/env node
// platform-vendor: the app's read-only copy of the platform at platform/.
//
//   platform-vendor update [--ref <tag|branch|sha>] [--from <git url or local path>] [--root <app root>]
//       replaces platform/ with packages/, tsconfig.base.json and eslint.config.base.mjs of the
//       platform repo at that ref (default: the default branch of https://github.com/gristleism/personal-platform,
//       or $PLATFORM_REPO), then writes PLATFORM_VERSION and MANIFEST.sha256. Run `pnpm install` after.
//   platform-vendor check    fails (exit 1) listing changed / added / missing files when platform/ differs
//                            from its manifest
//   platform-vendor status   prints the vendored ref and commit, and whether the copy is intact
//
// The app root is --root, else $PLATFORM_ROOT, else the nearest directory above the current one with
// platform.config.json. Dependency-free: Node and git only.
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { findRoot } from "../src/config.mjs";
import { checkReport, DEFAULT_SOURCE, parseVersion, update, VendorError, VENDOR_DIR, VERSION_FILE } from "../src/vendor.mjs";

const USAGE = "usage: platform-vendor update [--ref <tag|branch|sha>] [--from <url|path>] [--root <dir>] | check [--root <dir>] | status [--root <dir>]";

function main(argv) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: { ref: { type: "string" }, from: { type: "string" }, root: { type: "string" }, help: { type: "boolean", short: "h" } },
  });
  const cmd = positionals[0];
  if (values.help || !cmd) {
    console.log(USAGE);
    return values.help ? 0 : 2;
  }
  const appRoot = values.root ? resolve(values.root) : findRoot();
  switch (cmd) {
    case "update": {
      const source = values.from ?? process.env.PLATFORM_REPO ?? DEFAULT_SOURCE;
      const r = update({ appRoot, source, ref: values.ref, log: (m) => console.log(`platform-vendor: ${m}`) });
      console.log(`platform-vendor: ${VENDOR_DIR}/ is now ${r.ref} (${r.commit.slice(0, 12)}), ${r.files} files. Run \`pnpm install\`.`);
      return 0;
    }
    case "check": {
      const report = checkReport(appRoot);
      if (!report) {
        console.log(`platform-vendor check: ${VENDOR_DIR}/ matches its manifest (${versionLine(appRoot)})`);
        return 0;
      }
      console.error(report.join("\n"));
      return 1;
    }
    case "status": {
      console.log(versionLine(appRoot));
      const report = checkReport(appRoot);
      console.log(report ? `modified: ${report.filter((l) => l.startsWith("  ")).length} file(s) differ from the manifest (run platform-vendor check)` : "intact: matches MANIFEST.sha256");
      return report ? 1 : 0;
    }
    default:
      console.error(USAGE);
      return 2;
  }
}

function versionLine(appRoot) {
  const file = join(appRoot, VENDOR_DIR, VERSION_FILE);
  if (!existsSync(file)) return `${VENDOR_DIR}/${VERSION_FILE} missing`;
  const v = parseVersion(readFileSync(file, "utf8"));
  return `platform ${v.ref ?? "?"} (${v.commit ?? "?"}) from ${v.source ?? "?"}`;
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (e) {
  if (!(e instanceof VendorError) && !(e instanceof Error && /not found above/.test(e.message))) throw e;
  console.error(`platform-vendor: ${e.message}`);
  process.exitCode = 1;
}
