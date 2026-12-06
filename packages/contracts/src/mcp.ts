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

/**
 * How much of a tool's arguments audit logs keep (the gateway's `mcp_calls`
 * and the app's `mcp.tool_called` event). `full` (the default) keeps them with
 * long strings cut; `keys` keeps the keys, numbers, booleans and the values of
 * id fields (`id`, `ids`, `*Id`, `*Ids`), and replaces every other string with
 * its length, for tools whose arguments are private text (a note about a
 * person).
 */
export const McpAuditArgs = z.enum(["full", "keys"]);
export type McpAuditArgs = z.infer<typeof McpAuditArgs>;

const ID_KEY = /^(id|ids|[a-z][A-Za-z0-9]*Ids?)$/;

/**
 * Arguments as an audit log keeps them under `audit: "keys"`: the same shape,
 * with every string that is not under an id key replaced by `"<redacted N chars>"`.
 * Pure; never throws.
 */
export function redactArgs(args: unknown): unknown {
  const walk = (v: unknown, keepStrings: boolean, depth: number): unknown => {
    if (typeof v === "string") return keepStrings ? (v.length > 200 ? `${v.slice(0, 200)}…` : v) : `<redacted ${v.length} chars>`;
    if (v === null || typeof v !== "object") return v;
    if (depth > 4) return "…";
    if (Array.isArray(v)) return v.slice(0, 20).map((x) => walk(x, keepStrings, depth + 1));
    return Object.fromEntries(Object.entries(v).slice(0, 30).map(([k, x]) => [k, walk(x, ID_KEY.test(k), depth + 1)]));
  };
  return walk(args, false, 0);
}

/** One tool as an app describes it. Schemas are JSON Schema objects (from zod). */
export const McpToolDescriptor = z.object({
  name: z.string().regex(MCP_TOOL_NAME),
  title: z.string().min(1).max(80),
  description: z.string().min(1).max(2000),
  access: McpAccess,
  inputSchema: z.record(z.unknown()),
  outputSchema: z.record(z.unknown()).optional(),
  annotations: McpToolAnnotations,
  /** Absent = `full`. */
  audit: McpAuditArgs.optional(),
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
