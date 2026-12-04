/**
 * @platform/worker: the kit an app's own job worker (its `apps/worker`, on the
 * Mac mini) is built on: the claim/heartbeat/complete loop against the app's
 * API (`createJobRoutes` in @platform/api), `runClaude` around the Claude
 * Agent SDK, and `platform-install-launchagent` to keep it running. Job types,
 * prompts and output schemas are the app's. See README.md.
 */
export * from "./worker";
export * from "./claude";
