# @platform/tooling

Dev and ops scripts shared by personal apps, as package bins. Everything that
is specific to an app (repo and worker names, staging URL, app paths, the step
list of `verify`, runner labels, the 1Password item) lives in
`platform.config.json` at the app's repo root. No product code here.

An app keeps thin wrappers (`scripts/merge-when-green.sh`, `scripts/verify.mjs`,
...) that set `PLATFORM_ROOT` and run the bin, so old commands keep working.
The config is found from `$PLATFORM_ROOT`, else by walking up from the current
directory. It is validated by `src/config.mjs`, which has no dependencies on
purpose: `ci-plan`, `heartbeat` and `deploy-status` run before (or without)
`pnpm install`. `platform-config check` validates; `platform-config env` prints the
`PC_*` variables the bash tools use (`heartbeat.cron.maxAgeMinutes` becomes
`PC_HEARTBEAT_CRON_MAX_AGE_MINUTES`).

## Bins

| bin | what it does |
| --- | --- |
| `platform-verify` | typecheck/lint/test/e2e/... from `verify.steps`; `--quick`, `--only a,b`, `--skip a`, `--staging`; writes `<outDir>/<step>.log` and `latest.json` |
| `platform-merge-when-green <pr> [--update] [--wait]` | the only way to merge: queue label, head contains base, every check green on that head, CI started on demand on the self-hosted runners (optional fallback) |
| `platform-ci-plan check\|e2e` | decides in CI whether a job has anything to do (uses `ci.appPaths`) |
| `platform-heartbeat` | main's CI, staging serves main, authenticated probe, error log, cron alive, staging check; writes `heartbeat-report.md` |
| `platform-deploy-status [--json\|--report\|--heal]` | CI and deploy result on main, staging version; `--heal` starts a missed staging deploy |
| `platform-check-migrations` | numbered `NNNN_name.sql` files without duplicates or gaps in `migrations.dir` |
| `platform-typegen-check` | fails when `apps/api/worker-configuration.d.ts` differs from `wrangler types` (regenerated into a scratch file; the folder is `PLATFORM_API_DIR`, the first argument or the current folder; the fix command names the API package from its `package.json`). An app's `apps/api/scripts/typegen-check.mjs` is a wrapper that sets `PLATFORM_API_DIR` |
| `platform-smoke <url>` | `/health`, then the authenticated probe and a 401 without token |
| `platform-staging-check` | generic checks (health, telemetry round trip, `/v1/errors`) plus the app's hook |
| `platform-bootstrap-cloudflare prod\|staging` | creates the D1 database, R2 bucket and queue named in `cloudflare` |
| `platform-build-ios-asc [--check]` | EAS iOS build with the App Store Connect key from 1Password |
| `platform-mobile-release [--since SHA] [--build] [--dry-run]` | after a merge to main: nothing (no `ci.appPaths` change since SHA), an EAS Update on the channel when a store build has the current runtime version, else a warning that a store build waits for approval; `--build` (the workflow's `build=true`) starts that store build with auto-submit; needs `EXPO_TOKEN` |
| `platform-config env\|get\|check` | the config itself |
| `platform-vendor update [--ref R] [--from SRC]` | replaces the app's `platform/` with the platform repo at a ref (see below) |
| `platform-vendor check\|status` | fails when `platform/` differs from `MANIFEST.sha256` / prints the vendored version |

## Staging check hook

`stagingCheck.hook` names a module (relative to the repo root) with
`export default async function (ctx) {}`; `ctx` is `{ base, call(method, path, body),
parseWith(check, zodSchema, response), fail(check, message), step(check, fn), z }`.
It reports failures with `fail` (lines start with `FAIL `, which heartbeat quotes) and
logs `ok   name: ...` / `WARN name: ...`. `stagingCheck.command` is how the bin is
started, e.g. through `tsx` when the hook imports TypeScript.

## platform.config.json

Unknown keys are errors. `*` = required, others have the default shown.

```
name*                       string
env.apiUrl                  "API_URL"     env var that overrides the API base URL
env.apiToken                "API_TOKEN"   env var with the API token ("proxy" = the cloud proxy adds it)
staging.url*                string        deployed staging API
api.authProbePath           "/"           authenticated GET used by heartbeat and smoke
github.mainBranch           "main"
github.ciWorkflow           "ci.yml"      workflow file dispatched by merge-when-green, read by deploy-status
github.deployWorkflow       "deploy.yml"  dispatched by deploy-status --heal
github.mergeQueue.label     "merge-queue"
github.mergeQueue.ttlSeconds 1500
ci.runnerLabels             []            the self-hosted runner labels; workflows are YAML and repeat them (documentation)
ci.defaultRunner            "self-hosted" value of the workflow's `runner` input for the normal run
ci.fallbackRunner           "none"        "none" = wait for the self-hosted runners; else the runner value used when no job started in MERGE_RUNNER_FALLBACK_SECONDS
ci.appPaths*                string[]      ERE fragments, joined as ^(a|b|...); a PR touching none skips e2e
verify.outDir               "verify-results"
verify.steps*               [{name*, cmd*, quick=false, optIn=false, reuseBuild=false, env={}, buildMarker?}]
                            quick: in --quick; optIn: only with --staging/--only; buildMarker: a file that
                            exists after the step that builds the web export (later reuseBuild steps get SKIP_BUILD=1)
migrations.dir              string        omit = no migration check
deploy.graceMinutes         20            drift is "pending" for this long after main moves
heartbeat.checkName         "Heartbeat"   the heartbeat workflow's own check, left out when judging main
heartbeat.errorsSinceMinutes 120
heartbeat.ignoreErrorPattern string?      jq regex of error messages that are not faults
heartbeat.cron              {expression*, label*, maxAgeMinutes=15}?   cron that must have succeeded recently
stagingCheck                {command*, requires?, hook?, checks=["health","telemetry","errors"]}?
cloudflare                  {apiDir*, wranglerConfig*, pnpmFilter*, d1*, r2?, queue?, ownerSecret="OWNER_SETUP_TOKEN"}?
ios                         {mobileDir*, easProfile="testflight", opItem*, opItemEnv="ASC_OP_ITEM",
                             keychainService*, appleTeamId*, appleTeamType="COMPANY_OR_ORGANIZATION",
                             release={channel? (default: the profile's eas.json channel, else easProfile),
                                      environment="production"}}?   (maxBuildsPerDay, timeZone: ignored, still accepted)
```

Other env vars the scripts read: `GITHUB_REPOSITORY`, `STAGING_URL`, `API_URL`
(`--report`), `CI_RUNNER`, `MERGE_POLL_SECONDS`, `MERGE_WAIT_SECONDS`,
`MERGE_QUEUE_TTL_SECONDS`, `MERGE_QUEUE_WAIT_SECONDS`, `MERGE_RUNNER_FALLBACK_SECONDS`,
`HEARTBEAT_REPORT`, `SMOKE_ATTEMPTS`, `EXPECT_VERSION`, `EXPO_*`.

Workflows cannot read the config. They keep the runner labels, workflow file names and
default staging URL as literals; when you change one of those here, change the YAML too.

## Vendoring (`platform-vendor`)

Each app keeps a read-only copy of the platform at `platform/`: exactly the platform
repo's `packages/`, `tsconfig.base.json` and `eslint.config.base.mjs` at one ref, plus
`PLATFORM_VERSION` (`ref=`, `commit=`, `source=` lines) and `MANIFEST.sha256`
(`sha256sum` format, sorted paths, every vendored file including `PLATFORM_VERSION`;
`node_modules` is never part of it). Node and git only, no dependencies.

- `platform-vendor update [--ref <tag|branch|sha>] [--from <git url|local path>] [--root <app>]`
  fetches the ref shallow with plain `git` (default source
  `https://github.com/gristleism/personal-platform` or `$PLATFORM_REPO`, default ref
  the source's `HEAD`), so it works wherever git has credentials, replaces `platform/`
  (installed `node_modules` inside it are kept) and writes the two files. A failed fetch
  leaves the old copy alone. Run `pnpm install` afterwards.
- `platform-vendor check` exits 1 listing `changed:` / `added:` / `missing:` files and
  says to change the platform repo instead. Apps run it as `pnpm platform:check`, part
  of `pnpm lint`.
- `platform-vendor status` prints the ref and commit and whether the copy is intact.

The app root is `--root`, else `$PLATFORM_ROOT`, else the nearest directory with
`platform.config.json`. Code: `src/vendor.mjs`; tests: `test/vendor.test.mjs`.
