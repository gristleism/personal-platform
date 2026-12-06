# @platform/worker

The kit an app's own job worker is built on. Each app runs its **own** worker
process (on the Mac mini) that claims that app's jobs from that app's API
(`createJobRoutes` in `@platform/api`, D1 table `jobs`), runs them (usually
Claude through the Claude Agent SDK) and reports the result. Job types,
prompts and output schemas belong to the app; this package has none.

Node 22+, ESM TypeScript, no runtime dependencies (types only from
`@platform/contracts`). The Agent SDK is deliberately not a dependency, not
even an optional peer (pnpm would install it in every app): the app's worker
depends on `@anthropic-ai/claude-agent-sdk` itself (it brings Claude Code's
native binary, about 400 MB), so apps without a worker never install it.

## Exports

- `createWorker(options): Worker` with `run(signal?)` (resolves `"stopped"` or `"updated"`, see self-update below) and `runOnce()`.
  Options: `apiUrl`, `token` (a `worker` token, `<prefix>_wkr_...`, or a
  `service` token), `workerId`, `handlers: Record<type, (job, ctx) =>
  Promise<unknown>>`, `types?` (default the handler keys), `outputSchemas?:
  Record<type, OutputSchema>` (any zod schema), `concurrency = 1`, `log =
  jsonLogger`, `waitSeconds = 20` (claim long poll, max 25), `heartbeatMs =
  30_000`, `backoff = {initialMs: 1000, maxMs: 60_000}`, `stopGraceMs =
  10_000`, and `fetch` / `sleep` for tests.
  - `run(signal)`: `concurrency` loops, each long-polling `POST
    /v1/worker/jobs/claim` and running what it gets. A failed claim (network,
    5xx, 401) waits with doubling backoff. Without a signal it stops on
    SIGTERM or SIGINT (`stopSignal()`): no new claims; running jobs get
    `stopGraceMs`, then their `ctx.signal` aborts and they are failed with
    `retry: true` (`worker stopped`), so they go back to the queue (this uses
    an attempt).
  - While a handler runs: a heartbeat every `heartbeatMs` (the API's lease is
    120 s); `ctx.progress(step, pct?, etaSeconds?)` stores progress and sends
    it at once. A heartbeat answered 404/409 (cancelled, lease lost) aborts
    `ctx.signal` and the result is dropped.
  - Afterwards: the output (undefined becomes null) is checked with
    `outputSchemas[type].safeParse`; a mismatch is `POST /:id/fail {error:
    "invalid output: path: message; ...", retry: false}`, a match is `POST
    /:id/complete {output: <parsed data>}` (a 422 from the API's own
    `validateOutput` also fails without retry). A handler that throws fails
    the job with `retry: true` (back to the queue while attempts are left);
    throw `new JobError(message)` to fail it for good (`{retry: true}` to
    retry). complete/fail are retried 5 times on network errors and 5xx.
  - `runOnce()`: one claim without long poll; true when it ran a job.
- `JobContext` `{signal, progress, download, log}` (`ctx.download(fileId, dest)` saves one of the job's `input.files` from `createJobRoutes({files})`), `JobHandler`, `OutputSchema`,
  `JobError`, `HttpError`, `Logger`, `jsonLogger` (one JSON line per event),
  `stopSignal(signals?)`, `sleep(ms, signal?)`, `describeIssues`,
  `errorMessage`.
- `runClaude(options): Promise<ClaudeRun>` runs one Claude Code session with
  the Agent SDK's `query()` in the job's folder and returns `{text, files,
  outDir, turns, costUsd, sessionId}`: `text` is the final result, `files` the
  parsed `*.json` files Claude wrote to `outDir` (default `<cwd>/out`), keyed
  by name without `.json`. Options: `prompt`, `cwd` (created), `outDir?`,
  `allowedTools?` (default `DEFAULT_ALLOWED_TOOLS`: Read, Write, Edit, Glob,
  Grep, WebSearch, WebFetch), `maxTurns?`, `model?`, `appendSystemPrompt?`,
  `permissionMode?` (default `dontAsk`: anything not allowed is denied, as
  nobody is there to answer), `settingSources?` (default `["project"]`: a
  CLAUDE.md or `.claude/` in the job folder applies, the machine user's
  settings do not), `env?` (added to `process.env`), `signal?` (pass
  `ctx.signal`), `onMessage?` (every SDK message), `sdkOptions?` (raw SDK
  options, they win), `query?`. It throws when the session ends in an error
  (`error_max_turns`, `error_during_execution`, ...), is aborted, or wrote a
  `.json` file that does not parse, so the job fails and retries.
  Claude uses the login on the machine: run `claude` once as the user the
  LaunchAgent runs as and sign in (or put a credential in the env file); the
  kit needs no API key. `query` defaults to `loadAgentQuery()`, which imports
  the SDK from this package or, failing that, from the process's working
  directory (the app's `apps/worker`); pass `query` (imported from
  `@anthropic-ai/claude-agent-sdk`) to make it explicit. Also `AgentQuery`,
  `AgentMessage`, `readJsonFiles(dir)`.
- Mac upkeep (moved from Marginalia's worker):
  - `createWorker({dataDir, dataDirRecheckMs = 60_000})`: before every claim
    `checkDataDir(dataDir)`; while the folder cannot be used nothing is
    claimed (logged once per change: `data_dir_unavailable` /
    `data_dir_available`). `checkDataDir` never creates a folder on an
    unmounted `/Volumes/<drive>` (macOS would make the mount point a plain
    folder on the internal disk), needs the parent to exist on a drive, and
    writes a probe file. Also `volumeRoot`, `diskSpace` (statfs), `duBytes`.
  - Logging (`log.ts`): `createLogger({sinks, base, minLevel, timeKey})`
    returns a `FullLogger` (`debug`, `info`, `warn`, `error`, `child`), one
    JSON line per event; `stdoutSink`, `RotatingFileSink(file, maxBytes =
    10 MB, keep = 5)`, `MemorySink`. Every line goes through `redact`:
    `addSecret(value)` registers a value (8+ characters) that is replaced by
    `[redacted]`. `createWorker` registers its token; `jsonLogger` (the
    default) redacts too.
  - 1Password (`secrets.ts`): `opRead("op://Vault/Item/field", {keychainService})`
    runs the `op` CLI with only `OP_SERVICE_ACCOUNT_TOKEN`, `PATH`, `HOME`,
    `TMPDIR`; the token is `OP_SERVICE_ACCOUNT_TOKEN` or, on macOS, the login
    Keychain item `keychainService`. Values read are redacted from logs.
    Also `opToken`, `opVaults`, `opDescribeRef` (names only, for a doctor), `readKeychain(service)`, `isSecretRef`,
    `OpError`, and `withoutSecrets(env, names)` (an env without `OP_*` and
    the named variables, for Claude's `env`).
  - Self-update: `createWorker({selfUpdate: {repoDir, branch?, watch?,
    build?, stamp?, everyMs = 10 min}})` runs `bin/self-update.sh`
    (`platform-self-update`) while no job runs. It fast-forwards the
    checkout; when a watched path (plus `package.json`, `pnpm-lock.yaml`)
    moved it runs `pnpm install --frozen-lockfile` and `build`, and the
    worker stops like on SIGTERM: `run()` resolves `"updated"`, so exit
    and launchd's KeepAlive starts the new code. Skips a checkout that is
    not on the branch or has local changes. `runSelfUpdate(options)` runs
    it once (`current` | `updated` | `failed`).
- `platform-install-launchagent` (`bin/install-launchagent.mjs`, pure Node):
  writes `~/Library/LaunchAgents/<label>.plist` that runs `node
  [--env-file=<file>] [--node-arg ...] <entry>` in `--cwd`, `RunAtLoad`,
  `KeepAlive`, `ThrottleInterval` 30, `ExitTimeOut` 60 (SIGTERM, then the
  grace period, then SIGKILL), PATH with node's folder and Homebrew, stdout
  and stderr in `--log-dir` (default `~/Library/Logs/<label>`) as
  `worker.log` / `worker.err.log`, then prints the `launchctl` commands.
  `--print` prints the plist instead; `--help` lists the options.

Subpath imports `@platform/worker/log`, `/storage`, `/secrets`, `/selfUpdate` give the upkeep alone (e.g. to a worker that bundles and has its own job loop).

## An app's worker (`apps/worker`)

```
apps/worker/
  package.json   deps: @platform/worker workspace:*, @anthropic-ai/claude-agent-sdk, @app/shared, tsx, zod
  src/main.ts    createWorker(...).run()
  src/jobs/*.ts  one handler per job type: prompt, runClaude, output
  .env           API_URL, WORKER_TOKEN, WORKER_ID (gitignored)
```

```ts
// apps/worker/src/main.ts
import { query } from "@anthropic-ai/claude-agent-sdk";
import { createWorker, runClaude } from "@platform/worker";
import { SummaryOutput } from "@app/shared"; // the app's zod schema of this job's output
import { join } from "node:path";

const jobsDir = process.env.JOBS_DIR ?? join(process.cwd(), "jobs");

await createWorker({
  apiUrl: process.env.API_URL!,
  token: process.env.WORKER_TOKEN!,
  workerId: process.env.WORKER_ID ?? "mac-mini",
  outputSchemas: { summarise: SummaryOutput },
  handlers: {
    summarise: async (job, ctx) => {
      ctx.progress("asking Claude", 10);
      const run = await runClaude({
        query,
        cwd: join(jobsDir, job.id),
        prompt: `... ${JSON.stringify(job.input)} ... Write the result to out/summary.json as {"title", "points"}.`,
        maxTurns: 30,
        signal: ctx.signal,
      });
      return run.files.summary;
    },
  },
}).run();
```

The API side mounts `createJobRoutes` and `workerTokenRestriction()` (see
`@platform/api`'s README) and adds the `worker` token kind (`0006_jobs.sql`).
Mint the token once with a device token: `POST /v1/auth/tokens {"name":
"Mac mini worker", "kind": "worker"}`, and put it in `apps/worker/.env`.

Run it with `tsx` (the app's sources import without file extensions):
`node --env-file=.env --import tsx src/main.ts`. Keep it running on the Mac
mini:

```
node platform/packages/worker/bin/install-launchagent.mjs \
  --label net.example.health.worker --cwd apps/worker \
  --entry src/main.ts --env-file .env --node-arg=--import=tsx
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/net.example.health.worker.plist
```

After a deploy (`git pull && pnpm install`): `launchctl kickstart -k
gui/$(id -u)/<label>`. Each job's folder stays in `jobs/<id>` for inspection;
the app decides when to delete them.

## Checks

`pnpm --filter @platform/worker typecheck`, `lint`, `test` (the loop against a
fake API, `runClaude` with a stand-in `query`, the plist rendering).
