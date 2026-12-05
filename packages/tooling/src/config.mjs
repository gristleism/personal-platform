// Loads and validates platform.config.json (the one file that makes the
// tooling scripts specific to an app). See ../README.md for the schema.
// Dependency-free on purpose: see the note on the validator below.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

// A tiny declarative validator instead of zod: ci-plan, heartbeat and
// deploy-result run before (or without) `pnpm install`, so loading the config
// must not need any dependency. Spec nodes: str/num/bool(default), list(item, min),
// rec(item), oneOf(values, default), obj(fields, {optional}). A field is required
// unless its node has a default or is optional.
const NONE = Symbol("none");
const str = (def = NONE) => ({ t: "string", def });
const num = (def = NONE) => ({ t: "number", def });
const bool = (def = NONE) => ({ t: "boolean", def });
const list = (item, { min = 0, def = NONE } = {}) => ({ t: "array", item, min, def });
const rec = (item) => ({ t: "record", item, def: {} });
const oneOf = (values, def = NONE) => ({ t: "enum", values, def });
const obj = (fields, { optional = false, def = NONE } = {}) => ({ t: "object", fields, optional, def });
const opt = (node) => ({ ...node, optional: true });

function check(node, v, path, errs) {
  if (v === undefined) {
    if (node.def !== NONE) return typeof node.def === "object" && node.def !== null ? structuredClone(node.def) : node.def;
    if (node.t === "object" && !node.optional) v = {}; // all-default objects may be omitted
    else if (node.optional) return undefined;
    else {
      errs.push(`${path}: required`);
      return undefined;
    }
  }
  const bad = (want) => (errs.push(`${path}: expected ${want}, got ${Array.isArray(v) ? "array" : typeof v}`), undefined);
  switch (node.t) {
    case "string":
      return typeof v === "string" ? (v === "" ? (errs.push(`${path}: must not be empty`), undefined) : v) : bad("string");
    case "number":
      return typeof v === "number" && Number.isFinite(v) ? v : bad("number");
    case "boolean":
      return typeof v === "boolean" ? v : bad("boolean");
    case "enum":
      return node.values.includes(v) ? v : (errs.push(`${path}: must be one of ${node.values.join(", ")}`), undefined);
    case "array": {
      if (!Array.isArray(v)) return bad("array");
      if (v.length < node.min) errs.push(`${path}: needs at least ${node.min} item(s)`);
      return v.map((x, i) => check(node.item, x, `${path}[${i}]`, errs));
    }
    case "record": {
      if (typeof v !== "object" || v === null || Array.isArray(v)) return bad("object");
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, check(node.item, x, `${path}.${k}`, errs)]));
    }
    case "object": {
      if (typeof v !== "object" || v === null || Array.isArray(v)) return bad("object");
      for (const k of Object.keys(v)) if (!(k in node.fields)) errs.push(`${path ? `${path}.` : ""}${k}: unknown key`);
      const out = {};
      for (const [k, sub] of Object.entries(node.fields)) {
        const r = check(sub, v[k], `${path ? `${path}.` : ""}${k}`, errs);
        if (r !== undefined) out[k] = r;
      }
      return out;
    }
  }
}

const Step = obj({
  name: str(),
  cmd: str(),
  quick: bool(false), // part of `verify --quick`
  optIn: bool(false), // only with `verify --staging` (or --only)
  reuseBuild: bool(false), // gets SKIP_BUILD=1 once an earlier step built the web export
  env: rec(str("")),
  buildMarker: opt(str()), // a file whose existence after this step means it built the web export
});

export const SCHEMA = obj({
  name: str(),
  env: obj({
    apiUrl: str("API_URL"), // env var that overrides the API base URL
    apiToken: str("API_TOKEN"), // env var with the API token ("proxy" = the cloud proxy adds it)
  }),
  staging: obj({ url: str() }),
  api: obj({ authProbePath: str("/") }),
  github: obj({
    mainBranch: str("main"),
    ciWorkflow: str("ci.yml"),
    deployWorkflow: str("deploy.yml"),
    mergeQueue: obj({ label: str("merge-queue"), ttlSeconds: num(1500) }),
  }),
  ci: obj({
    runnerLabels: list(str(), { def: [] }), // documentation for workflows (YAML cannot read this file)
    defaultRunner: str("self-hosted"),
    fallbackRunner: str("none"), // "none" = never leave the self-hosted runners; "github" = GitHub-hosted after MERGE_RUNNER_FALLBACK_SECONDS
    appPaths: list(str(), { min: 1 }), // ERE fragments; a PR touching none of them skips the e2e job
  }),
  verify: obj({ outDir: str("verify-results"), steps: list(Step, { min: 1 }) }),
  migrations: obj({ dir: str() }, { optional: true }),
  deploy: obj({ graceMinutes: num(20) }),
  heartbeat: obj({
    checkName: str("Heartbeat"), // this workflow's own check, left out when judging main
    errorsSinceMinutes: num(120),
    ignoreErrorPattern: opt(str()), // jq regex for error messages that are not faults
    cron: obj({ expression: str(), label: str(), maxAgeMinutes: num(15) }, { optional: true }),
  }),
  stagingCheck: obj(
    {
      command: str(), // how to run the staging-check bin (e.g. through tsx when the hook is TypeScript-backed)
      requires: opt(str()), // file that must exist for heartbeat to run it (e.g. a tsx binary)
      hook: opt(str()), // module with `export default async (ctx) => {}` for the app's own checks
      checks: list(oneOf(["health", "telemetry", "errors"]), { def: ["health", "telemetry", "errors"] }),
    },
    { optional: true },
  ),
  cloudflare: obj(
    {
      apiDir: str(),
      wranglerConfig: str(),
      pnpmFilter: str(),
      d1: str(),
      r2: opt(str()),
      queue: opt(str()),
      ownerSecret: str("OWNER_SETUP_TOKEN"),
    },
    { optional: true },
  ),
  ios: obj(
    {
      mobileDir: str(),
      easProfile: str("testflight"),
      opItem: str(), // 1Password item reference (op://vault/item)
      opItemEnv: str("ASC_OP_ITEM"), // env var that overrides opItem
      keychainService: str(), // Keychain item with the read-only service-account token
      appleTeamId: str(),
      appleTeamType: str("COMPANY_OR_ORGANIZATION"),
      // platform-mobile-release: what a merge to main sends to the phone.
      release: obj({
        channel: opt(str()), // EAS Update channel; default = easProfile (set it as the profile's "channel" in eas.json)
        environment: str("production"), // EAS environment for `eas update --environment` (SDK 55+ requires one)
        // Ignored since store builds wait for approval (--build); kept so older configs still load.
        maxBuildsPerDay: opt(num()),
        timeZone: opt(str()),
      }),
    },
    { optional: true },
  ),
});

export const CONFIG_FILE = "platform.config.json";

/** Repo root: $PLATFORM_ROOT, else the nearest directory above cwd holding platform.config.json. */
export function findRoot(start = process.cwd()) {
  if (process.env.PLATFORM_ROOT) return resolve(process.env.PLATFORM_ROOT);
  let dir = resolve(start);
  for (;;) {
    if (existsSync(join(dir, CONFIG_FILE))) return dir;
    const up = dirname(dir);
    if (up === dir) throw new Error(`${CONFIG_FILE} not found above ${start} (set PLATFORM_ROOT)`);
    dir = up;
  }
}

export function parseConfig(raw, where = CONFIG_FILE) {
  const errs = [];
  const config = check(SCHEMA, raw, "", errs);
  if (errs.length) throw new Error(`invalid ${where}:\n${errs.map((e) => `  ${e.replace(/^\./, "") || "(root)"}`).join("\n")}`);
  return config;
}

/** {root, config}. Throws an Error with a readable message. */
export function loadConfig(start) {
  const root = findRoot(start);
  const file = join(root, CONFIG_FILE);
  let raw;
  try {
    raw = JSON.parse(readFileSync(file, "utf8"));
  } catch (e) {
    throw new Error(`cannot read ${file}: ${e.message}`);
  }
  return { root, config: parseConfig(raw, file) };
}

/** loadConfig for command line tools: prints the problem and exits 2. */
export function loadConfigOrExit(tool) {
  try {
    return loadConfig();
  } catch (e) {
    console.error(`${tool}: ${e.message}`);
    process.exit(2);
  }
}

const snake = (s) => s.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toUpperCase();

/** Flat PC_* variables for the shell scripts: heartbeat.cron.maxAgeMinutes -> PC_HEARTBEAT_CRON_MAX_AGE_MINUTES. */
export function shellVars(config, root) {
  const out = { PC_ROOT: root, PC_CI_APP_PATHS_REGEX: `^(${config.ci.appPaths.join("|")})` };
  const walk = (prefix, v) => {
    if (v === undefined || v === null) return;
    if (Array.isArray(v)) out[prefix] = JSON.stringify(v);
    else if (typeof v === "object") for (const [k, x] of Object.entries(v)) walk(`${prefix}_${snake(k)}`, x);
    else out[prefix] = typeof v === "boolean" ? (v ? "1" : "0") : String(v);
  };
  const { verify: _verify, ...rest } = config;
  walk("PC", rest);
  return out;
}

export const shellQuote = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
