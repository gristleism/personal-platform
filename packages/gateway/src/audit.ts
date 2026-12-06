import { redactArgs, type McpAuditArgs, type McpCaller, type McpToolResult } from "@platform/contracts";

/** The gateway's audit log (`mcp_calls`, migrations/0001_mcp_calls.sql). Never throws. */

export const AUDIT_RETENTION_DAYS = 90;
const STRING_MAX = 200;
const ARGS_MAX = 2000;

/**
 * Arguments with long strings cut, so the log never keeps a pasted document.
 * Under `keys` (the tool's descriptor says so) only keys, numbers, booleans and
 * id fields are kept (`redactArgs`).
 */
export function summariseArgs(args: unknown, audit: McpAuditArgs = "full"): string | null {
  if (args === undefined || args === null) return null;
  if (audit === "keys") args = redactArgs(args);
  const cut = (v: unknown, depth: number): unknown => {
    if (typeof v === "string") return v.length > STRING_MAX ? `${v.slice(0, STRING_MAX)}…(${v.length})` : v;
    if (depth > 4) return "…";
    if (Array.isArray(v)) return v.slice(0, 20).map((x) => cut(x, depth + 1));
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).slice(0, 30).map(([k, x]) => [k, cut(x, depth + 1)]));
    return v;
  };
  try {
    const s = JSON.stringify(cut(args, 0));
    if (s === undefined) return null;
    return s.length > ARGS_MAX ? JSON.stringify({ truncated: true, preview: s.slice(0, ARGS_MAX) }) : s;
  } catch {
    return null;
  }
}

export interface AuditEntry {
  caller: McpCaller;
  tool: string;
  app: string | null;
  access: "read" | "write" | null;
  args: unknown;
  /** The tool's audit mode; absent = `full`. */
  audit?: McpAuditArgs;
  result: McpToolResult;
  ms: number;
  at?: string;
}

export async function recordCall(db: D1Database, e: AuditEntry): Promise<void> {
  try {
    await db
      .prepare(
        `INSERT INTO mcp_calls (at, user_id, client_id, client_name, tool, app, access, args, ok, error_code, ms)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        e.at ?? new Date().toISOString(),
        e.caller.userId,
        e.caller.clientId,
        e.caller.clientName ?? null,
        e.tool,
        e.app,
        e.access,
        summariseArgs(e.args, e.audit),
        e.result.ok ? 1 : 0,
        e.result.ok ? null : e.result.error.code,
        Math.round(e.ms),
      )
      .run();
  } catch (err) {
    console.error(JSON.stringify({ msg: "gateway_audit_failed", error: err instanceof Error ? err.message : String(err) }));
  }
}

export async function recentCalls(db: D1Database, limit: number) {
  const rows = await db
    .prepare(
      `SELECT at, client_name AS clientName, client_id AS clientId, tool, app, access, args, ok, error_code AS errorCode, ms
       FROM mcp_calls ORDER BY at DESC, id DESC LIMIT ?`,
    )
    .bind(limit)
    .all<Record<string, unknown>>();
  return rows.results.map((r) => ({ ...r, ok: r.ok === 1, args: typeof r.args === "string" ? JSON.parse(r.args) : null }));
}

export const pruneAuditStatement = (db: D1Database, nowMs = Date.now()) =>
  db.prepare("DELETE FROM mcp_calls WHERE at < ?").bind(new Date(nowMs - AUDIT_RETENTION_DAYS * 86_400_000).toISOString());
