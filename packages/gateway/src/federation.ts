import {
  MCP_WRITE_SCOPE,
  McpToolDescriptor,
  McpToolResult,
  type McpAppEntrypoint,
  type McpCaller,
} from "@platform/contracts";

/**
 * One MCP tool list made of every app's tools. Each app is a service binding
 * to its `McpEntrypoint`; its tools are shown as `<prefix>_<name>` and calls
 * are forwarded to the owning app with the caller the gateway vouches for.
 */

export interface GatewayAppConfig {
  /** Stable id, also the audit log's `app` column. */
  id: string;
  /** Name prefix, lower snake case: `be` -> `be_nav`. */
  prefix: string;
  /** Human name, shown in titles: "Better Everyday". */
  title: string;
}

export interface GatewayApp extends GatewayAppConfig {
  /** The service binding; undefined when the env lacks it (the app is then reported unreachable). */
  entrypoint: McpAppEntrypoint | undefined;
}

export interface FederatedTool extends McpToolDescriptor {
  app: string;
  /** The app's own name for it. */
  appTool: string;
}

export interface AppListing {
  app: string;
  prefix: string;
  title: string;
  ok: boolean;
  tools: number;
  error?: string;
}

export interface Federation {
  listTools(caller: Pick<McpCaller, "scopes">): Promise<{ tools: FederatedTool[]; apps: AppListing[] }>;
  /** Resolves a federated name to its app and tool, or null. */
  resolve(name: string, caller: Pick<McpCaller, "scopes">): Promise<FederatedTool | null>;
  callTool(name: string, args: unknown, caller: McpCaller): Promise<{ tool: FederatedTool | null; result: McpToolResult }>;
}

const PREFIX = /^[a-z][a-z0-9]{0,11}$/;
export const LIST_CACHE_MS = 60_000;
const DESCRIPTION_MAX = 2000;

const fail = (code: "unknown_tool" | "forbidden" | "unavailable", message: string): McpToolResult => ({
  ok: false,
  error: { code, message },
});

/**
 * `now` is injectable for tests. Listings are cached per app for
 * `LIST_CACHE_MS` in the isolate, so a call does not list every app first.
 */
export function createFederation(apps: GatewayApp[], opts: { now?: () => number; cacheMs?: number } = {}): Federation {
  const now = opts.now ?? Date.now;
  const cacheMs = opts.cacheMs ?? LIST_CACHE_MS;
  const seen = new Set<string>();
  for (const a of apps) {
    if (!PREFIX.test(a.prefix)) throw new Error(`Gateway app prefix ${JSON.stringify(a.prefix)} must match ${PREFIX}`);
    if (seen.has(a.prefix)) throw new Error(`Gateway app prefix ${a.prefix} is used twice`);
    seen.add(a.prefix);
  }
  const cache = new Map<string, { at: number; tools: FederatedTool[] }>();

  async function appTools(app: GatewayApp): Promise<FederatedTool[]> {
    const hit = cache.get(app.id);
    if (hit && now() - hit.at < cacheMs) return hit.tools;
    if (!app.entrypoint) throw new Error("no service binding");
    const raw = await app.entrypoint.listTools();
    const tools: FederatedTool[] = [];
    for (const t of raw) {
      const parsed = McpToolDescriptor.safeParse(t);
      if (!parsed.success) {
        console.warn(JSON.stringify({ msg: "gateway_tool_invalid", app: app.id, tool: (t as { name?: unknown })?.name }));
        continue;
      }
      const d = parsed.data;
      tools.push({
        ...d,
        name: `${app.prefix}_${d.name}`,
        title: `${app.title}: ${d.title}`,
        description: `[${app.title}] ${d.description}`.slice(0, DESCRIPTION_MAX),
        app: app.id,
        appTool: d.name,
      });
    }
    cache.set(app.id, { at: now(), tools });
    return tools;
  }

  const visible = (t: FederatedTool, scopes: string[]) => t.access === "read" || scopes.includes(MCP_WRITE_SCOPE);

  const federation: Federation = {
    async listTools(caller) {
      const settled = await Promise.allSettled(apps.map(appTools));
      const tools: FederatedTool[] = [];
      const listings: AppListing[] = [];
      settled.forEach((s, i) => {
        const app = apps[i]!;
        if (s.status === "fulfilled") {
          tools.push(...s.value.filter((t) => visible(t, caller.scopes)));
          listings.push({ app: app.id, prefix: app.prefix, title: app.title, ok: true, tools: s.value.length });
        } else {
          const error = s.reason instanceof Error ? s.reason.message : String(s.reason);
          console.warn(JSON.stringify({ msg: "gateway_app_unreachable", app: app.id, error }));
          listings.push({ app: app.id, prefix: app.prefix, title: app.title, ok: false, tools: 0, error });
        }
      });
      return { tools, apps: listings };
    },

    async resolve(name, caller) {
      const app = apps.find((a) => name.startsWith(`${a.prefix}_`));
      if (!app) return null;
      const tools = await appTools(app).catch(() => []);
      const tool = tools.find((t) => t.name === name);
      return tool && visible(tool, caller.scopes) ? tool : null;
    },

    async callTool(name, args, caller) {
      const app = apps.find((a) => name.startsWith(`${a.prefix}_`));
      if (!app) return { tool: null, result: fail("unknown_tool", `No tool named ${name}.`) };
      let tools: FederatedTool[];
      try {
        tools = await appTools(app);
      } catch (e) {
        return { tool: null, result: fail("unavailable", `${app.title} is not reachable: ${e instanceof Error ? e.message : String(e)}`) };
      }
      const tool = tools.find((t) => t.name === name) ?? null;
      if (!tool) return { tool: null, result: fail("unknown_tool", `No tool named ${name}.`) };
      if (!visible(tool, caller.scopes)) {
        return { tool, result: fail("forbidden", `${name} changes data and needs the ${MCP_WRITE_SCOPE} scope.`) };
      }
      try {
        const raw = await app.entrypoint!.callTool(tool.appTool, args, caller);
        const result = McpToolResult.safeParse(raw);
        if (!result.success) return { tool, result: fail("unavailable", `${app.title} answered with an invalid result.`) };
        return { tool, result: result.data };
      } catch (e) {
        cache.delete(app.id);
        return { tool, result: fail("unavailable", `${app.title} failed: ${e instanceof Error ? e.message : String(e)}`) };
      }
    },
  };
  return federation;
}
