#!/usr/bin/env node
// Fails when two D1 migrations share a number or the sequence has a gap.
// Two threads each wrote a 0005 migration within minutes on 2026-12-02.
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { loadConfigOrExit } from "../src/config.mjs";

const { root, config } = loadConfigOrExit("check-migrations");
if (!config.migrations) {
  console.log("check-migrations: no migrations configured, nothing to check");
  process.exit(0);
}
const dir = join(root, config.migrations.dir);
const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
const problems = [];
const seen = new Map();
for (const f of files) {
  const m = /^(\d{4})_[a-z0-9_]+\.sql$/.exec(f);
  if (!m) {
    problems.push(`${f}: name must look like 0007_what_it_does.sql`);
    continue;
  }
  const n = Number(m[1]);
  if (seen.has(n)) problems.push(`${f} and ${seen.get(n)} share number ${m[1]}; renumber the one that is not on main yet`);
  seen.set(n, f);
}
const numbers = [...seen.keys()].sort((a, b) => a - b);
numbers.forEach((n, i) => {
  if (n !== i + 1) problems.push(`gap or bad start: expected ${String(i + 1).padStart(4, "0")}, found ${String(n).padStart(4, "0")}`);
});
if (problems.length) {
  console.error(`check-migrations: FAIL\n- ${[...new Set(problems)].join("\n- ")}`);
  process.exit(1);
}
console.log(`check-migrations: ${files.length} migrations, next free number ${String(numbers.length + 1).padStart(4, "0")}`);
