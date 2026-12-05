// What a merge to main sends to the phone (iOS, Expo):
//
//   - nothing, when the change touches none of ci.appPaths;
//   - an EAS Update (over the air) on the channel, when a store build already
//     exists for the app's current runtime version (with the "fingerprint"
//     runtime policy that means: no native code or config changed);
//   - otherwise a store build of ios.easProfile with --auto-submit (TestFlight),
//     at most ios.release.maxBuildsPerDay per local day (manual builds count).
//
//   platform-mobile-release [--since <sha>] [--dry-run] [--message <text>]
//
// --since: the commit main was at before (CI's github.event.before); without
// it the change always counts. --dry-run prints the decision and starts
// nothing. Needs EXPO_TOKEN (an Expo access token) unless --dry-run; without
// one it skips with a notice, like the Deploy workflow without Cloudflare
// secrets. Runs from anywhere in the repo after `pnpm install` (the runtime
// version is resolved with the app's own expo-updates). The Expo CLI is
// `npx --yes eas-cli@latest` unless EAS_CLI names another command.
//
// Exit: 0 released or nothing to do, 1 a step failed or the daily build cap
// was reached (so the run shows red), 2 bad config or arguments.
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { join } from "node:path";

const LIVE = (b) => !["errored", "canceled", "cancelled"].includes(String(b.status ?? "").toLowerCase());

/** YYYY-MM-DD of `date` in `timeZone`. */
export function localDay(date, timeZone) {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
}

/** True when a changed file matches one of the ERE fragments of ci.appPaths (joined like ci-plan does). */
export function touchesApp(files, appPaths) {
  const re = new RegExp(`^(${appPaths.join("|")})`);
  return files.some((f) => re.test(f));
}

/**
 * Pure decision. `changed`: list of changed files, or null when unknown (counts
 * as changed). `runtimeBuilds`: builds of the profile for the current runtime
 * version. `profileBuilds`: recent builds of the profile (for the daily cap).
 * Returns {action: "skip" | "update" | "build" | "capped", why}.
 */
export function decide({ changed, appPaths, runtimeVersion, runtimeBuilds, profileBuilds, now, timeZone, maxBuildsPerDay }) {
  if (changed && !touchesApp(changed, appPaths)) {
    return { action: "skip", why: "no app, shared or lockfile change since the last release" };
  }
  const existing = runtimeBuilds.filter(LIVE);
  if (existing.length > 0) {
    const b = existing[0];
    return { action: "update", why: `build ${b.appBuildVersion ?? b.id} (${String(b.status).toLowerCase()}) already has runtime ${runtimeVersion}` };
  }
  const today = localDay(now, timeZone);
  const todays = profileBuilds.filter((b) => LIVE(b) && b.createdAt && localDay(new Date(b.createdAt), timeZone) === today);
  if (todays.length >= maxBuildsPerDay) {
    return {
      action: "capped",
      why: `native change (runtime ${runtimeVersion} has no build) but ${todays.length} builds already started today (${timeZone}); the cap is ${maxBuildsPerDay}`,
    };
  }
  return { action: "build", why: `native change: no build has runtime ${runtimeVersion} (${todays.length} of ${maxBuildsPerDay} builds used today)` };
}

/** The env of an eas.json build profile, following "extends". */
export function profileEnv(easJson, profile) {
  const seen = new Set();
  const chain = [];
  for (let p = profile; p && !seen.has(p); p = easJson.build?.[p]?.extends) {
    seen.add(p);
    if (!easJson.build?.[p]) throw new Error(`eas.json has no build profile "${p}"`);
    chain.unshift(easJson.build[p]);
  }
  return Object.assign({}, ...chain.map((b) => b.env ?? {}));
}

/** The channel of an eas.json build profile, following "extends". */
export function profileChannel(easJson, profile) {
  const seen = new Set();
  for (let p = profile; p && !seen.has(p); p = easJson.build?.[p]?.extends) {
    seen.add(p);
    if (easJson.build?.[p]?.channel) return easJson.build[p].channel;
  }
  return undefined;
}

function parseArgs(argv) {
  const out = { since: null, dryRun: false, message: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--dry-run") out.dryRun = true;
    else if (a === "--since") out.since = argv[++i] || null;
    else if (a === "--message") out.message = argv[++i] || null;
    else throw new Error(`unknown argument ${a}`);
  }
  return out;
}

function summary(line) {
  console.log(`mobile-release: ${line}`);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${line}\n`);
}

function sh(cmd, args, opts = {}) {
  return execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], maxBuffer: 64 * 1024 * 1024, ...opts });
}

function changedFiles(root, since) {
  if (!since || /^0+$/.test(since)) return null;
  const git = (...a) => sh("git", ["-C", root, ...a], { stdio: ["ignore", "pipe", "ignore"] });
  try {
    try {
      git("cat-file", "-e", `${since}^{commit}`);
    } catch {
      git("fetch", "--quiet", "--depth=1", "origin", since);
    }
    return git("diff", "--name-only", since, "HEAD").split("\n").filter(Boolean);
  } catch {
    return null;
  }
}

function lastJson(text) {
  // eas-cli --json prints one JSON document on stdout; tolerate stray lines before it.
  const start = text.search(/^[[{]/m);
  return JSON.parse(start >= 0 ? text.slice(start) : text);
}

export function main(config, root, argv = process.argv.slice(2)) {
  let args;
  try {
    args = parseArgs(argv);
  } catch (e) {
    console.error(`mobile-release: ${e.message}`);
    return 2;
  }
  if (!config.ios) {
    console.error("mobile-release: platform.config.json has no ios section");
    return 2;
  }
  const { mobileDir, easProfile, release } = config.ios;
  const appDir = join(root, mobileDir);
  const easJson = JSON.parse(readFileSync(join(appDir, "eas.json"), "utf8"));
  const channel = release.channel ?? profileChannel(easJson, easProfile) ?? easProfile;
  const eas = (process.env.EAS_CLI ?? "npx --yes eas-cli@latest").split(" ");
  const run = (args2, opts) => sh(eas[0], [...eas.slice(1), ...args2], { cwd: appDir, ...opts });

  if (!process.env.EXPO_TOKEN && !args.dryRun) {
    summary("Skipped: no EXPO_TOKEN secret, so nothing was sent to the phone.");
    if (process.env.GITHUB_ACTIONS) console.log("::notice title=Mobile release skipped::EXPO_TOKEN is not configured.");
    return 0;
  }

  const changed = changedFiles(root, args.since);
  if (changed && !touchesApp(changed, config.ci.appPaths)) {
    summary(`Nothing to send: no app, shared or lockfile change since ${args.since.slice(0, 7)}.`);
    return 0;
  }

  let runtimeVersion;
  try {
    const out = sh("npx", ["expo-updates", "runtimeversion:resolve", "--platform", "ios"], { cwd: appDir });
    runtimeVersion = lastJson(out).runtimeVersion;
  } catch (e) {
    console.error(`mobile-release: could not resolve the runtime version (is expo-updates installed, with runtimeVersion in app.json?): ${e.message}`);
    return 1;
  }
  if (!runtimeVersion) {
    console.error("mobile-release: app.json has no runtimeVersion (use {\"policy\": \"fingerprint\"})");
    return 1;
  }

  const list = (extra) => lastJson(run(["build:list", "-p", "ios", "-e", easProfile, "--json", "--non-interactive", ...extra]));
  let runtimeBuilds, profileBuilds;
  try {
    runtimeBuilds = list(["--runtime-version", runtimeVersion, "--limit", "10"]);
    profileBuilds = list(["--limit", "50"]);
  } catch (e) {
    console.error(`mobile-release: could not list builds: ${e.message}`);
    return 1;
  }

  const d = decide({
    changed,
    appPaths: config.ci.appPaths,
    runtimeVersion,
    runtimeBuilds,
    profileBuilds,
    now: new Date(),
    timeZone: release.timeZone,
    maxBuildsPerDay: release.maxBuildsPerDay,
  });
  summary(`Decision: ${d.action} (${d.why}).`);
  if (args.dryRun || d.action === "skip") return 0;
  if (d.action === "capped") {
    if (process.env.GITHUB_ACTIONS) console.log(`::error title=Daily build cap reached::${d.why}`);
    return 1;
  }

  const sha = (process.env.RELEASE_SHA ?? process.env.GITHUB_SHA ?? "").slice(0, 7);
  const message = args.message ?? `${sh("git", ["-C", root, "log", "-1", "--format=%s"]).trim()}${sha ? ` (${sha})` : ""}`;
  try {
    if (d.action === "update") {
      const env = { ...process.env, ...profileEnv(easJson, easProfile) };
      run(
        ["update", "--channel", channel, "--platform", "ios", "--environment", release.environment, "--message", message, "--non-interactive"],
        { env, stdio: ["ignore", "inherit", "inherit"] },
      );
      summary(`Published an over-the-air update to channel "${channel}": ${message}`);
    } else {
      // EAS's capability sync sends Sign in with Apple settings Apple's API rejects; see build-ios-asc.sh.
      const env = { ...process.env, EXPO_NO_CAPABILITY_SYNC: process.env.EXPO_NO_CAPABILITY_SYNC ?? "1" };
      run(["build", "-p", "ios", "--profile", easProfile, "--auto-submit", "--non-interactive", "--no-wait", "--message", message], {
        env,
        stdio: ["ignore", "inherit", "inherit"],
      });
      summary(`Started a ${easProfile} build with auto-submit (TestFlight): ${message}`);
    }
  } catch (e) {
    console.error(`mobile-release: ${d.action} failed: ${e.message}`);
    return 1;
  }
  return 0;
}
