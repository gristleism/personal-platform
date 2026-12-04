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
- Telemetry: `telemetryRoutes` (`/v1/telemetry`), `TelemetryBatch`,
  `TelemetrySummaryQuery`, `TelemetrySummary`.
- Helpers: `parse` (zod -> 400 `invalid_request`), `readJson` (400
  `invalid_json`), `sha256Hex`, `timingSafeEqualStr`, `base64url`,
  `encodeCursor`/`decodeCursor` (400 `invalid_cursor`), `nowIso`,
  `normaliseIso`, `JSON_BODY_LIMIT`.

## Tables

`migrations/` creates the platform tables for a new app: `api_tokens`,
`telemetry_events`, `device_pairings`, `error_log` + `cron_runs`,
`owner_identities`. The `api_tokens` CHECK allows `device`, `service` and
`widget`; an app made before `widget` was added owns its copy and adds the kind
with its own migration (rebuild the table) when it serves `/v1/today`. Copy them into the app's own `migrations/` as its first
files (the app's own tables follow). Better Everyday keeps its original
migrations, which end in the same shape (plus its `worker` token kind).

## A minimal app

```ts
import { Hono } from "hono";
import {
  corsFromEnv, createAppleAuthRoutes, createBodyLimits, createPairingRoutes, createTokenAuth,
  createTodayRoute, errorHandler, errorRoutes, healthHandler, notFoundHandler, requestLog,
  runRecordedCron, telemetryRoutes, widgetTokenRestriction, type PlatformEnv,
} from "@platform/api";

type TokenKind = "device" | "service" | "widget";
type AppEnv = PlatformEnv<TokenKind, Env>; // Env from `wrangler types`

const tokens = createTokenAuth<TokenKind>({ prefix: "hx", kinds: { device: "dev", service: "svc", widget: "wdg" } });
const pairing = createPairingRoutes(tokens);

const app = new Hono<AppEnv>();
app.use("*", requestLog);
app.use("*", corsFromEnv());
app.get("/health", healthHandler);
app.use("/v1/*", createBodyLimits());
app.route("/v1/auth/pair", pairing.publicRoutes);
app.route("/v1/auth/apple", createAppleAuthRoutes(tokens));
app.use("/v1/*", tokens.requireAuth);
app.use("/v1/*", widgetTokenRestriction()); // right after requireAuth, before every other route
app.route("/v1/auth/pair", pairing.approveRoutes);
app.route("/v1/auth", tokens.routes);
app.route("/v1/telemetry", telemetryRoutes);
app.route("/v1/errors", errorRoutes);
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
bindings). Typechecking uses `@cloudflare/workers-types`; an app compiles
these sources against its own generated `worker-configuration.d.ts`. The
routes against D1 are tested by the app that mounts them.
