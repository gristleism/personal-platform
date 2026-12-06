# MCP gateway: one door into every app (design; phase 1 built, phase 2 being built)

Status: agreed with Ian on 2026-12-05 (answers at the end); phase 1 is being built. The kit is
`@platform/api` (`defineTool`, `createToolRegistry`, `createMcpEntrypoint`) and
`@platform/gateway` (the Worker); the deployed gateway is the private repo
`gristleism/personal-gateway`.

## Goal

Connect a Claude session (claude.ai on web, desktop or phone, Claude Code, a scheduled agent) to
one MCP server and read and act on every app's data and backends: Better Everyday (Marginalia),
Health (Theriac), Florilegium and later apps. The same door is how Ian interacts with the data
directly: he talks to Claude with the connector on, or (later) fires an iOS Shortcut at it.

Not goals: a new backend for the iOS apps, shared app databases, product logic in the platform.

## Shape: per-app Workers stay, one gateway in front

Today every app has its own Worker and D1 (and R2, queues, Durable Objects where it needs them),
each in a staging and a production environment. The options were:

| | Full monolith (one Worker + one D1, apps are frontends) | Gateway (chosen) |
| - | - | - |
| Data | One database, cross-app joins in SQL | Each app keeps its D1; cross-app views are assembled at the gateway |
| Blast radius | A bad migration or deploy of one app breaks all | An app breaks alone |
| Releases | One CI, one deploy, apps coupled | Each app deploys on its own; the platform stays vendored per app |
| Limits | One D1 (10 GB cap, one write queue) shared by everything | Per app |
| New app | Schema + routes added inside the monolith | Copier template as today, plus one binding in the gateway |
| Cost | Same (Workers bill by request, not by Worker) | Same |

Ian agreed on the gateway (2026-12-05). The monolith's one real gain, cross-app queries, is
covered by gateway tools that ask several apps and merge the answers (the home-screen widget
already works this way with `/v1/today`).

```
Claude (claude.ai / desktop / mobile / Claude Code)       iOS Shortcut, scripts (later)
        |  MCP over Streamable HTTP + OAuth                     |  bearer token
        v                                                       v
+------------------------- gateway Worker (platform-owned) -------------------------+
|  OAuth authorization server (workers-oauth-provider, KV)                          |
|  /mcp: stateless MCP handler; tools = union of the apps' tools, prefixed per app  |
|  audit log (own D1), kill switches, rate limits, cross-app tools                  |
+-------------+---------------------------+-----------------------------+-----------+
              | service binding            | service binding             | ...
              | (named entrypoint "Mcp")   |                             |
     better-everyday-api-staging      health-api-staging         florilegium-api-staging
     McpEntrypoint: listTools,        McpEntrypoint               McpEntrypoint
     callTool -> app code, own D1
```

- The gateway is a small Worker with no product code. It holds the OAuth server, the MCP
  endpoint and an audit log. It knows the apps only as a list of bindings in its wrangler config.
- Each app exports a named `WorkerEntrypoint` (`McpEntrypoint`) next to its `fetch` handler. A
  named entrypoint is reachable only through a service binding in the same Cloudflare account,
  never from the internet, so app and gateway need no shared secret and the apps' public API and
  token kinds do not change.
- Tools are defined in each app, beside the code they call. The gateway lists them from every
  app (`listTools()` over RPC, cached for a minute), prefixes the names (`be_`, `health_`,
  `flori_`) and forwards `tools/call` to the owning app.
- Which environment: Ian's real data is on the **staging** Workers (the TestFlight builds point at
  them), so the first gateway binds to the staging Workers. A production gateway follows the
  apps if they ever move their real use to production.

## Auth

Two kinds of caller, both ending at the same owner check.

**1. Claude clients: OAuth 2.1 at the gateway.** `@cloudflare/workers-oauth-provider` makes the
gateway an authorization server (PKCE S256, refresh token rotation, Dynamic Client Registration
and Client ID Metadata Documents, grants in a KV namespace), and `OAuthResourceServer` answers
`/mcp` without a valid token with the `401` + `WWW-Authenticate: Bearer resource_metadata=...`
that Claude needs to start sign-in. It covers what Claude's client requires
(claude.com/docs/connectors/building/authentication): DCR or CIMD (advertise
`client_id_metadata_document_supported` and `none` in `token_endpoint_auth_methods_supported`),
redirect `https://claude.ai/api/mcp/auth_callback` plus port-agnostic loopback redirects for
Claude Code, `application/x-www-form-urlencoded` token requests, `invalid_grant` for a dead
refresh token, answers well under 10 s.

The authorize step has to prove it is Ian. Decided (Ian, 2026-12-05): **sign in with GitHub** (one GitHub
OAuth app; the gateway accepts only GitHub user id 7738663). It is Cloudflare's reference setup,
works in any browser including the phone, and needs no app change. Alternatives: Sign in with
Apple on the web (needs a Services ID and domain verification in the Apple developer console,
one-time setup by Ian; would match the apps' own sign-in), or a code shown on the consent page
and approved in one of the signed-in apps (reuses pairing, but needs an "Approve a code" screen
in every app). After the owner check, the consent page lists the scopes asked for and the
redirect host, and Ian approves.

Scopes: `read` (every read-only tool) and `write` (tools that change data). A connection asks
for `read` by default; `write` is a second, explicit grant. The gateway checks scopes itself
(`requiredScopes` is advertised, not enforced, by the library).

**2. Scripts, Shortcuts, headless agents: a static bearer token.** The gateway mints its own
`gw_svc_...` tokens (hash only, the same scheme as `createTokenAuth`) with fixed scopes, for
callers that cannot do OAuth. Claude's custom connectors also accept a static header, which
is a fallback if the OAuth flow misbehaves.

The gateway never forwards the caller's token to an app. It calls the app's entrypoint with a
caller record:

```ts
type McpCaller = { userId: string; clientId: string; clientName?: string; scopes: string[] }; // userId: github-<id>
```

The app trusts it because only the gateway holds the binding. Apps can log it and refuse a tool
for a client they do not want (for example writes from a static token).

## How an app plugs in (the platform pieces)

All in `@platform/contracts` and `@platform/api`, so the apps get it with their next
`platform:update`. Product tools stay in the app.

- `@platform/contracts` `mcp.ts`: `ToolDescriptor` (name, title, description, JSON Schema of the
  input and output, `access: "read" | "write"`, MCP annotations `readOnlyHint`,
  `destructiveHint`, `idempotentHint`, `openWorldHint`), `McpCaller`, `ToolResult`
  (`structuredContent` + a text rendering), error codes.
- `@platform/api` `mcp/`:
  - `defineTool({name, title, description, input: zodSchema, output?: zodSchema, access, run})`
    where `run(ctx, input)` gets `{env, caller, db, waitUntil}` and returns plain data; the kit
    validates input and output with zod and renders the text.
  - `createMcpEntrypoint({appId, tools, platformTools: true})` returns the `WorkerEntrypoint`
    class the app exports as `McpEntrypoint` (`listTools()`, `callTool(name, args, caller)`). It
    refuses a `write` tool without the `write` scope, catches errors into `ToolResult` errors (and
    `error_log` rows with source `mcp`), and records timing as telemetry `mcp_tool_ms`.
  - Platform tools every app gets for free, all read-only, over tables the platform already owns:
    `status` (environment, git sha, deployed at), `errors` (recent `error_log` + cron heartbeats),
    `telemetry_summary`, `jobs` / `job` (the platform job queue, where the app uses it), `today`
    (the app's `TodaySummary`).
  - Gateway side, in its own package `@platform/gateway`: `createGateway({apps: [{id, prefix,
    title, binding}], ...})`, the OAuth wiring, the stateless MCP handler (`createMcpHandler` from
    `@modelcontextprotocol/server` v2, no Agents SDK), tool federation, the audit log.
- The app adds a few lines: `export { McpEntrypoint } from "./mcp"` in its Worker entry, and its
  tools in `apps/api/src/mcp/*.ts`. Tools call the app's own query and store functions, not its
  HTTP routes, and re-use its zod contracts from `packages/shared`.
- Template: new apps get `apps/api/src/mcp.ts` with the platform tools and an empty product list,
  and a line in `CLAUDE.md`. The gateway gets one binding per app (`{"binding": "APP_FLORI",
  "service": "florilegium-api-staging", "entrypoint": "McpEntrypoint"}`).

Where the gateway lives (decided, Ian, 2026-12-05): **its own small private repo** (`gristleism/personal-gateway`).
The gateway's logic (`createGateway`, OAuth wiring, federation, audit) is written and tested here in
`@platform/gateway`; the gateway repo vendors the platform like an app does and holds only its
`wrangler.jsonc` (the app bindings), the audit-log migration, its deploy workflow and its Cloudflare
secrets. This repo stays a library: it never deploys and holds no credentials.

## Safety

The gateway exposes personal data to any client Ian authorises, and tool results can contain
text from the web (research sources, podcast notes, video transcripts) that a model could read as
instructions. So:

- **Read first.** Phase 1 ships read tools only. Writes come in phase 2, app by app.
- **No destructive tools.** No delete, archive, purge, token minting, raw SQL, secrets or
  deploys, in any phase without a separate decision. Writes are things Ian could undo in the app
  (queue a job, add to an inbox, pause a topic).
- **Annotations on every tool** (`readOnlyHint: true` on reads, `destructiveHint: false` and
  `idempotentHint` on writes), so Claude asks before a write unless Ian sets that tool to
  "always allow". The recommended setting is to keep writes on "ask".
- **Scopes:** `write` is a separate grant; the gateway and the app both check it.
- **Kill switches:** gateway vars `MCP_ENABLED` and `MCP_WRITES`, and per app `MCP_ENABLED`
  (the entrypoint answers "disabled"). Revoking: a gateway route lists and deletes grants and
  static tokens.
- **Audit:** every call is a row in the gateway's D1 (`mcp_calls`: time, client, grant, tool,
  argument summary with long strings cut, outcome, ms; 90-day pruning) and a request log line.
  A tool whose descriptor says `audit: "keys"` (an app's private text, such as a note about a
  person) is logged with only its argument keys, numbers, booleans and id fields; the app's own
  `mcp.tool_called` event does the same (`redactArgs`, v0.25.0).
  A tool `audit_recent` lets Claude show what it did.
- **Limits:** per-grant rate limit (60 calls/min), result size cap (100 KB, longer results are
  paged with cursors), timeouts per tool.
- **Health data** stays read-only through phase 2 except asking research questions and drafting
  plan proposals, which already go through agents and Ian's review in the app. Accepting a
  proposal stays in the app.
- Alpha rules hold: staging only, nothing touching money or outside accounts.

## First tools

Names as Claude sees them (gateway prefix + app name). R = read, W = write (phase 2).

**Gateway (cross-app)**

- R `today_all`: every app's `TodaySummary`, merged like the widget does.
- R `apps_status`: each app's `status` + recent errors + cron heartbeats, one line per app.
- R `audit_recent`: the last gateway calls.

**Better Everyday** (`be_`)

- R `nav`: topics, paths, minutes left today, review forecast, streak (`GET /v1/nav` data).
- R `topic_state`: one topic's modules, concepts and open forks.
- R `topic_setup`: a new topic's setup steps and wait reason.
- R `cards_due` (by topic or ideas), `review_stats` (weekly measures and calibration).
- R `jobs`, `job`, `workers`, `alerts`, `worker_config`: the Mac worker's queue and health.
- R `podcasts`, `videos`, `youtube_channels`, `feed_item`.
- W `topic_create` (the new-topic flow with a request id), `topic_update` (pause, resume, daily
  minutes), `alert_ack`, `job_cancel`, `worker_pause` / `worker_resume`, `video_discover`,
  `youtube_channel_follow`, `video_dismiss`.

**Health** (`health_`)

- R `stack` (items and schedule), `day` (today's check-offs), `research_inbox`, `topics`,
  `topic` (body, sources, questions), `plan` (current version), `workouts` (recent),
  `proposals`, `catalog_search`.
- W `research_add` (link and/or text into the inbox), `topic_ask` (a directed question),
  `topic_refresh`, `plan_propose` (a request for a draft; Ian still accepts in the app).

**Florilegium** (`flori_`): the platform tools from day one; product tools when the app has
data worth reading.

## Direct use ("universal input")

- In Claude: add the gateway once as a custom connector (claude.ai Settings > Connectors, URL
  `https://<gateway>/mcp`); it then works on web, desktop, phone and Cowork. Claude Code:
  `claude mcp add --transport http platform https://<gateway>/mcp`.
- Capture from anywhere (phase 3): `POST /v1/capture {text, url?}` on the gateway with a static
  token, for an iOS share-sheet Shortcut. It stores the item in a gateway inbox and the tool
  `inbox` lets a Claude session route it (a health link to `health_research_add`, a topic idea
  to `be_topic_create`). The gateway does not guess the app itself.

## Phase 2: writes (approved)

Ian, 2026-12-05: "I think I probably would want agents to be able to make changes". This is the
plan for that. Ian approved it as proposed on 2026-12-05 (Health stack writes stay optional, Florilegium `queue_remove` included).

### How a write works

- **Same routes as the app.** A write tool runs the app's own POST/PATCH/PUT route in process,
  like the read tools run its GETs. Each app lists the exact method and path pairs its tools may
  call (`writeApi`); anything else is refused. So a write from Claude goes through the same
  validation, limits and side effects (jobs queued, availability refreshed) as a tap in the app.
- **Logged as an agent.** The in-process request carries the MCP caller, and `actorFromAuth`
  gives `{kind: agent, id: mcp:<client name>, via: mcp}`. Every change the route records in
  `events` then says a model made it, with the gateway's call id as `correlation`, next to the
  `mcp.tool_called` event the registry already writes and the gateway's `mcp_calls` row.
- **Asked first.** Write tools are annotated `destructiveHint: false`, so Claude asks before
  each one unless Ian sets it to "always allow" (recommended: keep "ask").
- **Preview, then confirm, for big ones.** Tools marked *confirm* below answer a call without
  `confirm: true` with a preview of what would happen (what is queued, which limit it uses) and
  change nothing; the same call with `confirm: true` does it. These are the ones that start
  Claude work on the Mac or replace a whole setting.
- **No deletes.** No delete, archive, purge, cancel of a topic setup, import, token or secret
  tool. The one removal offered is taking a film off the queue (one tap to undo), and it is
  listed separately so Ian can say no to it.
- **Switches.** Gateway `MCP_WRITES=1` (staging only) lets a client be granted `mcp:write`; the
  claude.ai connector has to be re-added once to get that grant. Each app also gets
  `MCP_WRITES` (default off), so writes can be turned off per app without touching the gateway.
- **Limits.** The apps' own limits stay (Health's 10 jobs a day, BE's 2 new topics a day and 5
  live topics, the Mac's nightly budget). On top: 30 writes an hour per app through MCP.

### Tools

**Florilegium** (`flo_`)

| Tool | Route | Note |
|---|---|---|
| `title_add` | `POST /v1/titles` | Film, show (TMDB), album (Discogs), book (Hardcover) |
| `diary_log` | `POST /v1/diary` | A viewing or read, with date, rating, like, season |
| `diary_update` | `PATCH /v1/diary/:id` | Fix the date, rating or note |
| `rate` | `PUT /v1/library/:titleId` | Rating and like without a viewing |
| `queue_add` | `PUT /v1/watchlist/:titleId` | Adds the title first when needed |
| `pick` | `POST /v1/picker` | Same filters as the Pick screen |
| `pick_outcome` | `POST /v1/picker/:pickId`, `POST /v1/home/choose` | Chosen or skipped |
| `list_ask` | `POST /v1/lists/agent` | *confirm*: queues an agent list on the Mac |
| `services_set` | `PUT /v1/services` | *confirm*: replaces the whole set |
| `queue_remove` | `DELETE /v1/watchlist/:titleId` | Optional (the one removal) |

**Better Everyday** (`be_`)

| Tool | Route | Note |
|---|---|---|
| `topic_update` | `PATCH /v1/topics/:id` | Pause, resume, daily minutes |
| `alert_ack` | `POST /v1/alerts/:id/ack` | |
| `job_cancel` | `POST /v1/worker/jobs/:id/cancel` | One queued or running job |
| `worker_config` | `PUT /v1/worker/config` | Pause or resume the Mac worker, nightly budget |
| `video_discover`, `podcast_discover` | `POST /v1/videos/discover`, `POST /v1/podcasts/discover` | Look for more for a module |
| `video_update` | `PATCH /v1/videos/:id` | Recommend or dismiss a video |
| `youtube_channel_follow` | `POST /v1/youtube/channels`, `PATCH .../:id` | Follow, ignore, notes |
| `topic_create` | `POST /v1/topics/new` | *confirm*: starts the setup chain on the Mac |

Learning itself (answers, grades, reviews, progress) stays the learner's: no tool writes events
or cards.

**Health** (`health_`)

| Tool | Route | Note |
|---|---|---|
| `research_add` | `POST /v1/research` | A link and/or text into the inbox |
| `topic_ask` | `POST /v1/topics/:id/questions` | A directed question |
| `topic_refresh` | `POST /v1/topics/:id/refresh` | |
| `topic_notes` | `PATCH /v1/topics/:id` | Notes on a topic |
| `plan_propose` | `POST /v1/training/proposals` | A draft only; accepting stays in the app |
| `research_retry` | `POST /v1/research/:id/retry`, question retry | |

Optional, Ian's call: the stack and logs (`item_add`, `item_update` incl. pause, `check_off`,
`workout_log`). The first plan kept them out because dosing data is the most sensitive in any
app; with the event log every change is now attributable and can be put back by hand.

### Order

1. Platform: the in-process write caller with the method/path allow list, the MCP actor on the
   request, the preview/confirm helper, per-app `MCP_WRITES`, the hourly cap; tests. Release.
2. Florilegium (the writes Ian asked for), then turn on `MCP_WRITES=1` at the gateway on staging.
3. Better Everyday.
4. Health.

One PR per app, each with tests that call the tools over RPC and check the `events` rows
(actor `agent`, via `mcp`). Staging only, as in phase 1.

## Phases

1. **Read-only gateway on staging.** Platform kit (contracts, `defineTool`,
   `createMcpEntrypoint`, platform tools, `createGateway`), the gateway Worker with GitHub sign-in,
   audit log; BE and Health export their entrypoints with the read tools above. Tests: the kit
   against an in-memory MCP client; the gateway's OAuth flow end to end in workerd; each app's
   tools in its own vitest suite. Done when Ian connects claude.ai and Claude Code and asks "what
   is left today across my apps".
2. **Writes**, behind `write` scope and the kill switch, one app per PR (approved plan above).
3. **Capture endpoint + Shortcut**, `inbox` tool.
4. Maybe later: MCP resources and prompts (for example a "weekly review" prompt), widget data from
   the gateway, Florilegium's tools.

## Open questions for Ian

1. ~~Sign-in at the authorize step~~: decided, GitHub (2026-12-05).
2. ~~Gateway home~~: decided, its own repo (2026-12-05).
3. ~~Phase 1 read-only on staging, writes later app by app~~: agreed (2026-12-05).
4. ~~Anything that must never be reachable from Claude~~: nothing is off-limits (2026-12-05); the safety rules above still apply.

## Things to check in the build

- ~~MCP server library~~: `@modelcontextprotocol/server` v2's own `createMcpHandler` (stateless,
  2025 and 2026 eras), without the Agents SDK.
- `workers-oauth-provider`'s CIMD support end to end with Claude (DCR as the fallback).
- RPC to a named entrypoint across environments (`staging` env bindings point at `*-staging`
  services) and in local `wrangler dev` (bindings to locally running Workers).
- Better Everyday's D1 reads behind the entrypoint run in the app's isolate, so its `loadNav`
  batch and timeouts stay as they are.
