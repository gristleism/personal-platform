# @platform/api

The Hono-on-Cloudflare-Workers kit every personal app shares: request log and
request id, CORS, body limits, `/health`, bearer tokens, Sign in with Apple,
device pairing, error log with cron/queue recording, telemetry, background
jobs, and helpers.
Contracts (zod) are in `@platform/contracts`. No product code lives here.

## Exports

- Types: `PlatformBindings` (`DB`, `ENVIRONMENT`, `GIT_SHA`, optional
  `CORS_ORIGINS`, `APPLE_AUDIENCES`, `OWNER_SETUP_TOKEN`, `METRICS`),
  `AuthContext<K>`, `PlatformEnv<K, Bindings>` (Variables `auth`, `requestId`).
- Middleware and handlers: `requestLog` (sets `requestId` from `cf-ray`, sends
  `X-Request-Id`, logs one JSON `request` line), `corsFromEnv(options?)`,
  `createBodyLimits({defaultMaxSize, rules})` (413 `payload_too_large`, 411
  `length_required` for `requireLength` rules), `healthHandler`,
  `notFoundHandler`, `errorHandler` (500 `internal_error` + `error_log` row).
- Tokens: `createTokenAuth({prefix, kinds, extraToken?, setupPath?})` returns
  `{requireAuth, routes, mintApiToken, TokenKind, CreateTokenRequest,
  ApiTokenInfo}`. Tokens look like `<prefix>_<kind code>_<random>`; only the
  SHA-256 hash is stored. `OWNER_SETUP_TOKEN` mints the first token while no
  un-revoked device token exists. Also `requireKind`, `restrictTokenKind({kind,
  allowPrefixes, allowed})`, `unauthorized`, `forbidden`, `MintedToken`,
  `DeviceTokenMinter`.
- Sign in with Apple: `createAppleAuthRoutes(tokens)` (POST, mount at
  `/v1/auth/apple` before `requireAuth`), `verifyAppleIdentityToken`,
  `parseAudiences`, `resetAppleJwksCache` (tests), `APPLE_CLOCK_LEEWAY_SECONDS`.
- Pairing: `createPairingRoutes(tokens)` returns `{publicRoutes, approveRoutes}`
  (both at `/v1/auth/pair`; public before `requireAuth`, approve after).
- Errors: `errorRoutes` (GET/POST, `/v1/errors`), `recordError`,
  `errorStatement`, `errorParts`, `recordCronRun`, `runRecordedCron`,
  `runRecordedQueue`, `pruneErrorsStatement`, `ERROR_RETENTION_DAYS`,
  `truncate`, `detailJson`, `ErrorRecord`.
- Home-screen widget: `createTodayRoute(build)` returns a Hono app with
  `GET /` (mount at `/v1/today`, after `requireAuth`). `build(c)` returns the
  app's `TodaySummary` (`@platform/contracts`); the route parses it (a summary
  that does not parse is logged `today_invalid` with its issue paths and thrown,
  so `errorHandler` answers 500 `internal_error` and stores it), sends
  `Cache-Control: private, max-age=60` (`TODAY_CACHE_CONTROL`) and an ETag over
  the body without `generatedAt` (`todayEtag`), and answers 304 to a matching
  `If-None-Match` (`etagMatches`: lists, weak tags, `*`).
  `widgetTokenRestriction()` = `restrictTokenKind({kind: "widget", allowed:
  [["GET", /^\/v1\/today$/]]})`. Mount it right after `requireAuth`: routes
  registered before it are not limited. The app adds `widget: "wdg"` to its
  `createTokenAuth` kinds (`WIDGET_TOKEN_KIND` / `WIDGET_TOKEN_CODE`) and
  `'widget'` to its `api_tokens` CHECK; the signed-in app mints the token with
  `POST /v1/auth/tokens {name: "Home widget", kind: "widget"}` and hands it to
  `registerWidgetSource` (`@platform/app/widget`).
- Background jobs: `createJobRoutes<K>({jobTypes?, leaseSeconds = 120,
  workerKinds = ["worker", "service"], validateInput?, validateOutput?,
  pollIntervalMs = 1000})` returns `{jobRoutes, workerRoutes}`.
  `jobRoutes` (mount at `/v1/jobs`, after `requireAuth`): `POST /` enqueue
  (`EnqueueJobRequest`; 201, or 200 with the queued/running job that already
  has the `dedupeKey`), `GET /` (`?status=&type=&limit=`, newest first,
  `{jobs}`), `GET /:id`, `POST /:id/cancel` (queued or running; 409
  `job_finished` otherwise; a running job's worker learns it on its next
  heartbeat). `workerRoutes` (mount at `/v1/worker/jobs`; only `workerKinds`,
  403 otherwise): `POST /claim` (`ClaimRequest`: the highest priority, oldest
  queued job of `types`, or a running one whose lease passed; sets `running`,
  `workerId`, the lease, `attempts + 1`, `startedAt`; long-polls every second
  up to `waitSeconds` <= 25; `{job: Job | null}`), `POST /:id/heartbeat`
  (extends the lease, stores `progress`), `POST /:id/complete` (`{output}`;
  422 `invalid_output` when `validateOutput` says no, the job stays running),
  `POST /:id/fail` (`{error, retry?}`: back to `queued` while
  `attempts < maxAttempts` and `retry`, else `failed`). The three take an
  optional `workerId`; 404 `not_found`, 409 `job_not_running` (with `status`)
  or `lease_lost` (another worker has it, or a heartbeat after the lease
  passed). A running job whose lease passed with no attempts left is failed
  (`lease expired after N attempts`) by the next claim. Validation hooks take
  `(type, value)` and return zod's `safeParse` shape (pass
  `(t, v) => schemas[t].safeParse(v)`); a returned `data` is what is stored.
  `enqueueJob(db, req)` (app code: crons, other routes; `{job, created}`),
  `claimJob(db, {types, workerId, leaseSeconds?})`, `jobFromRow`.
  `workerTokenRestriction({basePath?})` limits `worker` tokens to
  `/v1/worker/jobs/*` and `GET /v1/me`; mount it right after `requireAuth`
  like `widgetTokenRestriction()`. The app adds `worker: "wkr"` to its
  `createTokenAuth` kinds (`WORKER_TOKEN_KIND` / `WORKER_TOKEN_CODE`) and mints
  the worker's token with `POST /v1/auth/tokens {name, kind: "worker"}`. The
  worker itself is `@platform/worker`.
  Job files: `createJobRoutes({files: {bucket, prefix?, of?}})` adds
  `GET /v1/worker/jobs/:id/files/:fileId?workerId=` for the worker holding a
  running job (409 otherwise), limited to the ids `of(job)` lists (default
  `jobFileIds`: `input.files`; 404 for any other id).
- Private files (R2): `createFileRoutes<B>({bucket: (env) => env.FILES,
  prefix = "files/", maxBytes = 20 MB, contentTypes = PDF/JPEG/PNG/HEIC/WebP})`
  returns a Hono app (mount at `/v1/files` after `requireAuth`): `POST /` (raw
  body, `Content-Type` and `Content-Length` required, `?name=`; 201
  `StoredFile`; 415 `unsupported_type` / `content_mismatch` when the first
  bytes do not match the type, 413 `payload_too_large`, 411, 400
  `empty_file`), `GET /:id` (bytes, `Cache-Control: private, max-age=31536000,
  immutable`, ETag, 304), `GET /:id/info`, `DELETE /:id` (204). No bucket bound:
  503 `files_unavailable`. The bucket is never public. Raise the app's body
  limit for `POST /v1/files` to `maxBytes`. Helpers `putFile`, `getFileInfo`,
  `deleteFiles`, `fileResponse`, `newFileId`, `sniffMatches`.
- MCP tools for the personal gateway (`docs/mcp-gateway.md`): `defineTool({name,
  title, description, access: "read" | "write", input: zodObject, output?, annotations?, run, render?})`
  (input and output checked with zod, JSON Schema via `zod-to-json-schema`, `readOnlyHint` from
  `access`, results over `MCP_RESULT_MAX_CHARS` refused as `too_large`; throw `McpToolError(code,
  message)` for an expected failure, anything else is `internal` plus an `error_log` row with
  method `MCP` and route `mcp/<tool>`), `createToolRegistry({tools, platformTools?: {telemetry?,
  jobs?, events?, eventsSql?}, events?, enabled?, audit?})` (the platform's read tools `status` and `errors` always,
  `telemetry_summary`, `jobs`/`job` and the event log's `events_recent`/`events_sql`/`sql_schema`
  on request, `eventsSql: false` leaving out `events_sql` and `sql_schema` for an app whose tables
  hold other people's details; `audit: "keys"` (or `defineTool({audit: "keys"})` per tool) puts
  `audit` on the descriptors, so the app's `mcp.tool_called` event and the gateway's `mcp_calls`
  row keep only argument keys, numbers, booleans and id fields (`redactArgs` in
  `@platform/contracts`); with `events`, each successful write tool is recorded as `mcp.tool_called` and tools
  get `ctx.events` and `ctx.actor`; a `write` tool needs the caller's `mcp:write`; off while
  `MCP_ENABLED` is `0`/`false`; write tools need `events`, are off unless the app's `MCP_WRITES`
  is `1` (`writes.enabled` overrides) and are capped at `writes.perHour` (default
  `MCP_WRITES_PER_HOUR`, 30) confirmed writes an hour, counted from `mcp.tool_called`), a write
  tool's `confirm: {preview}` (adds a `confirm` argument; without `confirm: true` the call answers
  `{done: false, preview, next}` and changes nothing), and `createMcpEntrypoint(WorkerEntrypoint, registry)`, the base of
  the app's `export class McpEntrypoint extends ... {}` (`listTools()`, `callTool(name, args,
  caller)` over RPC; the base class is passed in so the kit never imports `cloudflare:workers`).
- `createRouteCaller({mount, writes, kind?})`: the app's own routes run in process for its MCP
  tools. `read(ctx, path, query?)` (any GET), `write(ctx, method, path, body?, query?)` only for a
  `[method, "/v1/x/:id"]` pair in `writes` (else `forbidden`, and the route is never reached).
  Requests are a `service` token whose `auth.actor` is the MCP caller, so `actorFromAuth` and
  every event a route records name the model (agent `mcp:<client>`, via `mcp`); the request id is
  `mcp-<ulid>`. Answers: 404 `not_found`, 403 `forbidden`, 400/409/412/413/415/422
  `invalid_input`, 429/503/507 `unavailable`, other errors `internal` (the route logged it).
- Event log (`docs/event-log.md`, migration `0007_events.sql`): `createEventLog({app, timeZone?})`
  -> `statement(db, env, actor, input)` (an INSERT for the change's `db.batch`; a repeated `id`
  writes nothing; future times capped at 5 min; payloads over 16 KB replaced by a marker;
  `local_date` in `timeZone`, else the `TIME_ZONE` var, else UTC), `forRequest(c, input)` (actor
  from the token via `actorFromAuth`: device/setup = human `owner`, worker = agent `worker:<name>`,
  others = agent `<kind>:<name>`; correlation = request id), `record(c, input)`, `purge(db, env,
  actor, where, reason)` (deletes + an `events.purged` row with the count). Pass the log as
  `events` to `createTokenAuth` (`token.minted`/`token.revoked`, never the token; Apple and pairing
  sign-ins mint as the owner), `createJobRoutes` (`job.enqueued|claimed|completed|failed|cancelled`
  right after the change, worker as actor) and `createToolRegistry`. Reading: `recentEvents`,
  `checkReadOnlySql` / `runReadOnlySql` (one SELECT/WITH, no `;` but at the end, secret tables
  `api_tokens`, `device_pairings`, `owner_identities`, `sqlite_*`, `_cf_*` refused, run as
  `SELECT * FROM (<sql>) LIMIT ?` so a write cannot run), `sqlSchema`, `ulid`.
- Telemetry: `telemetryRoutes` (`/v1/telemetry`), `TelemetryBatch`,
  `TelemetrySummaryQuery`, `TelemetrySummary`.
- Helpers: `parse` (zod -> 400 `invalid_request`), `readJson` (400
  `invalid_json`), `sha256Hex`, `timingSafeEqualStr`, `base64url`,
  `encodeCursor`/`decodeCursor` (400 `invalid_cursor`), `nowIso`,
  `normaliseIso`, `JSON_BODY_LIMIT`.

## Tables

`migrations/` creates the platform tables for a new app: `api_tokens`,
`telemetry_events`, `device_pairings`, `error_log` + `cron_runs`,
`owner_identities`, and `0006_jobs.sql`: `jobs` (claim index on `(status,
priority DESC, created_at)`, a unique index on `dedupe_key` while queued or
running) plus a rebuild of `api_tokens` whose CHECK adds `worker` to `device`,
`service` and `widget`, and `0007_events.sql`: the append-only `events` log
(an update trigger refuses changes). `scripts/new-app.sh` copies them all into the app's
`apps/api/migrations` as its first files (the app's own tables follow); the app
owns its copies from then on.

An existing app adopts a new platform migration by copying the file into its
own `migrations/` under its next free number, never renumbering its own:
Health (which has `0006_stack_training.sql`) copies `0006_jobs.sql` as
`0007_jobs.sql`. `check-migrations` only asks for `NNNN_lower_snake.sql`
names without duplicates or gaps, so the name after the number is free. If
the app's `api_tokens` CHECK has other kinds than the platform's, add them to
the rebuilt table's CHECK in its copy first. An app made before `widget` was
added adds that kind the same way. Better Everyday keeps its original
migrations, which end in the same shape (plus its own `worker` kind).

The package's tests apply these migrations to Node's built-in SQLite
(`test/sqliteD1.ts`, Node 22.13+) to test the job routes' SQL.

## A minimal app

```ts
import { Hono } from "hono";
import {
  corsFromEnv, createAppleAuthRoutes, createBodyLimits, createPairingRoutes, createTokenAuth,
  createTodayRoute, errorHandler, errorRoutes, healthHandler, notFoundHandler, requestLog,
  runRecordedCron, telemetryRoutes, widgetTokenRestriction, type PlatformEnv,
} from "@platform/api";

type TokenKind = "device" | "service" | "widget" | "worker";
type AppEnv = PlatformEnv<TokenKind, Env>; // Env from `wrangler types`

const tokens = createTokenAuth<TokenKind>({ prefix: "hx", kinds: { device: "dev", service: "svc", widget: "wdg", worker: "wkr" } });
const pairing = createPairingRoutes(tokens);
// Job types and their output schemas are the app's (in its packages/shared).
const jobs = createJobRoutes({ jobTypes: ["summarise"], validateOutput: (t, v) => outputSchemas[t].safeParse(v) });

const app = new Hono<AppEnv>();
app.use("*", requestLog);
app.use("*", corsFromEnv());
app.get("/health", healthHandler);
app.use("/v1/*", createBodyLimits());
app.route("/v1/auth/pair", pairing.publicRoutes);
app.route("/v1/auth/apple", createAppleAuthRoutes(tokens));
app.use("/v1/*", tokens.requireAuth);
app.use("/v1/*", widgetTokenRestriction()); // right after requireAuth, before every other route
app.use("/v1/*", workerTokenRestriction());
app.route("/v1/auth/pair", pairing.approveRoutes);
app.route("/v1/auth", tokens.routes);
app.route("/v1/telemetry", telemetryRoutes);
app.route("/v1/errors", errorRoutes);
app.route("/v1/jobs", jobs.jobRoutes);
app.route("/v1/worker/jobs", jobs.workerRoutes);
app.route("/v1/today", createTodayRoute(async (c) => ({ /* the app's TodaySummary */ })));
// ... the app's own routes ...
app.notFound(notFoundHandler);
app.onError(errorHandler);

export default {
  fetch: app.fetch,
  async scheduled(controller, env) {
    await runRecordedCron(controller, env, async () => { /* the app's cron work */ });
  },
} satisfies ExportedHandler<Env>;
```

Order matters: body limits before anything reads a body, the public pairing
and Apple routes before `requireAuth`. Better Everyday's `apps/api/src/index.ts`
is the full example (it adds `hono/timing`, a `worker` token kind limited by
`restrictTokenKind`, and its tutor WebSocket subprotocol as `extraToken`).

## Checks

`pnpm --filter @platform/api typecheck`, `lint`, `test` (unit tests without
bindings; the job routes run against the migrations on Node's SQLite). Typechecking uses `@cloudflare/workers-types`; an app compiles
these sources against its own generated `worker-configuration.d.ts`. The
routes against D1 are tested by the app that mounts them.
