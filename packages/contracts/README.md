# @platform/contracts

Zod schemas for the endpoints every platform app has. The API (`@platform/api`) validates with them and
the app kit (`@platform/app`) parses with them; an app's own `packages/shared` re-exports this package.

| file | what |
| --- | --- |
| `src/index.ts` | `HealthResponse` (`GET /health`), `TelemetryEvent` (`POST /v1/telemetry`), and re-exports below |
| `src/appleAuth.ts` | Sign in with Apple: `AppleSignInRequest`/`Response`, `AppleSignInError`, `APPLE_ISSUER`, `APPLE_JWKS_URL` |
| `src/pairing.ts` | device pairing: start/claim/approve requests and responses, code alphabet, `normalizePairingCode`, `formatPairingCode`, TTL, poll interval, max pending |
| `src/today.ts` | home-screen widget: `TodaySummary` v1 (`GET /v1/today`; `TodayRing`, `TodayStreak`, `TodayHighlight`), `WidgetSource` (one keychain item per app), `WIDGET_TOKEN_KIND` (`widget`), `WIDGET_TOKEN_CODE` (`wdg`), `WIDGET_KEYCHAIN_SERVICE` (`personal.widget.sources`) |
| `src/files.ts` | private files: `FileId` (`file_` + 22), `StoredFile`, `DEFAULT_FILE_CONTENT_TYPES`, `DEFAULT_FILE_MAX_BYTES` (20 MB), `JobFilesInput` (`input.files`) |
| `src/jobs.ts` | background jobs: `Job`, `JobStatus`, `JobProgress`, `EnqueueJobRequest`, `JobListQuery`/`Response`, `ClaimRequest`/`Response`, `HeartbeatRequest`, `CompleteRequest`, `FailRequest`, `WORKER_TOKEN_KIND` (`worker`), `WORKER_TOKEN_CODE` (`wkr`), `CLAIM_WAIT_MAX_SECONDS` (25) |
| `src/mcp.ts` | MCP tools between an app's `McpEntrypoint` and the gateway: `McpToolDescriptor`, `McpAccess`, `McpToolAnnotations`, `McpCaller`, `McpToolResult`, `McpErrorCode`, `McpAppEntrypoint`, `MCP_READ_SCOPE`/`MCP_WRITE_SCOPE`, `MCP_TOOL_NAME`, `MCP_RESULT_MAX_CHARS` |
| `src/time.ts` | local calendar days in an IANA zone (no zod, `Intl` only): `localDate(at, tz)`, `localParts`, `localTime`, `zonedTimeToUtc(date, time, tz)` (DST-safe), `zoneOffsetMs`, `addLocalDays`, `daysBetweenDates`, `weekdayOf`, `startOfLocalDay`/`endOfLocalDay` (UTC ISO bounds), `cutDate(at, tz, hour)` (days cut at an hour, e.g. 3 AM), `isValidTimeZone`; tests `test/time.test.ts` |
| `src/errors.ts` | error log: `ErrorLogEntry`, `CronRun`, `ErrorListQuery`/`Response`, `ErrorReport(Request)`, size limits |

Change a contract here first, then the API and the app. Checks: `pnpm --filter @platform/contracts typecheck`, `lint`, `test`.
