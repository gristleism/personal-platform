# personal-platform

Shared platform for Ian's personal apps, extracted from Better Everyday: Sign in with Apple and device
tokens, a Cloudflare Worker + D1 kit (with a background job queue), a job worker kit for the Mac mini, an Expo kit with the are.na-style design system, dev/ops tooling
(verify, merge-when-green, heartbeat, deploy status), and a Copier template for new apps. Features stay in
each app; the platform holds only what every app needs.

## Layout

```
packages/contracts   @platform/contracts  zod schemas of the platform endpoints        (README)
packages/api         @platform/api        Hono-on-Workers kit + migrations/            (README)
packages/ui          @platform/ui         theme + component library (atoms, molecules, layout, forms) (README, DESIGN)
packages/app         @platform/app        Expo / React Native kit: auth, http, errors, telemetry, widget (README)
packages/tooling     @platform/tooling    scripts as bins, platform.config.json, vendoring (README)
packages/worker      @platform/worker     an app's job worker: claim loop, runClaude, LaunchAgent (README)
packages/gateway     @platform/gateway    the MCP gateway Worker: OAuth, /mcp over every app (README; docs/mcp-gateway.md)
tsconfig.base.json, eslint.config.base.mjs  shared configs the packages (and apps) extend
template/ + copier.yml                      Copier template of a new app
scripts/new-app.sh                          make a new app (copier copy + vendor + install)
```

- [packages/contracts/README.md](packages/contracts/README.md)
- [packages/api/README.md](packages/api/README.md)
- [packages/ui/README.md](packages/ui/README.md) and [DESIGN.md](packages/ui/DESIGN.md)
- [packages/app/README.md](packages/app/README.md)
- [packages/tooling/README.md](packages/tooling/README.md)
- [packages/worker/README.md](packages/worker/README.md)
- [packages/gateway/README.md](packages/gateway/README.md) and [docs/mcp-gateway.md](docs/mcp-gateway.md)
- [docs/event-log.md](docs/event-log.md) and [docs/memory.md](docs/memory.md) (agent memory, proposal)

## How apps use it

Each app keeps a **vendored, read-only copy** at `platform/`: exactly this repo's `packages/`,
`tsconfig.base.json` and `eslint.config.base.mjs` at one tag, plus `PLATFORM_VERSION` and
`MANIFEST.sha256`. It is listed in the app's `pnpm-workspace.yaml` (`platform/packages/*`), so apps
import `@platform/*` as workspace packages: no registry, no tokens in EAS or on runners. `pnpm lint` in
the app runs `pnpm platform:check`, which fails when the copy differs from its manifest.

## Make a new app

```
scripts/new-app.sh ~/code/health-tracker --data app_name="Health Tracker"
# answers: app name, slug, token prefix, bundle id, Apple team id, Expo owner, workers.dev subdomain,
# staging/production URLs (derived), D1 name, GitHub repo, Mac runner label, time zone
cd ~/code/health-tracker && pnpm verify
```

It runs `copier copy` from this checkout's HEAD, vendors `platform/` from the same commit (its tag when
HEAD is tagged), copies the platform migrations into `apps/api/migrations`, runs `pnpm install` and
`wrangler types`, and makes a first commit. Add `--defaults` to take every default. The app then needs a
GitHub repo, a runner on the Mac mini with its label, Cloudflare (`scripts/bootstrap-cloudflare.sh`,
secrets `CLOUDFLARE_API_TOKEN`/`CLOUDFLARE_ACCOUNT_ID`, `OWNER_SETUP_TOKEN`) and an EAS project
(`eas init`); its `CLAUDE.md` says how.

## Release

1. Change the platform here (PR, CI green, merge).
2. Tag: list `vX.Y.Z  <note>` in `RELEASES` in the PR that finishes the release (or `vX.Y.Z <sha>  <note>` for a commit already on `main`). After the merge, CI's `Tag releases` job creates the tag on the merge commit once the checks passed (`scripts/tag-releases.sh`; tags never move). Until the tag exists, apps pin `main`'s commit sha (`--ref <sha>`), which `PLATFORM_VERSION` records either way.
3. In each app, in its own PR: `pnpm platform:update --ref vX.Y.Z && pnpm install`, then
   `copier update --trust --vcs-ref vX.Y.Z` for template changes, then `pnpm verify`.

## Rules

- No app product code here: nothing about one app's features (Better Everyday's feed, learning,
  topics, podcasts, videos, tutor, jobs). Generic only; app specifics are passed in as options or config.
- Never edit an app's `platform/` copy: change this repo, tag, update.
- Never commit secrets.

## Checks

`pnpm install && pnpm typecheck && pnpm lint && pnpm test` (all seven packages). CI
(`.github/workflows/ci.yml`, GitHub-hosted) runs those, then generates an app with
`scripts/new-app.sh` and runs its typecheck, lint, API and mobile unit tests and web e2e smoke.

## Known follow-ups

- Better Everyday still runs its in-repo `platform/packages` copy; switching it to vendored mode
  (pinned to `v0.1.0`) is the next step of the extraction plan.
