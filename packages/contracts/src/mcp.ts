import { z } from "zod";

/**
 * MCP tools: what an app's Worker offers the gateway (`docs/mcp-gateway.md`).
 * The gateway lists each app's tools over a service binding to the app's
 * `McpEntrypoint` (a named WorkerEntrypoint, never reachable from the
 * internet), prefixes their names and forwards calls with an `McpCaller`.
 */

/** OAuth scopes the gateway grants. `read` is needed for any access; `write` for tools that change data. */
export const MCP_READ_SCOPE = "mcp:read";
export const MCP_WRITE_SCOPE = "mcp:write";

/** What a tool does to the app's data. A `write` tool needs the caller's `mcp:write` scope. */
export const McpAccess = z.enum(["read", "write"]);
export type McpAccess = z.infer<typeof McpAccess>;

/** Tool names: lower snake case, short enough to keep under 64 characters once the gateway adds `<prefix>_`. */
export const MCP_TOOL_NAME = /^[a-z][a-z0-9_]{0,47}$/;

/** MCP tool annotations (hints to the client, never a security boundary). */
export const McpToolAnnotations = z.object({
  readOnlyHint: z.boolean().optional(),
  destructiveHint: z.boolean().optional(),
  idempotentHint: z.boolean().optional(),
  openWorldHint: z.boolean().optional(),
});
export type McpToolAnnotations = z.infer<typeof McpToolAnnotations>;

/** One tool as an app describes it. Schemas are JSON Schema objects (from zod). */
export const McpToolDescriptor = z.object({
  name: z.string().regex(MCP_TOOL_NAME),
  title: z.string().min(1).max(80),
  description: z.string().min(1).max(2000),
  access: McpAccess,
  inputSchema: z.record(z.unknown()),
  outputSchema: z.record(z.unknown()).optional(),
  annotations: McpToolAnnotations,
});
export type McpToolDescriptor = z.infer<typeof McpToolDescriptor>;

/** Who is calling, as the gateway vouches for it. Apps trust it because only the gateway holds the binding. */
export const McpCaller = z.object({
  /** The gateway's user id, e.g. `github-7738663`. */
  userId: z.string(),
  /** OAuth client id (a CIMD URL or a registered id). */
  clientId: z.string(),
  clientName: z.string().optional(),
  scopes: z.array(z.string()),
});
export type McpCaller = z.infer<typeof McpCaller>;

export const McpErrorCode = z.enum([
  "unknown_tool",
  "invalid_input",
  "forbidden",
  "disabled",
  "not_found",
  "too_large",
  "unavailable",
  "internal",
]);
export type McpErrorCode = z.infer<typeof McpErrorCode>;

/** A tool call's outcome. `data` is the structured result, `text` its rendering for the model. */
export const McpToolResult = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), data: z.unknown(), text: z.string() }),
  z.object({ ok: z.literal(false), error: z.object({ code: McpErrorCode, message: z.string() }) }),
]);
export type McpToolResult = z.infer<typeof McpToolResult>;

/** Longest rendered result an app returns; tools page larger answers with a cursor. */
export const MCP_RESULT_MAX_CHARS = 100_000;

/** The RPC surface of an app's `McpEntrypoint`, as the gateway calls it over the service binding. */
export interface McpAppEntrypoint {
  listTools(): Promise<McpToolDescriptor[]>;
  callTool(name: string, args: unknown, caller: McpCaller): Promise<McpToolResult>;
}
