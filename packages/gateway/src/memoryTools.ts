import { z } from "zod";
import {
  MCP_MEMORY_SCOPE,
  MCP_WRITE_SCOPE,
  MEMORY_TEXT_MAX,
  MemoryInput,
  MemoryKind,
  MemorySource,
  type McpCaller,
  type McpToolDescriptor,
} from "@platform/contracts";
import { mcpActor, runReadOnlySql, SqlRefused, type EventLog } from "@platform/api";
import type { Federation, GatewayAppConfig } from "./federation";
import {
  answerConflict,
  applyOne,
  getMemory,
  memoryBrief,
  memoryChain,
  MemoryRefused,
  retractMemory,
  searchMemories,
  type EventChecker,
  type MemoryAuthor,
  type WriteContext,
} from "./memory";

/** A gateway tool: its descriptor, the scope it needs beyond `mcp:read`, and what it does. */
export interface OwnTool {
  descriptor: McpToolDescriptor;
  /** Needed besides mcp:read (`mcp:write` always satisfies it). */
  scope?: string;
  run(args: Record<string, unknown>): Promise<unknown>;
}

export interface MemoryToolsContext {
  db: D1Database;
  federation: Federation;
  caller: McpCaller;
  /** The apps that keep memories (not those bound with `memory: "none"`). */
  apps: (GatewayAppConfig & { privateMemory?: boolean })[];
  /** Apps bound with `memory: "none"`: memories naming them are refused. */
  noMemoryApps?: string[];
  events: EventLog;
  /** The gateway's env, for the event log's time zone. */
  env: Record<string, unknown>;
}

/** The memory tables, for `memory_sql`. */
export const MEMORY_TABLES = ["memories", "memory_sources", "memory_conflicts", "memory_cursors", "memory_runs"] as const;

/** Asks each app's `events_sql` which of the ids exist (50 per call). */
export function federationEventChecker(federation: Federation, apps: GatewayAppConfig[], caller: McpCaller): EventChecker {
  return async (app, ids) => {
    const cfg = apps.find((a) => a.id === app);
    if (!cfg) throw new MemoryRefused(`Unknown app ${app}; sources name an app by its id (${apps.map((a) => a.id).join(", ")}).`);
    const found = new Set<string>();
    for (let i = 0; i < ids.length; i += 50) {
      const chunk = ids.slice(i, i + 50);
      const { result } = await federation.callTool(
        `${cfg.prefix}_events_sql`,
        { sql: `SELECT id FROM events WHERE id IN (${chunk.map(() => "?").join(",")})`, params: chunk, limit: 500 },
        caller,
      );
      if (!result.ok) throw new MemoryRefused(`Could not check events in ${app}: ${result.error.message}`);
      for (const r of ((result.data as { rows?: { id: unknown }[] }).rows ?? [])) found.add(String(r.id));
    }
    return found;
  };
}

const schema = (o: Record<string, unknown>, required: string[] = []) => ({ type: "object", properties: o, ...(required.length ? { required } : {}) });
const str = (description: string, extra: Record<string, unknown> = {}) => ({ type: "string", description, ...extra });
const SOURCES_SCHEMA = {
  type: "array",
  minItems: 1,
  maxItems: 50,
  description: "Where it comes from: {app, eventId} (an event in that app's log, by app id), or {memoryId}.",
  items: { type: "object" },
};
const MEMORY_SCHEMA_PROPS = {
  kind: { type: "string", enum: MemoryKind.options },
  text: str("One to three plain sentences.", { maxLength: MEMORY_TEXT_MAX }),
  apps: { type: "array", items: { type: "string" }, description: "App ids it is about (better-everyday, health, ...)." },
  subject: { type: "object", description: "Optional entity it is about: {app, type, id}, as in the event log." },
  period: str("Summaries only: the local date or ISO week (2026-W49) covered."),
  validFrom: str("Local date it became true (YYYY-MM-DD)."),
  validTo: str("Local date it stopped being true, if it has."),
};

const parse = <S extends z.ZodTypeAny>(s: S, v: unknown): z.output<S> => {
  const r = s.safeParse(v);
  if (!r.success) throw new MemoryRefused(r.error.issues.map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join("; "));
  return r.data;
};

export function memoryTools(o: MemoryToolsContext): OwnTool[] {
  const read = { readOnlyHint: true, openWorldHint: false };
  const save = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };
  const privateApps = o.apps.filter((a) => a.privateMemory).map((a) => a.id);
  const client = o.caller.clientName ?? o.caller.clientId;
  const writer = (who: Omit<MemoryAuthor, "client">): WriteContext => ({
    db: o.db,
    who: { ...who, client },
    checkEvents: federationEventChecker(o.federation, o.apps, o.caller),
    noMemoryApps: o.noMemoryApps ?? [],
    event: (input) => o.events.statement(o.db, o.env as never, mcpActor(o.caller), input),
  });
  const owner = () => writer({ author: "owner", mayQuoteOwner: true });
  const agent = () => writer({ author: `agent:mcp:${client}`, mayQuoteOwner: false });
  const said = (text: unknown) => ({ said: parse(z.string().min(1).max(1000), text), saidAt: new Date().toISOString() });

  return [
    {
      descriptor: {
        name: "memory_brief",
        title: "Memory: what to know first",
        description:
          "Call this at the start: what agents remember about Ian across his apps (what he told them, his preferences, current facts, the latest summaries, " +
          "questions waiting for him), each with its sources. Private apps (Health) are left out unless named in `apps`.",
        access: "read",
        inputSchema: schema({ apps: { type: "array", items: { type: "string" } }, limit: { type: "integer", minimum: 1, maximum: 100, default: 40 } }),
        annotations: read,
      },
      run: async (a) => {
        const apps = parse(z.array(z.string()).max(20).optional(), a.apps);
        const limit = parse(z.number().int().min(1).max(100).default(40), a.limit);
        return memoryBrief(o.db, { apps, privateApps, limit, maxChars: 4000 });
      },
    },
    {
      descriptor: {
        name: "memory_search",
        title: "Memory: search",
        description:
          "Searches memories by words and filters. asOf (a local date) answers what was believed true then; includeInactive adds ended, superseded and retracted ones.",
        access: "read",
        inputSchema: schema({
          q: str("Words to look for."),
          apps: { type: "array", items: { type: "string" } },
          kind: { type: "string", enum: MemoryKind.options },
          subject: { type: "object", description: "{app, type?, id?}" },
          asOf: str("YYYY-MM-DD"),
          includeInactive: { type: "boolean" },
          limit: { type: "integer", minimum: 1, maximum: 100, default: 20 },
        }),
        annotations: read,
      },
      run: async (a) => {
        const s = parse(
          z.object({
            q: z.string().max(200).optional(),
            apps: z.array(z.string()).max(20).optional(),
            kind: MemoryKind.optional(),
            subject: z.object({ app: z.string(), type: z.string().optional(), id: z.string().optional() }).optional(),
            asOf: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
            includeInactive: z.boolean().optional(),
            limit: z.number().int().min(1).max(100).default(20),
          }),
          a,
        );
        return { memories: await searchMemories(o.db, s) };
      },
    },
    {
      descriptor: {
        name: "memory_get",
        title: "Memory: one, with its sources",
        description: "One memory with its sources expanded (the cited events, read from their apps) and its history (what it replaced, what replaced it).",
        access: "read",
        inputSchema: schema({ id: str("mem_...") }, ["id"]),
        annotations: read,
      },
      run: async (a) => {
        const id = parse(z.string(), a.id);
        const m = await getMemory(o.db, id);
        if (!m) throw new MemoryRefused(`No memory ${id}.`);
        const byApp = new Map<string, string[]>();
        for (const s of m.sources) if ("eventId" in s) byApp.set(s.app, [...(byApp.get(s.app) ?? []), s.eventId]);
        const events: unknown[] = [];
        for (const [app, ids] of byApp) {
          const cfg = o.apps.find((x) => x.id === app);
          if (!cfg) continue;
          const { result } = await o.federation.callTool(
            `${cfg.prefix}_events_sql`,
            { sql: `SELECT * FROM events WHERE id IN (${ids.slice(0, 50).map(() => "?").join(",")})`, params: ids.slice(0, 50), limit: 50 },
            o.caller,
          );
          if (result.ok) events.push(...((result.data as { rows?: unknown[] }).rows ?? []).map((r) => ({ app, ...(r as object) })));
        }
        return { memory: m, events, history: await memoryChain(o.db, id) };
      },
    },
    {
      descriptor: {
        name: "memory_sql",
        title: "Memory: SQL",
        description: `One read-only SQLite query (SELECT or WITH) over the memory tables: ${MEMORY_TABLES.join(", ")} (memories.apps is a JSON array).`,
        access: "read",
        inputSchema: schema(
          {
            sql: { type: "string", minLength: 1, maxLength: 10000 },
            params: { type: "array", items: { type: ["string", "number", "null"] }, maxItems: 50 },
            limit: { type: "integer", minimum: 1, maximum: 500, default: 100 },
          },
          ["sql"],
        ),
        annotations: read,
      },
      run: async (a) => {
        const q = parse(
          z.object({
            sql: z.string().min(1).max(10000),
            params: z.array(z.union([z.string(), z.number(), z.null()])).max(50).optional(),
            limit: z.number().int().min(1).max(500).default(100),
          }),
          a,
        );
        // Only the memory tables: the gateway's D1 also holds tokens, jobs and the call audit.
        const { results } = await o.db.prepare("SELECT name FROM sqlite_master WHERE type IN ('table', 'view')").all<{ name: string }>();
        const allowed = new Set<string>([...MEMORY_TABLES, "memories_fts"]);
        const others = new Set(results.map((r) => r.name.toLowerCase()).filter((n) => !allowed.has(n) && !n.startsWith("memories_fts")));
        const words = [...q.sql.toLowerCase().matchAll(/[a-z_][a-z0-9_]*|'([^']*)'|"([^"]*)"|`([^`]*)`|\[([^\]]*)\]/g)].map((m) => m[1] ?? m[2] ?? m[3] ?? m[4] ?? m[0]);
        const other = words.find((w) => others.has(w));
        if (other) throw new MemoryRefused(`memory_sql reads only the memory tables; ${other} is not one.`);
        try {
          return await runReadOnlySql(o.db, q);
        } catch (e) {
          if (e instanceof SqlRefused) throw new MemoryRefused(e.message);
          throw e;
        }
      },
    },
    {
      descriptor: {
        name: "memory_note",
        title: "Memory: remember what Ian said",
        description:
          "Saves something Ian told you to remember, in his words (`said`), as a stated memory. Ask him first (\"Shall I remember that?\"). " +
          "Agents never override it. Name the apps it is about.",
        access: "write",
        inputSchema: schema(
          {
            text: MEMORY_SCHEMA_PROPS.text,
            said: str("Ian's own words, quoted."),
            kind: { type: "string", enum: ["note", "preference", "fact"], default: "note" },
            apps: MEMORY_SCHEMA_PROPS.apps,
            subject: MEMORY_SCHEMA_PROPS.subject,
            validFrom: MEMORY_SCHEMA_PROPS.validFrom,
          },
          ["text", "said", "apps"],
        ),
        annotations: save,
      },
      scope: MCP_MEMORY_SCOPE,
      run: async (a) => {
        const today = new Date().toISOString().slice(0, 10);
        const memory = parse(MemoryInput, {
          kind: a.kind ?? "note",
          text: a.text,
          apps: a.apps,
          subject: a.subject,
          validFrom: a.validFrom ?? today,
          confidence: "stated",
          sources: [said(a.said)],
        });
        return { id: await applyOne(owner(), { op: "create", memory }) };
      },
    },
    {
      descriptor: {
        name: "memory_write",
        title: "Memory: save an observation",
        description:
          "Saves something you worked out from the apps' event logs, citing the events ({app, eventId}). Confidence observed (read straight from events) or inferred (a pattern or a reason). " +
          "Only what a future session would otherwise have to dig for; single events are not memories.",
        access: "write",
        inputSchema: schema(
          { ...MEMORY_SCHEMA_PROPS, confidence: { type: "string", enum: ["observed", "inferred"] }, sources: SOURCES_SCHEMA },
          ["kind", "text", "apps", "validFrom", "confidence", "sources"],
        ),
        annotations: save,
      },
      scope: MCP_MEMORY_SCOPE,
      run: async (a) => {
        const memory = parse(MemoryInput.extend({ confidence: z.enum(["observed", "inferred"]), sources: z.array(MemorySource).min(1).max(50) }), a);
        return { id: await applyOne(agent(), { op: "create", memory }) };
      },
    },
    {
      descriptor: {
        name: "memory_correct",
        title: "Memory: correct one",
        description:
          "Ian says a memory is wrong or out of date: saves the corrected text as a new stated memory, in his words, that replaces the old one (the old one is kept, marked superseded).",
        access: "write",
        inputSchema: schema({ id: str("mem_..."), text: MEMORY_SCHEMA_PROPS.text, said: str("Ian's own words."), reason: str("Why, briefly.") }, ["id", "text", "said"]),
        annotations: save,
      },
      scope: MCP_MEMORY_SCOPE,
      run: async (a) => {
        const id = parse(z.string(), a.id);
        const old = await getMemory(o.db, id);
        if (!old) throw new MemoryRefused(`No memory ${id}.`);
        const memory = parse(MemoryInput, {
          kind: old.kind,
          text: a.text,
          apps: old.apps,
          subject: old.subject,
          period: old.period,
          validFrom: old.validFrom,
          validTo: old.validTo,
          confidence: "stated",
          sources: [said(a.said), { memoryId: id }],
        });
        const reason = parse(z.string().min(1).max(500).default("corrected by Ian"), a.reason);
        return { id: await applyOne(owner(), { op: "supersede", id, memory, reason }) };
      },
    },
    {
      descriptor: {
        name: "memory_end",
        title: "Memory: no longer true",
        description: "A fact stopped being true (it was right until then): sets its end date. Cite the events that show it, or Ian's words (`said`).",
        access: "write",
        inputSchema: schema({ id: str("mem_..."), validTo: str("YYYY-MM-DD"), sources: SOURCES_SCHEMA, said: str("Ian's own words, if he said it.") }, ["id", "validTo"]),
        annotations: save,
      },
      scope: MCP_MEMORY_SCOPE,
      run: async (a) => {
        const fromIan = a.said !== undefined;
        const sources = parse(z.array(MemorySource).max(50).default([]), a.sources);
        if (fromIan) sources.push(said(a.said));
        const op = parse(z.object({ id: z.string(), validTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }), a);
        if (!sources.length) throw new MemoryRefused("Cite the events that show it ended, or Ian's words.");
        return { id: await applyOne(fromIan ? owner() : agent(), { op: "end", ...op, sources }) };
      },
    },
    {
      descriptor: {
        name: "memory_retract",
        title: "Memory: forget one",
        description:
          "Takes a memory out of use: it was wrong, or Ian asked to forget it (then pass his words as `said`, and also save a memory_note saying what not to remember, so it is not worked out again). " +
          "Only Ian can retract what he stated.",
        access: "write",
        inputSchema: schema({ id: str("mem_..."), reason: str("Why."), said: str("Ian's own words, if he asked.") }, ["id", "reason"]),
        annotations: { ...save, destructiveHint: true },
      },
      scope: MCP_MEMORY_SCOPE,
      run: async (a) => {
        const id = parse(z.string(), a.id);
        const reason = parse(z.string().min(1).max(500), a.reason);
        await retractMemory(a.said !== undefined ? owner() : agent(), id, a.said !== undefined ? `${reason} (Ian: ${said(a.said).said})` : reason);
        return { id, status: "retracted" };
      },
    },
    {
      descriptor: {
        name: "memory_conflict_answer",
        title: "Memory: answer a question",
        description: "Ian's answer to a memory conflict (the log disagreed with something he said); the next nightly run acts on it.",
        access: "write",
        inputSchema: schema({ id: str("mcf_..."), answer: str("Ian's answer, in his words.") }, ["id", "answer"]),
        annotations: save,
      },
      scope: MCP_MEMORY_SCOPE,
      run: async (a) => {
        const id = parse(z.string(), a.id);
        await answerConflict(owner(), id, parse(z.string().min(1).max(1000), a.answer));
        return { id, status: "answered" };
      },
    },
  ];
}

/** Whether a caller may use a gateway tool. */
export const allowedTool = (t: OwnTool, scopes: string[]) => !t.scope || scopes.includes(t.scope) || scopes.includes(MCP_WRITE_SCOPE);
