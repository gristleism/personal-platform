# personal-platform

The shared base of Ian's personal apps (Better Everyday, the health tracker, ...). pnpm workspace of seven
packages plus a Copier template. Read `README.md` first; each package has a README.

- `packages/contracts` (`@platform/contracts`): zod schemas of the platform endpoints (health, telemetry, errors, Sign in with Apple, pairing, the widget's `TodaySummary` + `WidgetSource`, background jobs: `Job`, claim/heartbeat/complete/fail, `WORKER_TOKEN_KIND`) and `src/time.ts`, the local-day helpers every side uses (`localDate`, `zonedTimeToUtc`, `addLocalDays`, `cutDate`, ...). Change a contract here first.
- `packages/api` (`@platform/api`): Hono-on-Workers kit (request log, CORS, body limits, `/health`, bearer tokens via `createTokenAuth`, Apple, pairing, error log + cron/queue recording, telemetry, `createTodayRoute` + `widgetTokenRestriction` for the home-screen widget, `createJobRoutes` + `enqueueJob` + `workerTokenRestriction` for background jobs, `createFileRoutes` for private files in R2 (`/v1/files`, and a job's `input.files` for its worker), MCP tools for the gateway (`defineTool`, `createToolRegistry`, `createMcpEntrypoint`), the event log (`createEventLog`, `docs/event-log.md`), helpers) and `migrations/` (the platform tables; new apps copy them; an existing app copies a new one in under its next free number, e.g. `0006_jobs.sql` as Health's `0007_jobs.sql`).
- `packages/ui` (`@platform/ui`): the component library every app builds its screens from (design and phases: `packages/ui/DESIGN.md`; Marginalia is the reference design). `src/theme/tokens.ts` holds the design system's visual values (are.na reference); `ThemeProvider`, `useSurfaceTheme`/`useStyles`, light/dark preference; layers `src/atoms`, `src/molecules`, `src/layout` and `src/forms`, each with snapshot tests in light, dark and the inverted surface (`src/testing/render.tsx` `snapshotLooks`); drawn icons in `src/icons` (separate entry, needs react-native-svg); `themeRules` in `eslint/theme.js` enforces that apps use tokens (an app's own values go in its `apps/mobile/src/theme/appTokens.ts`, the only other file `themeRules({tokenFiles})` exempts). Depends on nothing of ours. A snapshot change is a visual change: say so in the PR.
- `packages/app` (`@platform/app`): Expo kit: storage re-export, auth (session, Apple, pairing, `SignInScreen`), widget sources (`@platform/app/widget`: iOS keychain items the home-screen widget reads; `startWidget` wires them into the session; `/widget/reload` for the hosting app), the widget extension's Swift source (`packages/app/ios-widget/`, symlinked from the hosting app's `targets/widget/`, configured by its Info.plist), base HTTP, error/telemetry reporters, an offline send queue (`@platform/app/outbox`: `createOutbox`), screen data hooks (`/data`: `useLoad`, `usePoll`, `createChangeBus`), local reminders (`/notifications`: `createLocalReminders`), the root error screen (`/RootError`), web test hooks. Its old `theme`, `primitives`, `storage` and `eslint` paths re-export `@platform/ui`.
- `packages/tooling` (`@platform/tooling`): dependency-free Node/bash bins configured by the app's `platform.config.json` (verify, merge-when-green, ci-plan, heartbeat, deploy-status, check-migrations, typegen-check, smoke, staging-check, bootstrap-cloudflare, build-ios-asc) and `platform-vendor` (an app's `platform/` copy: `update`, `check`, `status`; `src/vendor.mjs`).
- `packages/worker` (`@platform/worker`): Node 22 kit for an app's own job worker on the Mac mini (`apps/worker`): `createWorker` (long-poll claim, heartbeats, output schema check, complete/fail, backoff, graceful stop), `runClaude` (Claude Agent SDK `query()` in a per-job folder, returns the JSON files in `out/`; the SDK is not a dependency here: the app's worker installs it), `platform-install-launchagent` (LaunchAgent plist), and the Mac upkeep: the data-drive check before claims (`dataDir`), redacting JSON logs with rotation, 1Password through `op`, self-update while idle (`selfUpdate`, `bin/self-update.sh`). Job types, prompts and schemas stay in the app.
- `packages/gateway` (`@platform/gateway`): the personal MCP gateway Worker (design `docs/mcp-gateway.md`): OAuth with GitHub sign-in (`@cloudflare/workers-oauth-provider`), one `/mcp` endpoint (`@modelcontextprotocol/server` v2) federating every app's tools over service bindings to each app's `McpEntrypoint`, audit log (`migrations/0001_mcp_calls.sql`), and agent memory (`docs/memory.md`: `memory_*` tools, `mcp:memory` scope, a job queue with `/v1/memory/*` for the Mac's memory worker at `./memoryWorker`; on with `MEMORY_ENABLED=1`). Pure parts at `.`, `createGateway` at `./worker`. Deployed from its own repo, `gristleism/personal-gateway`, which is only config; this repo never deploys.
- `template/` + `copier.yml`: a new app (`apps/api`, `apps/mobile`, `packages/shared`, `scripts/`, workflows, `platform.config.json`, `CLAUDE.md`). Files ending `.jinja` are rendered; GitHub expressions in workflow templates sit inside `{% raw %}` blocks. The template never contains the vendored files: `scripts/new-app.sh <dest> [copier args]` copies, vendors, copies the migrations, installs and runs `wrangler types`.

## Rules

- No app product code: nothing about Better Everyday's feed, learning, topics, podcasts, videos, tutor, jobs, or any other app's features. App specifics are options, config or template answers.
- These files are vendored into apps byte for byte (`packages/`, `tsconfig.base.json`, `eslint.config.base.mjs`), so a change here reaches every app at its next `pnpm platform:update`. Keep behaviour stable: token prefixes, error codes, SQL tables and routes do not change without a migration plan for every app.
- Paths inside packages are relative to the package or to the repo root two levels up (`../../tsconfig.base.json`); the same holds in an app's `platform/`.
- Never commit secrets.

## Verify

```
pnpm install
pnpm typecheck && pnpm lint && pnpm test           # all seven packages
scripts/new-app.sh /tmp/demo-app --defaults --data app_name="Demo App"
cd /tmp/demo-app && pnpm typecheck && pnpm lint && pnpm test && pnpm test:e2e
```

`new-app.sh` uses this checkout's last commit (commit first). In a cloud session use the preinstalled Chromium (the template's Playwright config picks `/opt/pw-browsers/chromium` when it exists; do not run `playwright install`). The template's e2e serves on port 4273. CI (`.github/workflows/ci.yml`, ubuntu-latest, free minutes) does the same on every PR and push to main.

## Release

Releases are tagged by CI: add a line `vX.Y.Z  <note>` to `RELEASES` in the PR that finishes the release (or `vX.Y.Z <sha>  <note>` for a commit already on `main`); after the merge, CI's `Tag releases` job (on a push to `main`, after the checks) creates the tag on that PR's merge commit (`scripts/tag-releases.sh`; tags are never moved, a PR's CI dry-runs the file). Claude sessions still cannot push tags themselves. Until the tag exists, pin apps to `main`'s commit sha. Apps pick it up with `pnpm platform:update --ref <vX.Y.Z or sha> && pnpm install` and `copier update --trust --vcs-ref vX.Y.Z`, each in its own PR merged with its own `scripts/merge-when-green.sh`.

## Known follow-ups

- In an app the vendored packages' own tests run as part of `pnpm test` (they verify the copy; about 10 s).
