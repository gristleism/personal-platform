import {
  Memory,
  MemoryConflict,
  MemoryInput,
  MemorySource,
  type EventActor,
  type MemoryApplyResult,
  type MemoryOp,
  type MemoryStatus,
} from "@platform/contracts";
import { ulid } from "@platform/api";

/**
 * The memory store (docs/memory.md) over the gateway's D1
 * (`migrations/0002_memory.sql`). Pure SQL plus the rules: every memory has a
 * checked source, text is never edited (corrections supersede), and agents
 * never supersede, end or retract what Ian stated.
 */

/** Who writes: Ian through a session (`owner`), a session's model, or a nightly job. */
export interface MemoryAuthor {
  author: string;
  model?: string | null;
  client?: string | null;
  jobId?: string | null;
  /** May cite Ian's words (`said`): only tools a session calls when Ian says something. */
  mayQuoteOwner: boolean;
}

/** Which of `ids` exist in that app's event log. */
export type EventChecker = (app: string, ids: string[]) => Promise<Set<string>>;

/** Writes a gateway event (`memory.created`, ...) in the same batch. */
export type EventStatement = (input: { type: string; entity: { type: string; id: string }; payload: Record<string, unknown> }) => D1PreparedStatement;

type Row = Record<string, unknown> & {
  seq: number;
  id: string;
  kind: string;
  text: string;
  apps: string;
  subject_app: string | null;
  subject_type: string | null;
  subject_id: string | null;
  period: string | null;
  valid_from: string;
  valid_to: string | null;
  confidence: string;
  status: string;
  superseded_by: string | null;
  author: string;
  model: string | null;
  client: string | null;
  created_at: string;
  status_at: string | null;
  status_reason: string | null;
};

type SourceRow = {
  memory_id: string;
  pos: number;
  app: string | null;
  event_id: string | null;
  source_memory_id: string | null;
  said: string | null;
  said_at: string | null;
};

const sourceFromRow = (r: SourceRow): MemorySource =>
  r.event_id
    ? { app: r.app!, eventId: r.event_id }
    : r.source_memory_id
      ? { memoryId: r.source_memory_id }
      : { said: r.said ?? "", ...(r.said_at ? { saidAt: r.said_at } : {}) };

function memoryFromRow(r: Row, sources: MemorySource[]): Memory {
  return Memory.parse({
    id: r.id,
    seq: r.seq,
    kind: r.kind,
    text: r.text,
    apps: JSON.parse(r.apps),
    ...(r.subject_app ? { subject: { app: r.subject_app, type: r.subject_type, id: r.subject_id } } : {}),
    ...(r.period ? { period: r.period } : {}),
    validFrom: r.valid_from,
    ...(r.valid_to ? { validTo: r.valid_to } : {}),
    confidence: r.confidence,
    sources: sources.length ? sources : [{ said: "(no source recorded)" }],
    status: r.status,
    supersededBy: r.superseded_by,
    author: r.author,
    model: r.model,
    client: r.client,
    createdAt: r.created_at,
    statusAt: r.status_at,
    statusReason: r.status_reason,
  });
}

async function withSources(db: D1Database, rows: Row[]): Promise<Memory[]> {
  if (!rows.length) return [];
  const out: Memory[] = [];
  // D1 binds at most 100 parameters a statement.
  const byId = new Map<string, MemorySource[]>();
  for (let i = 0; i < rows.length; i += 90) {
    const ids = rows.slice(i, i + 90).map((r) => r.id);
    const { results } = await db
      .prepare(`SELECT * FROM memory_sources WHERE memory_id IN (${ids.map(() => "?").join(",")}) ORDER BY memory_id, pos`)
      .bind(...ids)
      .all<SourceRow>();
    for (const s of results) {
      const list = byId.get(s.memory_id) ?? [];
      list.push(sourceFromRow(s));
      byId.set(s.memory_id, list);
    }
  }
  for (const r of rows) out.push(memoryFromRow(r, byId.get(r.id) ?? []));
  return out;
}

/** Ian's own memories: an agent may not supersede, end or retract them. */
export const isOwners = (m: Pick<Memory, "confidence" | "author">) => m.confidence === "stated" || m.author === "owner";

export async function getMemory(db: D1Database, id: string): Promise<Memory | null> {
  const row = await db.prepare("SELECT * FROM memories WHERE id = ?").bind(id).first<Row>();
  return row ? (await withSources(db, [row]))[0]! : null;
}

/** The memory, what it replaced and what replaced it, oldest first. */
export async function memoryChain(db: D1Database, id: string): Promise<Memory[]> {
  const { results } = await db
    .prepare(
      `WITH RECURSIVE
         back(id) AS (SELECT ? UNION SELECT m.id FROM memories m JOIN back b ON m.superseded_by = b.id),
         fwd(id) AS (SELECT ? UNION SELECT m.superseded_by FROM memories m JOIN fwd f ON m.id = f.id WHERE m.superseded_by IS NOT NULL)
       SELECT * FROM memories WHERE id IN (SELECT id FROM back UNION SELECT id FROM fwd) ORDER BY seq`,
    )
    .bind(id, id)
    .all<Row>();
  return withSources(db, results);
}

export interface MemorySearch {
  q?: string;
  apps?: string[];
  kind?: string;
  subject?: { app: string; type?: string; id?: string };
  /** A local date: memories valid on it (any status but retracted, unless includeInactive is false and it is today). */
  asOf?: string;
  includeInactive?: boolean;
  limit: number;
}

/** Turns free text into an FTS5 query of quoted words (no syntax from the caller). */
export function ftsQuery(q: string): string | null {
  const words = q.match(/[\p{L}\p{N}]+/gu)?.slice(0, 12) ?? [];
  return words.length ? words.map((w) => `"${w}"`).join(" OR ") : null;
}

export async function searchMemories(db: D1Database, s: MemorySearch): Promise<Memory[]> {
  const where: string[] = [];
  const binds: unknown[] = [];
  let from = "memories m";
  let order = "m.seq DESC";
  const fts = s.q ? ftsQuery(s.q) : null;
  if (fts) {
    from = "memories_fts f JOIN memories m ON m.seq = f.rowid";
    where.push("memories_fts MATCH ?");
    binds.push(fts);
    order = "bm25(memories_fts), m.seq DESC";
  }
  if (s.asOf) {
    // What was believed true on that date: never retracted ones; superseded ones only if not yet replaced then.
    where.push("m.valid_from <= ? AND (m.valid_to IS NULL OR m.valid_to >= ?) AND m.status != 'retracted'");
    binds.push(s.asOf, s.asOf);
    if (!s.includeInactive) {
      where.push("(m.status != 'superseded' OR substr(m.status_at, 1, 10) > ?)");
      binds.push(s.asOf);
    }
  } else if (!s.includeInactive) {
    where.push("m.status = 'active'");
  }
  if (s.kind) {
    where.push("m.kind = ?");
    binds.push(s.kind);
  }
  if (s.apps?.length) {
    where.push(`EXISTS (SELECT 1 FROM json_each(m.apps) j WHERE j.value IN (${s.apps.map(() => "?").join(",")}))`);
    binds.push(...s.apps);
  }
  if (s.subject) {
    where.push("m.subject_app = ?");
    binds.push(s.subject.app);
    if (s.subject.type) {
      where.push("m.subject_type = ?");
      binds.push(s.subject.type);
    }
    if (s.subject.id) {
      where.push("m.subject_id = ?");
      binds.push(s.subject.id);
    }
  }
  const { results } = await db
    .prepare(`SELECT m.* FROM ${from}${where.length ? ` WHERE ${where.join(" AND ")}` : ""} ORDER BY ${order} LIMIT ?`)
    .bind(...binds, s.limit)
    .all<Row>();
  return withSources(db, results);
}

/**
 * What a session should know first: Ian's stated memories and preferences,
 * current facts and patterns, the latest summary per app, open conflicts.
 * Apps in `privateApps` (Health) are left out unless named in `apps`.
 */
export async function memoryBrief(
  db: D1Database,
  o: { apps?: string[]; privateApps: string[]; limit: number; maxChars: number },
): Promise<{ memories: Memory[]; conflicts: MemoryConflict[]; leftOut: string[] }> {
  const wanted = o.apps?.length ? new Set(o.apps) : null;
  const leftOut = o.privateApps.filter((a) => !wanted?.has(a));
  const { results } = await db
    .prepare(
      `SELECT * FROM memories m WHERE status = 'active'
         AND NOT EXISTS (SELECT 1 FROM json_each(m.apps) j WHERE j.value IN (SELECT value FROM json_each(?)))
         ${wanted ? "AND EXISTS (SELECT 1 FROM json_each(m.apps) j WHERE j.value IN (SELECT value FROM json_each(?)))" : ""}
       ORDER BY CASE WHEN confidence = 'stated' THEN 0 WHEN kind = 'preference' THEN 1 WHEN kind = 'fact' THEN 2
                     WHEN kind = 'pattern' THEN 3 WHEN kind = 'note' THEN 4 ELSE 5 END,
                CASE WHEN kind = 'summary' THEN period END DESC, seq DESC
       LIMIT 400`,
    )
    .bind(JSON.stringify(leftOut), ...(wanted ? [JSON.stringify([...wanted])] : []))
    .all<Row>();
  // Only the newest summary per app set.
  const seenSummary = new Set<string>();
  const picked: Row[] = [];
  let chars = 0;
  for (const r of results) {
    if (r.kind === "summary") {
      if (seenSummary.has(r.apps)) continue;
      seenSummary.add(r.apps);
    }
    if (picked.length >= o.limit || chars + r.text.length > o.maxChars) break;
    picked.push(r);
    chars += r.text.length;
  }
  return { memories: await withSources(db, picked), conflicts: await openConflicts(db), leftOut };
}

type ConflictRow = { id: string; memory_id: string | null; text: string; sources: string; status: string; answer: string | null; created_at: string };
const conflictFromRow = (r: ConflictRow): MemoryConflict =>
  MemoryConflict.parse({
    id: r.id,
    memoryId: r.memory_id,
    text: r.text,
    sources: JSON.parse(r.sources),
    status: r.status,
    answer: r.answer,
    createdAt: r.created_at,
  });

/** Conflicts not yet settled: open ones, and answered ones the nightly run has not closed. */
export async function openConflicts(db: D1Database): Promise<MemoryConflict[]> {
  const { results } = await db
    .prepare("SELECT * FROM memory_conflicts WHERE status IN ('open', 'answered') ORDER BY created_at")
    .all<ConflictRow>();
  return results.map(conflictFromRow);
}

export async function readCursors(db: D1Database, apps: string[]): Promise<Record<string, number>> {
  const { results } = await db.prepare("SELECT app, seq FROM memory_cursors").all<{ app: string; seq: number }>();
  const out: Record<string, number> = Object.fromEntries(apps.map((a) => [a, 0]));
  for (const r of results) out[r.app] = r.seq;
  return out;
}

// ---- writes -------------------------------------------------------------------

export class MemoryRefused extends Error {}

/** Checks every source; throws `MemoryRefused` with the reason. */
export async function checkSources(db: D1Database, sources: MemorySource[], who: MemoryAuthor, checkEvents: EventChecker): Promise<void> {
  const events = new Map<string, Set<string>>();
  for (const s of sources) {
    if ("said" in s) {
      if (!who.mayQuoteOwner) throw new MemoryRefused("Only Ian's own words can be cited as `said`, through memory_note or memory_correct.");
    } else if ("memoryId" in s) {
      const hit = await db.prepare("SELECT 1 FROM memories WHERE id = ? AND status != 'retracted'").bind(s.memoryId).first();
      if (!hit) throw new MemoryRefused(`Source memory ${s.memoryId} does not exist or was retracted.`);
    } else {
      const set = events.get(s.app) ?? new Set<string>();
      set.add(s.eventId);
      events.set(s.app, set);
    }
  }
  for (const [app, ids] of events) {
    const found = await checkEvents(app, [...ids]);
    const missing = [...ids].filter((id) => !found.has(id));
    if (missing.length) throw new MemoryRefused(`Events not found in ${app}: ${missing.slice(0, 5).join(", ")}.`);
  }
}

const nowIso = (now: number) => new Date(now).toISOString();

function insertStatements(db: D1Database, id: string, m: MemoryInput, who: MemoryAuthor, now: number): D1PreparedStatement[] {
  const stmts = [
    db
      .prepare(
        `INSERT INTO memories (id, kind, text, apps, subject_app, subject_type, subject_id, period, valid_from, valid_to,
           confidence, status, author, model, client, job_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?)`,
      )
      .bind(
        id,
        m.kind,
        m.text,
        JSON.stringify([...new Set(m.apps)]),
        m.subject?.app ?? null,
        m.subject?.type ?? null,
        m.subject?.id ?? null,
        m.period ?? null,
        m.validFrom,
        m.validTo ?? null,
        m.confidence,
        who.author,
        who.model ?? null,
        who.client ?? null,
        who.jobId ?? null,
        nowIso(now),
      ),
  ];
  m.sources.forEach((s, pos) => {
    stmts.push(
      db
        .prepare("INSERT INTO memory_sources (memory_id, pos, app, event_id, source_memory_id, said, said_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .bind(
          id,
          pos,
          "app" in s ? s.app : null,
          "eventId" in s ? s.eventId : null,
          "memoryId" in s ? s.memoryId : null,
          "said" in s ? s.said : null,
          "said" in s ? (s.saidAt ?? null) : null,
        ),
    );
  });
  return stmts;
}

const statusStatement = (
  db: D1Database,
  id: string,
  status: MemoryStatus,
  reason: string | null,
  now: number,
  extra: { supersededBy?: string; validTo?: string } = {},
) =>
  db
    .prepare(
      `UPDATE memories SET status = ?, status_reason = ?, status_at = ?,
         superseded_by = COALESCE(?, superseded_by), valid_to = COALESCE(?, valid_to)
       WHERE id = ? AND status = 'active'`,
    )
    .bind(status, reason, nowIso(now), extra.supersededBy ?? null, extra.validTo ?? null, id);

export interface WriteContext {
  db: D1Database;
  who: MemoryAuthor;
  checkEvents: EventChecker;
  event: EventStatement;
  now?: number;
  /** Apps bound with `memory: "none"`: no memory may name them in `apps` or `subject` (their sources are refused as unknown apps). */
  noMemoryApps?: string[];
}

function refuseNoMemoryApps(c: WriteContext, m: MemoryInput): void {
  const none = new Set(c.noMemoryApps ?? []);
  if (!none.size) return;
  const named = [...(m.apps ?? []), ...(m.subject ? [m.subject.app] : [])].filter((a) => none.has(a));
  if (named.length) throw new MemoryRefused(`${[...new Set(named)].join(", ")} keeps no memories; save that in the app itself.`);
}

/** A memory a non-owner wants to change: it must be active and, for an agent, not Ian's. */
async function target(c: WriteContext, id: string, action: string): Promise<Memory> {
  const m = await getMemory(c.db, id);
  if (!m) throw new MemoryRefused(`No memory ${id}.`);
  if (m.status !== "active") throw new MemoryRefused(`Memory ${id} is ${m.status}; only an active memory can be ${action}.`);
  if (isOwners(m) && c.who.author !== "owner") {
    throw new MemoryRefused(`Memory ${id} is Ian's own; an agent cannot ${action.replace(/ed$/, "")} it. Raise a conflict instead.`);
  }
  return m;
}

/** Statements for one op, after its checks. Throws `MemoryRefused` for a refused op. */
async function opStatements(c: WriteContext, op: MemoryOp, now: number): Promise<{ stmts: D1PreparedStatement[]; kind: keyof Counts; id: string }> {
  const { db } = c;
  switch (op.op) {
    case "create": {
      const m = MemoryInput.parse(op.memory);
      refuseNoMemoryApps(c, m);
      if (m.confidence === "stated" && !c.who.mayQuoteOwner) throw new MemoryRefused("Only Ian's words make a stated memory.");
      await checkSources(db, m.sources, c.who, c.checkEvents);
      const id = `mem_${ulid(now)}`;
      return {
        id,
        kind: "created",
        stmts: [...insertStatements(db, id, m, c.who, now), c.event({ type: "memory.created", entity: { type: "memory", id }, payload: { kind: m.kind, apps: m.apps } })],
      };
    }
    case "supersede": {
      await target(c, op.id, "superseded");
      const m = MemoryInput.parse(op.memory);
      refuseNoMemoryApps(c, m);
      if (m.confidence === "stated" && !c.who.mayQuoteOwner) throw new MemoryRefused("Only Ian's words make a stated memory.");
      await checkSources(db, m.sources, c.who, c.checkEvents);
      const id = `mem_${ulid(now)}`;
      return {
        id,
        kind: "superseded",
        stmts: [
          ...insertStatements(db, id, m, c.who, now),
          statusStatement(db, op.id, "superseded", op.reason, now, { supersededBy: id }),
          c.event({ type: "memory.superseded", entity: { type: "memory", id: op.id }, payload: { by: id, reason: op.reason } }),
        ],
      };
    }
    case "end": {
      const old = await target(c, op.id, "ended");
      if (op.validTo < old.validFrom) throw new MemoryRefused(`validTo ${op.validTo} is before the memory's validFrom ${old.validFrom}.`);
      await checkSources(db, op.sources, c.who, c.checkEvents);
      // The sources of the end are kept as a note on the memory's reason, and as the event's payload.
      const reason = `ended: ${JSON.stringify(op.sources)}`.slice(0, 1000);
      return {
        id: op.id,
        kind: "ended",
        stmts: [
          statusStatement(db, op.id, "ended", reason, now, { validTo: op.validTo }),
          c.event({ type: "memory.ended", entity: { type: "memory", id: op.id }, payload: { validTo: op.validTo, sources: op.sources } }),
        ],
      };
    }
    case "conflict": {
      if (op.memoryId && !(await getMemory(db, op.memoryId))) throw new MemoryRefused(`No memory ${op.memoryId}.`);
      await checkSources(db, op.sources, c.who, c.checkEvents);
      const id = `mcf_${ulid(now)}`;
      return {
        id,
        kind: "conflicts",
        stmts: [
          db
            .prepare("INSERT INTO memory_conflicts (id, memory_id, text, sources, status, created_at) VALUES (?, ?, ?, ?, 'open', ?)")
            .bind(id, op.memoryId ?? null, op.text, JSON.stringify(op.sources), nowIso(now)),
          c.event({ type: "memory.conflict_raised", entity: { type: "memory_conflict", id }, payload: { memoryId: op.memoryId ?? null } }),
        ],
      };
    }
    case "resolve_conflict": {
      const row = await db.prepare("SELECT status FROM memory_conflicts WHERE id = ?").bind(op.id).first<{ status: string }>();
      if (!row) throw new MemoryRefused(`No conflict ${op.id}.`);
      if (row.status !== "answered") throw new MemoryRefused(`Conflict ${op.id} has no answer from Ian yet.`);
      return {
        id: op.id,
        kind: "resolved",
        stmts: [
          db.prepare("UPDATE memory_conflicts SET status = 'resolved' WHERE id = ? AND status = 'answered'").bind(op.id),
          c.event({ type: "memory.conflict_resolved", entity: { type: "memory_conflict", id: op.id }, payload: {} }),
        ],
      };
    }
  }
}

type Counts = { created: number; ended: number; superseded: number; conflicts: number; resolved: number };

/**
 * Applies a nightly run's ops and cursor moves in one D1 batch, once per job:
 * a job already applied answers its stored result with `repeated: true`.
 * Refused ops are listed and skipped; the rest still apply.
 */
export async function applyRun(
  c: WriteContext,
  req: { jobId: string; ops: MemoryOp[]; cursors: Record<string, number>; model?: string },
): Promise<MemoryApplyResult> {
  const { db } = c;
  const done = await db.prepare("SELECT result FROM memory_runs WHERE job_id = ?").bind(req.jobId).first<{ result: string }>();
  if (done) return { ...(JSON.parse(done.result) as MemoryApplyResult), repeated: true };
  const now = c.now ?? Date.now();
  const counts: Counts = { created: 0, ended: 0, superseded: 0, conflicts: 0, resolved: 0 };
  const rejected: { index: number; reason: string }[] = [];
  const stmts: D1PreparedStatement[] = [];
  const touched = new Set<string>();
  for (const [index, op] of req.ops.entries()) {
    try {
      if ("id" in op && op.op !== "resolve_conflict" && touched.has(op.id)) throw new MemoryRefused(`Memory ${op.id} is already changed by an earlier op.`);
      const out = await opStatements(c, op, now + index);
      if (op.op === "end" || op.op === "supersede") touched.add(op.id);
      stmts.push(...out.stmts);
      counts[out.kind]++;
    } catch (e) {
      if (!(e instanceof MemoryRefused) && !(e instanceof Error && e.name === "ZodError")) throw e;
      rejected.push({ index, reason: e.message.slice(0, 500) });
    }
  }
  const cursors = await readCursors(db, Object.keys(req.cursors));
  for (const [app, seq] of Object.entries(req.cursors)) {
    // Cursors only move forward.
    if (seq <= (cursors[app] ?? 0)) continue;
    cursors[app] = seq;
    stmts.push(
      db
        .prepare(
          `INSERT INTO memory_cursors (app, seq, job_id, at) VALUES (?, ?, ?, ?)
           ON CONFLICT (app) DO UPDATE SET seq = MAX(seq, excluded.seq), job_id = excluded.job_id, at = excluded.at`,
        )
        .bind(app, seq, req.jobId, nowIso(now)),
    );
  }
  const result: MemoryApplyResult = { jobId: req.jobId, ...counts, rejected, cursors, repeated: false };
  stmts.push(
    db.prepare("INSERT INTO memory_runs (job_id, applied_at, model, result) VALUES (?, ?, ?, ?)").bind(req.jobId, nowIso(now), req.model ?? null, JSON.stringify(result)),
  );
  await db.batch(stmts);
  return result;
}

/** One op from a session tool, at once. Throws `MemoryRefused`. Returns the id it made or changed. */
export async function applyOne(c: WriteContext, op: MemoryOp): Promise<string> {
  const now = c.now ?? Date.now();
  const out = await opStatements(c, op, now);
  await c.db.batch(out.stmts);
  return out.id;
}

/** Retracts a memory (it was wrong, or Ian asked to forget it). Ian may retract anything; an agent only its own. */
export async function retractMemory(c: WriteContext, id: string, reason: string): Promise<void> {
  const m = await getMemory(c.db, id);
  if (!m) throw new MemoryRefused(`No memory ${id}.`);
  if (m.status === "retracted") return;
  if (isOwners(m) && c.who.author !== "owner") throw new MemoryRefused(`Memory ${id} is Ian's own; an agent cannot retract it.`);
  const now = c.now ?? Date.now();
  await c.db.batch([
    c.db
      .prepare("UPDATE memories SET status = 'retracted', status_reason = ?, status_at = ? WHERE id = ? AND status != 'retracted'")
      .bind(reason, nowIso(now), id),
    c.event({ type: "memory.retracted", entity: { type: "memory", id }, payload: { reason } }),
  ]);
}

/** Ian's answer to a conflict; the nightly run acts on it and closes it. */
export async function answerConflict(c: WriteContext, id: string, answer: string): Promise<void> {
  const now = c.now ?? Date.now();
  const res = await c.db
    .prepare("UPDATE memory_conflicts SET status = 'answered', answer = ?, answered_at = ? WHERE id = ? AND status = 'open'")
    .bind(answer, nowIso(now), id)
    .run();
  if (!res.meta.changes) throw new MemoryRefused(`No open conflict ${id}.`);
  await c.event({ type: "memory.conflict_answered", entity: { type: "memory_conflict", id }, payload: {} }).run();
}

/** The event log actor of a nightly job's writes. */
export const actorForJob = (workerId: string): EventActor => ({ kind: "agent", id: `worker:${workerId}`, via: "worker" });
