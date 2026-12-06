import { z } from "zod";
import { EventRecord } from "./events";

/**
 * Agent memory (platform `docs/memory.md`): short statements about Ian's
 * history across his apps, each with its sources (events in an app's log,
 * another memory, or Ian's own words). Kept in the gateway's D1, read and
 * written through the gateway's `memory_*` tools, and made nightly by the
 * memory worker on the Mac (`memory.nightly` jobs on the gateway's queue).
 */

/** OAuth scope for saving memories. `mcp:write` implies it. */
export const MCP_MEMORY_SCOPE = "mcp:memory";

export const MEMORY_JOB_TYPE = "memory.nightly";
export const MEMORY_TEXT_MAX = 500;
export const MEMORY_SOURCES_MAX = 50;
/** Most ops one nightly run may apply. */
export const MEMORY_OPS_MAX = 300;

export const MemoryKind = z.enum(["fact", "preference", "pattern", "summary", "note"]);
export type MemoryKind = z.infer<typeof MemoryKind>;

/** stated = Ian said it; observed = read straight from events; inferred = a pattern or a guess at a reason. */
export const MemoryConfidence = z.enum(["stated", "observed", "inferred"]);
export type MemoryConfidence = z.infer<typeof MemoryConfidence>;

export const MemoryStatus = z.enum(["active", "ended", "superseded", "retracted"]);
export type MemoryStatus = z.infer<typeof MemoryStatus>;

const LocalDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "a local date YYYY-MM-DD");
const AppId = z.string().regex(/^[a-z][a-z0-9-]{0,63}$/);

export const MemorySource = z.union([
  z.object({ app: AppId, eventId: z.string().min(1).max(200) }).strict(),
  z.object({ memoryId: z.string().min(1).max(64) }).strict(),
  z.object({ said: z.string().min(1).max(1000), saidAt: z.string().optional() }).strict(),
]);
export type MemorySource = z.infer<typeof MemorySource>;

export const MemorySubject = z.object({
  app: AppId,
  type: z.string().min(1).max(64),
  id: z.string().min(1).max(200),
});
export type MemorySubject = z.infer<typeof MemorySubject>;

/** What an agent writes. The gateway fills in id, author, status and times. */
export const MemoryInput = z.object({
  kind: MemoryKind,
  text: z.string().trim().min(1).max(MEMORY_TEXT_MAX),
  apps: z.array(AppId).min(1).max(10),
  subject: MemorySubject.optional(),
  /** Summaries: the local date (`2026-12-05`) or ISO week (`2026-W49`) they cover. */
  period: z.string().regex(/^\d{4}-(\d{2}-\d{2}|W\d{2})$/).optional(),
  validFrom: LocalDate,
  validTo: LocalDate.optional(),
  confidence: MemoryConfidence,
  sources: z.array(MemorySource).min(1).max(MEMORY_SOURCES_MAX),
});
export type MemoryInput = z.infer<typeof MemoryInput>;

export const Memory = MemoryInput.extend({
  id: z.string(),
  seq: z.number().int(),
  status: MemoryStatus,
  supersededBy: z.string().nullable(),
  /** `owner` (Ian, through a session) or `agent:<job or client>`. */
  author: z.string(),
  model: z.string().nullable(),
  client: z.string().nullable(),
  createdAt: z.string(),
  statusAt: z.string().nullable(),
  statusReason: z.string().nullable(),
});
export type Memory = z.infer<typeof Memory>;

export const MemoryConflict = z.object({
  id: z.string(),
  memoryId: z.string().nullable(),
  text: z.string(),
  sources: z.array(MemorySource),
  status: z.enum(["open", "answered", "resolved"]),
  answer: z.string().nullable(),
  createdAt: z.string(),
});
export type MemoryConflict = z.infer<typeof MemoryConflict>;

/** One change a nightly run asks for. */
export const MemoryOp = z.discriminatedUnion("op", [
  z.object({ op: z.literal("create"), memory: MemoryInput }),
  /** The fact stopped being true on `validTo` (the events say so). */
  z.object({ op: z.literal("end"), id: z.string(), validTo: LocalDate, sources: z.array(MemorySource).min(1).max(MEMORY_SOURCES_MAX) }),
  /** Replace an agent's own memory with a better one (never one Ian stated). */
  z.object({ op: z.literal("supersede"), id: z.string(), memory: MemoryInput, reason: z.string().min(1).max(500) }),
  /** The log disagrees with something Ian said: ask him. */
  z.object({
    op: z.literal("conflict"),
    memoryId: z.string().optional(),
    text: z.string().min(1).max(1000),
    sources: z.array(MemorySource).min(1).max(MEMORY_SOURCES_MAX),
  }),
  /** Act on Ian's answer to a conflict: close it (after the other ops that follow from the answer). */
  z.object({ op: z.literal("resolve_conflict"), id: z.string() }),
]);
export type MemoryOp = z.infer<typeof MemoryOp>;

/** What Claude writes in a nightly run (`out/memories.json`). */
export const MemoryNightlyOutput = z.object({ ops: z.array(MemoryOp).max(MEMORY_OPS_MAX) });
export type MemoryNightlyOutput = z.infer<typeof MemoryNightlyOutput>;

/** `GET /v1/memory/context`: what the nightly run starts from. */
export const MemoryContext = z.object({
  date: LocalDate,
  timeZone: z.string(),
  apps: z.array(z.object({ id: z.string(), prefix: z.string(), title: z.string() })),
  /** Last event seq already read, per app id (0 = never). */
  cursors: z.record(z.number().int()),
  active: z.array(Memory),
  conflicts: z.array(MemoryConflict),
});
export type MemoryContext = z.infer<typeof MemoryContext>;

/** `GET /v1/memory/events?app=&afterSeq=`: one page of an app's log, oldest first. */
export const MemoryEventsPage = z.object({ app: z.string(), events: z.array(EventRecord), nextSeq: z.number().int().nullable() });
export type MemoryEventsPage = z.infer<typeof MemoryEventsPage>;

/** `POST /v1/memory/apply`: the run's ops and where it read to. */
export const MemoryApplyRequest = z.object({
  jobId: z.string().min(1),
  ops: z.array(MemoryOp).max(MEMORY_OPS_MAX),
  cursors: z.record(z.number().int().min(0)),
  model: z.string().max(100).optional(),
});
export type MemoryApplyRequest = z.infer<typeof MemoryApplyRequest>;

/** The apply's answer, also the job's output. `rejected` lists ops refused (bad source, Ian's memory, unknown id). */
export const MemoryApplyResult = z.object({
  jobId: z.string(),
  created: z.number().int(),
  ended: z.number().int(),
  superseded: z.number().int(),
  conflicts: z.number().int(),
  resolved: z.number().int(),
  rejected: z.array(z.object({ index: z.number().int(), reason: z.string() })),
  cursors: z.record(z.number().int()),
  /** True when this job had already been applied (a retry): nothing was written. */
  repeated: z.boolean(),
});
export type MemoryApplyResult = z.infer<typeof MemoryApplyResult>;
