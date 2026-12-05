import { exports } from "cloudflare:workers";
import { McpToolResult, type McpAppEntrypoint, type McpCaller } from "@app/shared";
import { describe, expect, it } from "vitest";

/** The named entrypoint as the gateway sees it over its service binding (RPC). */
const mcp = (exports as unknown as { McpEntrypoint: McpAppEntrypoint }).McpEntrypoint;
const caller: McpCaller = { userId: "github-1", clientId: "test", scopes: ["mcp:read"] };

describe("McpEntrypoint", () => {
  it("lists the platform tools", async () => {
    expect((await mcp.listTools()).map((t) => t.name)).toEqual([
      "status",
      "errors",
      "telemetry_summary",
      "jobs",
      "job",
      "events_recent",
      "events_sql",
      "sql_schema",
    ]);
  });

  it("answers status over RPC", async () => {
    const result = McpToolResult.parse(await mcp.callTool("status", {}, caller));
    expect(result).toMatchObject({ ok: true, data: { environment: "test", gitSha: "dev" } });
  });
});
