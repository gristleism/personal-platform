// Thin wrapper: the script lives in the platform tooling package
// (platform/packages/tooling/bin/typegen-check.mjs). Fails when worker-configuration.d.ts no longer
// matches `wrangler types`.
process.env.PLATFORM_API_DIR ??= new URL("..", import.meta.url).pathname;
await import("../../../platform/packages/tooling/bin/typegen-check.mjs");
