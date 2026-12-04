import { Hono } from "hono";
import type { PlatformEnv } from "./env";
import { normaliseIso, parse, readJson } from "./lib";
import { TelemetryBatch, TelemetrySummary, TelemetrySummaryQuery } from "./schemas";

/** Mount at /v1/telemetry, after requireAuth. */
export const telemetryRoutes = new Hono<PlatformEnv>()
  /**
   * Accepts `{events: TelemetryEvent[]}` or a bare array. Writes each event to
   * Analytics Engine (if bound) and to D1 `telemetry_events`.
   * AE layout: index1 = name, blob1 = name, blob2 = environment, blob3 = tags JSON, double1 = value.
   */
  .post("/", async (c) => {
    const { events } = parse(TelemetryBatch, await readJson(c.req));
    const rows = events.map((e) => ({
      name: e.name,
      value: e.value,
      tags: e.tags ? JSON.stringify(e.tags) : null,
      at: normaliseIso(e.at),
    }));

    const metrics = c.env.METRICS;
    if (metrics) {
      for (const r of rows) {
        try {
          metrics.writeDataPoint({ indexes: [r.name], blobs: [r.name, c.env.ENVIRONMENT, r.tags ?? ""], doubles: [r.value] });
        } catch (err) {
          console.warn(JSON.stringify({ msg: "analytics_engine_write_failed", error: String(err) }));
        }
      }
    }

    const stmt = c.env.DB.prepare("INSERT INTO telemetry_events (name, value, tags, at) VALUES (?, ?, ?, ?)");
    await c.env.DB.batch(rows.map((r) => stmt.bind(r.name, r.value, r.tags, r.at)));
    return c.json({ accepted: rows.length }, 202);
  })
  /** count / avg / nearest-rank p50 & p95 over the window, from D1. */
  .get("/summary", async (c) => {
    const q = parse(TelemetrySummaryQuery, c.req.query());
    const since = new Date(Date.now() - q.sinceMinutes * 60_000).toISOString();
    const agg = await c.env.DB.prepare(
      "SELECT COUNT(*) AS n, AVG(value) AS avg FROM telemetry_events WHERE name = ? AND at >= ?",
    )
      .bind(q.name, since)
      .first<{ n: number; avg: number | null }>();
    const n = agg?.n ?? 0;

    const pct = async (p: number): Promise<number | null> => {
      if (n === 0) return null;
      const offset = Math.max(0, Math.ceil(p * n) - 1);
      const r = await c.env.DB.prepare(
        "SELECT value FROM telemetry_events WHERE name = ? AND at >= ? ORDER BY value ASC LIMIT 1 OFFSET ?",
      )
        .bind(q.name, since, offset)
        .first<{ value: number }>();
      return r?.value ?? null;
    };
    const [p50, p95] = await Promise.all([pct(0.5), pct(0.95)]);
    return c.json(TelemetrySummary.parse({ name: q.name, sinceMinutes: q.sinceMinutes, count: n, avg: agg?.avg ?? null, p50, p95 }));
  });
