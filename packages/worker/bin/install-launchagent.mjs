#!/usr/bin/env node
// Writes ~/Library/LaunchAgents/<label>.plist that keeps an app's job worker running
// (KeepAlive, logs in --log-dir), or prints it with --print. See packages/worker/README.md.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { USAGE, loadCommands, parseArgs, renderPlist } from "../src/launchagent.mjs";

let opts;
try {
  opts = parseArgs(process.argv.slice(2));
} catch (err) {
  console.error(`install-launchagent: ${err.message}\n\n${USAGE}`);
  process.exit(2);
}
if (opts.help) {
  console.log(USAGE);
  process.exit(0);
}
const plist = renderPlist(opts);
if (opts.print) {
  process.stdout.write(plist);
  process.exit(0);
}
mkdirSync(dirname(opts.plistPath), { recursive: true });
mkdirSync(opts.logDir, { recursive: true });
writeFileSync(opts.plistPath, plist);
console.log(`install-launchagent: wrote ${opts.plistPath}\nLoad it with:\n  ${loadCommands(opts).join("\n  ")}`);
