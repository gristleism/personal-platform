import { WorkerEntrypoint } from "cloudflare:workers";
import { createMcpEntrypoint, createToolRegistry } from "@platform/api";
import type { Bindings } from "./env";

/**
 * The app's MCP tools, offered to the personal gateway (platform
 * `docs/mcp-gateway.md`) through a service binding to `McpEntrypoint`. It is
 * a named entrypoint: only Workers in this Cloudflare account with a binding
 * to it can call it, never the internet. Add the app's own read tools to
 * `tools` (one file per area under `src/mcp/`), using `defineTool` from
 * `@platform/api` and the contracts in `packages/shared`.
 */
export const mcpTools = createToolRegistry<Bindings>({
  tools: [],
  platformTools: { telemetry: true, jobs: true },
});

export class McpEntrypoint extends createMcpEntrypoint(WorkerEntrypoint, mcpTools) {}
