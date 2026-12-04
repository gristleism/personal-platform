# @platform/api

The Hono-on-Cloudflare-Workers kit every personal app shares: request log and
request id, CORS, body limits, `/health`, bearer tokens, Sign in with Apple,
device pairing, error log with cron/queue recording, telemetry, and helpers.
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
- Telemetry: `telemetryRoutes` (`/v1/telemetry`), `TelemetryBatch`,
  `TelemetrySummaryQuery`, `TelemetrySummary`.
- Helpers: `parse` (zod -> 400 `invalid_request`), `readJson` (400
  `invalid_json`), `sha256Hex`, `timingSafeEqualStr`, `base64url`,
  `encodeCursor`/`decodeCursor` (400 `invalid_cursor`), `nowIso`,
  `normaliseIso`, `JSON_BODY_LIMIT`.

## Tables

`migrations/` creates the platform tables for a new app: `api_tokens`,
`telemetry_events`, `device_pairings`, `error_log` + `cron_runs`,
`owner_identities`. Copy them into the app's own `migrations/` as its first
files (the app's own tables follow). Better Everyday keeps its original
migrations, which end in the same shape (plus its `worker` token kind).

## A minimal app

```ts
import { Hono } from "hono";
import {
  corsFromEnv, createAppleAuthRoutes, createBodyLimits, createPairingRoutes, createTokenAuth,
  errorHandler, errorRoutes, healthHandler, notFoundHandler, requestLog, runRecordedCron,
  telemetryRoutes, type PlatformEnv,
} from "@platform/api";

type TokenKind = "device" | "service";
type AppEnv = PlatformEnv<TokenKind, Env>; // Env from `wrangler types`

const tokens = createTokenAuth<TokenKind>({ prefix: "hx", kinds: { device: "dev", service: "svc" } });
const pairing = createPairingRoutes(tokens);

const app = new Hono<AppEnv>();
app.use("*", requestLog);
app.use("*", corsFromEnv());
app.get("/health", healthHandler);
app.use("/v1/*", createBodyLimits());
app.route("/v1/auth/pair", pairing.publicRoutes);
app.route("/v1/auth/apple", createAppleAuthRoutes(tokens));
app.use("/v1/*", tokens.requireAuth);
app.route("/v1/auth/pair", pairing.approveRoutes);
app.route("/v1/auth", tokens.routes);
app.route("/v1/telemetry", telemetryRoutes);
app.route("/v1/errors", errorRoutes);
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
bindings). Typechecking uses `@cloudflare/workers-types`; an app compiles
these sources against its own generated `worker-configuration.d.ts`. The
routes against D1 are tested by the app that mounts them.
