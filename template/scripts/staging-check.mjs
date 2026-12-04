// Thin wrapper: the script lives in the platform tooling package
// (platform/packages/tooling/bin/staging-check.mjs). Configuration: platform.config.json.
process.env.PLATFORM_ROOT ??= new URL("..", import.meta.url).pathname;
await import("../platform/packages/tooling/bin/staging-check.mjs");
