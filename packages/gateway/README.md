# @platform/gateway

The kit of the personal MCP gateway (design: [`docs/mcp-gateway.md`](../../docs/mcp-gateway.md)). One
Cloudflare Worker is the OAuth authorization server and the MCP endpoint (`/mcp`) in front of every
app; each app offers its tools through a service binding to its `McpEntrypoint` (see
`createMcpEntrypoint` in `@platform/api`). The deployed gateway lives in its own repo
(`gristleism/personal-gateway`) and is only config:

```ts
// src/index.ts of the gateway repo
import { createGateway } from "@platform/gateway/worker";

export default createGateway({
  apps: [
    { id: "better-everyday", prefix: "be", title: "Better Everyday", binding: "APP_BE" },
    { id: "health", prefix: "health", title: "Health", binding: "APP_HEALTH" },
  ],
});
```

```jsonc
// wrangler.jsonc (per environment)
"compatibility_flags": ["nodejs_compat", "global_fetch_strictly_public"],
"kv_namespaces": [{ "binding": "OAUTH_KV", "id": "..." }],
"d1_databases": [{ "binding": "DB", "database_name": "...", "database_id": "...", "migrations_dir": "migrations" }],
"services": [
  { "binding": "APP_BE", "service": "better-everyday-api-staging", "entrypoint": "McpEntrypoint" },
  { "binding": "APP_HEALTH", "service": "health-api-staging", "entrypoint": "McpEntrypoint" }
],
"vars": { "PUBLIC_URL": "https://...", "ENVIRONMENT": "staging", "GATEWAY_OWNER_GITHUB_IDS": "7738663", "GITHUB_CLIENT_ID": "..." },
"triggers": { "crons": ["17 3 * * *"] }
// secret: GITHUB_CLIENT_SECRET
```

Copy `migrations/0001_mcp_calls.sql` (the audit log) into the gateway repo's migrations.

## What it does

- **OAuth** (`@cloudflare/workers-oauth-provider`, grants in `OAUTH_KV`): metadata at the
  well-known paths, `/oauth/token`, `/oauth/register` (Dynamic Client Registration) and Client ID
  Metadata Documents (needs the `global_fetch_strictly_public` flag), PKCE S256, refresh tokens that
  rotate and expire after 30 idle days. `/mcp` without a token answers `401` with
  `WWW-Authenticate: Bearer resource_metadata=...`, which starts sign-in in Claude.
- **Sign-in**: `/authorize` shows the consent page first (client name, its verified domain for a CIMD
  client, the redirect host, a warning for loopback redirects, the scopes), then sends the browser to
  GitHub (PKCE); `/callback` reads the GitHub user once and grants only ids in
  `GATEWAY_OWNER_GITHUB_IDS`. The GitHub token is not kept. User ids are `github-<id>`.
- **Scopes**: `mcp:read` (needed for anything) and `mcp:write` (tools that change data). `mcp:write`
  is offered and honoured only while `MCP_WRITES=1`; apps check it again.
- **MCP** (`@modelcontextprotocol/server` v2, stateless, the 2025 and 2026 protocol eras): tools are
  the gateway's own (`gateway_apps_status`, `gateway_today_all`, `gateway_audit_recent`) plus every
  app's, named `<prefix>_<tool>`, titles and descriptions prefixed with the app's name. A write tool
  is hidden from a caller without `mcp:write`. App tool lists are cached for a minute per isolate.
  An app that is missing or fails is reported, never fatal.
- **Audit**: every call is a row in `mcp_calls` (user, client, tool, app, access, arguments with
  long strings cut to 200 characters, outcome, ms) and a `mcp_call` log line. The cron prunes rows
  after 90 days.
- **Kill switches**: `MCP_ENABLED=0` answers 503 on `/mcp`; each app has its own `MCP_ENABLED`.
  Optional `MCP_RATE_LIMITER` (a Workers rate limiting binding) limits calls per user.
- `/health` answers `{ok, version, environment}`.

## Exports

`.` (pure, runs in Node): `createFederation`, `handleMcpRequest`, `recordCall`, `recentCalls`,
`pruneAuditStatement`, `summariseArgs`, the GitHub helpers (`githubAuthorizeUrl`,
`exchangeGithubCode`, `fetchGithubUser`, `isOwner`, `gatewayUserId`, `s256`, `consentPage`).
`./worker`: `createGateway(options)` and `GatewayEnv` (imports `cloudflare:workers` through the
OAuth library).

## Checks

`pnpm --filter @platform/gateway typecheck`, `lint`, `test` (federation, the MCP endpoint spoken
to over HTTP with fake apps, audit SQL on Node's SQLite, GitHub helpers). The OAuth flow end to end
runs in the gateway repo's tests on workerd.
