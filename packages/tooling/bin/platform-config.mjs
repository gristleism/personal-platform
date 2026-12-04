#!/usr/bin/env node
// platform-config env            shell `export PC_...='...'` lines for the bash tools (use with eval)
// platform-config get a.b.c      one value (JSON for objects and arrays)
// platform-config check          validate platform.config.json
import { loadConfigOrExit, shellQuote, shellVars } from "../src/config.mjs";

const [cmd = "check", key] = process.argv.slice(2);
const { root, config } = loadConfigOrExit("platform-config");
if (cmd === "env") {
  for (const [k, v] of Object.entries(shellVars(config, root))) console.log(`export ${k}=${shellQuote(v)}`);
} else if (cmd === "get" && key) {
  const v = key.split(".").reduce((o, p) => o?.[p], config);
  if (v === undefined) process.exit(1);
  console.log(typeof v === "object" ? JSON.stringify(v) : v);
} else if (cmd === "check") {
  console.log(`platform.config.json ok (${config.name}) at ${root}`);
} else {
  console.error("usage: platform-config env | get <path> | check");
  process.exit(2);
}
