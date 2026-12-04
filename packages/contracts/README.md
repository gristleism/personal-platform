# @platform/contracts

Zod schemas for the endpoints every platform app has. The API (`@platform/api`) validates with them and
the app kit (`@platform/app`) parses with them; an app's own `packages/shared` re-exports this package.

| file | what |
| --- | --- |
| `src/index.ts` | `HealthResponse` (`GET /health`), `TelemetryEvent` (`POST /v1/telemetry`), and re-exports below |
| `src/appleAuth.ts` | Sign in with Apple: `AppleSignInRequest`/`Response`, `AppleSignInError`, `APPLE_ISSUER`, `APPLE_JWKS_URL` |
| `src/pairing.ts` | device pairing: start/claim/approve requests and responses, code alphabet, `normalizePairingCode`, `formatPairingCode`, TTL, poll interval, max pending |
| `src/errors.ts` | error log: `ErrorLogEntry`, `CronRun`, `ErrorListQuery`/`Response`, `ErrorReport(Request)`, size limits |

Change a contract here first, then the API and the app. Checks: `pnpm --filter @platform/contracts typecheck`, `lint`.
