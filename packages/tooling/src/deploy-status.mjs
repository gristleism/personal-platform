// Deploy result for threads (BACKLOG H13): did the last CI and staging deploy
// on main pass, and does staging serve main's head?
//
//   deploy-status                             human-readable lines
//   deploy-status --json     one JSON object
//   deploy-status --report   also POST a problem to the API
//                                             error log (GET /v1/errors)
//   deploy-status --heal     also start the staging deploy
//                                             when CI passed on main's head but
//                                             no deploy ran for it (heartbeat)
//
// Uses `gh api` REST only (no GraphQL, no `gh run`). Env: GITHUB_REPOSITORY
// (default: from the git remote), STAGING_URL (default staging.url in
// platform.config.json), and for --report API_URL (default STAGING_URL) plus the
// API token variable named by env.apiToken (device or service token; "proxy"
// inside a Claude cloud session, where the proxy adds it). --report without a
// token only prints. Workflow file names and the grace period are config too. TRIGGER_NAME / TRIGGER_URL / TRIGGER_SHA /
// TRIGGER_CONCLUSION describe the run that called it (deploy-result.yml).
//
// Exit: 0 ok or in progress, 1 a problem (CI failed, deploy failed or
// skipped, staging behind main), 2 could not tell.
import { execFileSync } from "node:child_process";

export const DRIFT_GRACE_MIN = 20;

/**
 * Pure verdict. `ci` / `deploy`: the newest run of each workflow on main
 * ({status, conclusion, sha, url}) or null; `stagingSha` null when /health did
 * not answer. Returns {state, ok, line}.
 */
export function verdict({ mainSha, mainAgeMin, ci, deploy, stagingSha }, graceMin = DRIFT_GRACE_MIN) {
  const short = (s) => (s ? s.slice(0, 7) : "?");
  if (!mainSha) return { state: "unknown", ok: null, line: "could not read the head of main from GitHub" };
  if (ci && ci.sha === mainSha && ci.status === "completed" && !["success", "skipped", "neutral"].includes(ci.conclusion)) {
    return { state: "ci_failed", ok: false, line: `CI ${ci.conclusion} on main ${short(mainSha)}, so staging was not deployed: ${ci.url}` };
  }
  if (deploy && deploy.sha === mainSha && deploy.status === "completed" && deploy.conclusion === "failure") {
    return { state: "deploy_failed", ok: false, line: `staging deploy of ${short(mainSha)} failed: ${deploy.url}` };
  }
  if (!stagingSha) {
    const d = deploy && deploy.sha === mainSha ? `; deploy of main ${short(mainSha)}: ${deploy.status === "completed" ? deploy.conclusion : deploy.status}` : "";
    return { state: "unknown", ok: null, line: `staging /health did not answer${d}` };
  }
  if (stagingSha === mainSha) return { state: "ok", ok: true, line: `staging serves main ${short(mainSha)}` };
  const running = [ci, deploy].some((r) => r && r.sha === mainSha && r.status !== "completed");
  if (running || mainAgeMin <= graceMin) {
    return { state: "pending", ok: true, line: `staging at ${short(stagingSha)}, main ${short(mainSha)} is ${mainAgeMin} min old (CI or deploy in progress)` };
  }
  const why =
    deploy && deploy.sha === mainSha
      ? `last deploy ${deploy.conclusion ?? deploy.status}: ${deploy.url}`
      : "no deploy run for main's head (CI skipped or not finished?)";
  return { state: "drift", ok: false, line: `staging serves ${short(stagingSha)} but main has been at ${short(mainSha)} for ${mainAgeMin} min; ${why}` };
}

/**
 * The commit to deploy when staging fell behind for no reason: CI passed on
 * main's head, the grace period is over, and no deploy ran for that head (or it
 * was cancelled). A failed deploy is never started again from here. Else null.
 */
export function healSha(status, v) {
  const { mainSha, ci, deploy } = status;
  if (v.state !== "drift" || !mainSha) return null;
  if (!(ci && ci.sha === mainSha && ci.status === "completed" && ci.conclusion === "success")) return null;
  if (deploy && deploy.sha === mainSha && !["cancelled", "skipped"].includes(deploy.conclusion)) return null;
  return mainSha;
}

function startStagingDeploy(config, repo, sha) {
  try {
    execFileSync("gh", ["api", "-X", "POST", `repos/${repo}/actions/workflows/${config.github.deployWorkflow}/dispatches`, "-f", `ref=${config.github.mainBranch}`, "-f", "inputs[target]=staging", "-f", `inputs[sha]=${sha}`], {
      stdio: ["ignore", "ignore", "pipe"],
      encoding: "utf8",
    });
    return true;
  } catch (e) {
    console.log(`heal: could not start the deploy: ${String(e.stderr || e.message).trim().slice(0, 300)}`);
    return false;
  }
}

const run = (r) => (r ? { status: r.status, conclusion: r.conclusion, sha: r.head_sha, url: r.html_url, createdAt: r.created_at } : null);

function gh(path) {
  try {
    return JSON.parse(execFileSync("gh", ["api", path], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 32 * 1024 * 1024 }));
  } catch {
    return null;
  }
}

function curl(args) {
  try {
    return execFileSync("curl", ["-sS", "--max-time", "15", ...args], { encoding: "utf8", stdio: ["pipe", "pipe", "ignore"] });
  } catch {
    return null;
  }
}

function repoName() {
  if (process.env.GITHUB_REPOSITORY) return process.env.GITHUB_REPOSITORY;
  const url = execFileSync("git", ["remote", "get-url", "origin"], { encoding: "utf8" }).trim();
  return url.replace(/^.*github\.com[:/]/, "").replace(/\.git$/, "");
}

export function collect(config) {
  const repo = repoName();
  const stagingUrl = (process.env.STAGING_URL || config.staging.url).replace(/\/+$/, "");
  const { mainBranch, ciWorkflow, deployWorkflow } = config.github;
  const head = gh(`repos/${repo}/commits/${mainBranch}`);
  const mainSha = head?.sha ?? null;
  const mainDate = head?.commit?.committer?.date ?? null;
  const mainAgeMin = mainDate ? Math.round((Date.now() - Date.parse(mainDate)) / 60_000) : 0;
  // No branch/event filter in the query: GitHub's filtered run listings were
  // over an hour behind on 2026-12-02 while the plain listing was current.
  const onMain = (path) => (gh(path)?.workflow_runs ?? []).filter((r) => r.head_branch === mainBranch);
  const ci = run(onMain(`repos/${repo}/actions/workflows/${ciWorkflow}/runs?per_page=50`).find((r) => r.event === "push"));
  const deploys = onMain(`repos/${repo}/actions/workflows/${deployWorkflow}/runs?per_page=30`);
  // The deploy for main's head if there is one, else the newest.
  const deploy = run(deploys.find((r) => r.head_sha === mainSha) ?? deploys[0]);
  let stagingSha = null;
  const health = curl([`${stagingUrl}/health`]);
  try {
    const h = JSON.parse(health ?? "");
    if (h.ok === true && typeof h.version === "string") stagingSha = h.version;
  } catch {
    /* unreachable */
  }
  return { repo, stagingUrl, mainSha, mainAgeMin, ci, deploy, stagingSha };
}

/** The error-log entry --report posts (source `app`, detail.kind `deploy_status`). */
export function reportBody(status, v, trigger = {}) {
  const t = trigger.name ? ` (${trigger.name} ${trigger.conclusion ?? ""} ${trigger.url ?? ""})`.replace(/\s+\)/, ")") : "";
  return {
    errors: [
      {
        message: `[deploy] ${v.state}: ${v.line}${t}`,
        detail: { kind: "deploy_status", state: v.state, mainSha: status.mainSha, stagingSha: status.stagingSha, ci: status.ci, deploy: status.deploy, trigger },
      },
    ],
  };
}

export function main(config, argv = process.argv.slice(2)) {
  const args = new Set(argv);
  const status = collect(config);
  const v = verdict(status, config.deploy.graceMinutes);
  const trigger = Object.fromEntries(
    [["name", "TRIGGER_NAME"], ["url", "TRIGGER_URL"], ["sha", "TRIGGER_SHA"], ["conclusion", "TRIGGER_CONCLUSION"]]
      .filter(([, k]) => process.env[k])
      .map(([n, k]) => [n, process.env[k]]),
  );
  // A failed trigger run is a problem even when the verdict for main's head is not (an older commit).
  const triggerFailed = trigger.conclusion === "failure";
  if (args.has("--json")) console.log(JSON.stringify({ ...status, verdict: v, trigger }));
  else {
    const fmt = (r) => (r ? `${r.status === "completed" ? r.conclusion : r.status} at ${r.sha?.slice(0, 7)} ${r.url}` : "none");
    console.log(`main:    ${status.mainSha?.slice(0, 7) ?? "?"} (${status.mainAgeMin} min old)`);
    console.log(`CI:      ${fmt(status.ci)}`);
    console.log(`deploy:  ${fmt(status.deploy)}`);
    console.log(`staging: ${status.stagingSha?.slice(0, 7) ?? "unreachable"} (${status.stagingUrl})`);
    console.log(`${v.ok === true ? "OK" : v.ok === false ? "PROBLEM" : "UNKNOWN"}: ${v.line}`);
  }
  if (args.has("--heal")) {
    const sha = healSha(status, v);
    if (sha && startStagingDeploy(config, status.repo, sha)) console.log(`heal: started the staging deploy of ${sha.slice(0, 7)} (CI passed, no deploy had run)`);
  }
  if (args.has("--report") && (v.ok === false || triggerFailed)) {
    const tokenEnv = config.env.apiToken;
    const token = process.env[tokenEnv];
    const apiUrl = (process.env.API_URL || status.stagingUrl).replace(/\/+$/, "");
    if (!token) console.log(`report: skipped (no ${tokenEnv})`);
    else {
      const body = JSON.stringify(reportBody(status, triggerFailed && v.ok !== false ? { ...v, state: `${trigger.name ?? "run"}_failed`.toLowerCase() } : v, trigger));
      const auth = token === "proxy" ? [] : ["-H", `Authorization: Bearer ${token}`];
      const code = curl(["-o", "/dev/null", "-w", "%{http_code}", "-X", "POST", "-H", "Content-Type: application/json", ...auth, "--data-binary", body, `${apiUrl}/v1/errors`]);
      console.log(`report: POST ${apiUrl}/v1/errors -> HTTP ${code ?? "000"}`);
    }
  }
  process.exit(v.ok === true && !triggerFailed ? 0 : v.ok === false || triggerFailed ? 1 : 2);
}
