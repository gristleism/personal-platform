#!/usr/bin/env node
// Contract smoke test against a deployed API (staging by default): the generic
// part of an app's staging check.
//
//   <API token var>=... staging-check
//   pnpm verify --only staging        (same thing, through verify)
//
// Generic checks (platform.config.json stagingCheck.checks, default all three):
//   health     GET /health answers {ok: true, version}
//   telemetry  POST /v1/telemetry, then read it back from /v1/telemetry/summary
//   errors     GET /v1/errors answers {errors: [], crons: []} (404 = not deployed, a warning)
// The app's own checks live in the module named by stagingCheck.hook:
//   export default async function (ctx) { ... }
// where ctx = { base, call(method, path, body), parseWith(check, zodSchema, response),
//   fail(check, message), step(check, async fn), z } (z is zod). The hook runs first; it
//   reports a failed check with ctx.fail and logs "ok   name: ..." / "WARN name: ..." lines.
// A hook that imports TypeScript needs a TypeScript-aware runner, which is why
// stagingCheck.command may be e.g. `pnpm --filter @app/worker exec tsx <this file>`.
//
// Behind an HTTPS proxy (cloud sessions) run with NODE_USE_ENV_PROXY=1 (Node >= 22.21);
// verify and heartbeat do this.
// Env: the API URL variable (env.apiUrl, default staging.url) and the API token
// variable (env.apiToken; required; "proxy" sends no header, for cloud sessions
// where the proxy injects the token).
// Exit 1 with one line per failed check (lines start with "FAIL "). The token is never printed.
import { pathToFileURL } from "node:url";
import { join } from "node:path";
import { z } from "zod";
import { loadConfigOrExit } from "../src/config.mjs";

const { root, config } = loadConfigOrExit("staging-check");
const sc = config.stagingCheck ?? { checks: ["health", "telemetry", "errors"] };
const base = (process.env[config.env.apiUrl] ?? config.staging.url).replace(/\/+$/, "");
const token = process.env[config.env.apiToken];
if (!token) {
  console.error(`staging-check: set ${config.env.apiToken} (or ${config.env.apiToken}=proxy inside a cloud session)`);
  process.exit(1);
}
const headers = token === "proxy" ? {} : { Authorization: `Bearer ${token}` };

const failures = [];
const fail = (check, msg) => {
  failures.push(`FAIL ${check}: ${msg}`);
  return null;
};

async function call(method, path, body) {
  const res = await fetch(base + path, {
    method,
    headers: { ...headers, ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(30_000),
  });
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    /* not json */
  }
  return { status: res.status, json, text };
}

function parseWith(check, schema, r) {
  if (r.status < 200 || r.status >= 300) return fail(check, `HTTP ${r.status} ${r.text.slice(0, 120)}`);
  const p = schema.safeParse(r.json);
  if (!p.success) {
    const issues = p.error.issues.slice(0, 10).map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`);
    const more = p.error.issues.length > 10 ? `; +${p.error.issues.length - 10} more` : "";
    return fail(check, `schema mismatch: ${issues.join("; ")}${more}`);
  }
  return p.data;
}

async function step(check, fn) {
  try {
    await fn();
  } catch (err) {
    fail(check, `request error: ${err instanceof Error ? err.message : String(err)}`);
  }
}

// Mirrors TelemetrySummary in the API (apps/api/src/schemas.ts in Better Everyday).
const TelemetrySummary = z.object({
  name: z.string(),
  sinceMinutes: z.number(),
  count: z.number(),
  avg: z.number().nullable(),
  p50: z.number().nullable(),
  p95: z.number().nullable(),
});

if (sc.hook) {
  const mod = await import(pathToFileURL(join(root, sc.hook)).href);
  await mod.default({ base, call, parseWith, fail, step, z });
}

if (sc.checks.includes("health")) {
  await step("health", async () => {
    const r = await call("GET", "/health");
    if (r.status !== 200 || r.json?.ok !== true) return fail("health", `HTTP ${r.status} ${r.text.slice(0, 120)}`);
    console.log(`ok   health: version ${String(r.json.version ?? "?").slice(0, 7)}`);
  });
}

if (sc.checks.includes("telemetry")) {
  await step("telemetry", async () => {
    const name = `staging_check_${Date.now().toString(36)}`.slice(0, 64);
    const value = 42;
    const post = await call("POST", "/v1/telemetry", { events: [{ name, value, tags: { source: "staging-check" } }] });
    if (post.status !== 202) return fail("telemetry", `POST returned HTTP ${post.status} ${post.text.slice(0, 120)}`);
    const sum = parseWith("telemetry", TelemetrySummary, await call("GET", `/v1/telemetry/summary?name=${name}&sinceMinutes=5`));
    if (!sum) return;
    if (sum.count !== 1 || sum.p50 !== value) fail("telemetry", `read back count=${sum.count} p50=${sum.p50}, expected count=1 p50=${value}`);
    else console.log(`ok   telemetry: wrote and read back ${name}`);
  });
}

if (sc.checks.includes("errors")) {
  await step("errors", async () => {
    const r = await call("GET", "/v1/errors?sinceMinutes=5&limit=1");
    if (r.status === 404) return console.log("WARN errors: route not deployed yet");
    const body = parseWith("errors", z.object({ errors: z.array(z.unknown()), crons: z.array(z.unknown()) }), r);
    if (body) console.log(`ok   errors: ${body.crons.length} cron heartbeat(s) reported`);
  });
}

if (failures.length) {
  for (const f of failures) console.error(f);
  console.error(`staging-check: ${failures.length} check(s) failed against ${base}`);
  process.exit(1);
}
console.log(`staging-check: all checks passed against ${base}`);
