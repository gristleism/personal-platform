import { Hono } from "hono";
import { EventActor } from "@platform/contracts";
import type { PlatformBindings, PlatformEnv } from "./env";
import { errorHandler } from "./http";
import { ulid } from "./events";
import { McpToolError, type McpToolContext } from "./mcp";

/**
 * Runs the app's own routes in process for its MCP tools (platform
 * `docs/mcp-gateway.md`), so a tool answers and changes exactly what the REST
 * API does, with the same validation, limits and side effects.
 *
 *   const api = createRouteCaller<Bindings>({
 *     mount: (app) => { app.route("/v1/diary", diaryRoutes); ... },
 *     writes: [["POST", "/v1/diary"], ["PATCH", "/v1/diary/:id"]],
 *   });
 *   run: (ctx, q) => api.read(ctx, "/v1/diary", { limit: q.limit })
 *   run: (ctx, q) => api.write(ctx, "POST", "/v1/diary", { titleId: q.titleId })
 *
 * Every request is authenticated as a `service` token whose actor is the MCP
 * caller (`agent`, `mcp:<client>`, via `mcp`), so `actorFromAuth` (and so
 * every event a route records) names the model. GETs are always allowed;
 * any other method only for a method and path in `writes` (`:name` matches
 * one path segment). Anything else answers 405 and never reaches a route.
 */

export type RouteWriteMethod = "POST" | "PUT" | "PATCH" | "DELETE";
export type RouteQuery = Record<string, string | number | boolean | undefined>;

export interface RouteCallerOptions {
  /** Mounts the app's route modules, as its `index.ts` does after `requireAuth`. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  mount(app: Hono<any>): void;
  /** The method and path pairs write tools may call. */
  writes?: ReadonlyArray<readonly [RouteWriteMethod, string]>;
  /** The token kind the routes see. Default `service`. */
  kind?: string;
}

export interface RouteCaller<E extends PlatformBindings = PlatformBindings> {
  /** `GET path?query`; the parsed JSON body, or a tool error for a non-2xx answer. */
  read(ctx: Pick<McpToolContext<E>, "env" | "actor" | "waitUntil">, path: string, query?: RouteQuery): Promise<unknown>;
  /** A write on the allow list, with a JSON body; same answers as `read`. */
  write(
    ctx: Pick<McpToolContext<E>, "env" | "actor" | "waitUntil">,
    method: RouteWriteMethod,
    path: string,
    body?: unknown,
    query?: RouteQuery,
  ): Promise<unknown>;
  /** Whether `method path` (no query) is allowed. */
  allows(method: string, path: string): boolean;
}

const ACTOR_HEADER = "x-mcp-actor";
const REQUEST_HEADER = "x-mcp-request-id";

const segments = (path: string) => path.split("/").filter(Boolean);

/** `/v1/diary/:id` against `/v1/diary/d_1`: same length, literal segments equal. */
export function pathMatches(pattern: string, path: string): boolean {
  const p = segments(pattern);
  const s = segments(path);
  if (p.length !== s.length) return false;
  return p.every((seg, i) => (seg.startsWith(":") ? s[i]!.length > 0 : seg === s[i]));
}

export function createRouteCaller<E extends PlatformBindings = PlatformBindings>(options: RouteCallerOptions): RouteCaller<E> {
  const writes = options.writes ?? [];
  for (const [m, p] of writes) {
    if (!p.startsWith("/")) throw new Error(`createRouteCaller: write path ${JSON.stringify(p)} must start with /`);
    if (!["POST", "PUT", "PATCH", "DELETE"].includes(m)) throw new Error(`createRouteCaller: method ${m} is not a write`);
  }
  const allows = (method: string, path: string) => {
    const m = method.toUpperCase();
    const clean = path.split("?")[0]!;
    if (m === "GET") return true;
    return writes.some(([wm, wp]) => wm === m && pathMatches(wp, clean));
  };

  const kind = options.kind ?? "service";
  // Only ever called in process (below), so the actor can travel in a header.
  const app = new Hono<PlatformEnv<string, E>>();
  app.use("*", async (c, next) => {
    if (!allows(c.req.method, new URL(c.req.url).pathname)) return c.json({ error: "not_allowed" }, 405);
    const actor = EventActor.parse(JSON.parse(c.req.header(ACTOR_HEADER) ?? "null"));
    c.set("auth", { tokenId: "mcp", tokenName: actor.id, kind, actor });
    c.set("requestId", c.req.header(REQUEST_HEADER) ?? `mcp-${ulid()}`);
    await next();
  });
  options.mount(app);
  app.onError(errorHandler);

  const call = async (
    ctx: Pick<McpToolContext<E>, "env" | "actor" | "waitUntil">,
    method: string,
    path: string,
    body: unknown,
    query: RouteQuery,
  ): Promise<unknown> => {
    if (!allows(method, path)) throw new McpToolError("forbidden", `${method} ${path} is not one of the routes this app lets MCP tools call.`);
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== false) params.set(k, v === true ? "1" : String(v));
    const qs = params.toString();
    const execution = { waitUntil: ctx.waitUntil, passThroughOnException() {}, props: {} } as unknown as ExecutionContext;
    const headers: Record<string, string> = { [ACTOR_HEADER]: JSON.stringify(ctx.actor), [REQUEST_HEADER]: `mcp-${ulid()}` };
    const init: RequestInit = { method, headers };
    if (body !== undefined) {
      init.body = JSON.stringify(body);
      headers["content-type"] = "application/json";
    }
    const req = new Request(`https://mcp.internal${path}${qs ? `?${qs}` : ""}`, init);
    const res = await app.fetch(req, ctx.env, execution);
    const text = await res.text();
    let parsed: unknown = text;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      // not JSON: keep the text
    }
    if (res.ok) return parsed;
    const detail = (typeof parsed === "string" ? parsed : JSON.stringify(parsed)).slice(0, 500);
    if (res.status === 404) throw new McpToolError("not_found", `Not found: ${detail}`);
    if (res.status === 403) throw new McpToolError("forbidden", detail);
    if ([400, 409, 411, 412, 413, 415, 422].includes(res.status)) throw new McpToolError("invalid_input", detail);
    if (res.status === 429 || res.status === 503 || res.status === 507) throw new McpToolError("unavailable", detail);
    // The route's own error handler has already logged a crash: don't log it twice.
    throw new McpToolError("internal", `${method} ${path} answered ${res.status}: ${detail}`);
  };

  return {
    read: (ctx, path, query = {}) => call(ctx, "GET", path, undefined, query),
    write: (ctx, method, path, body, query = {}) => call(ctx, method, path, body, query),
    allows,
  };
}
