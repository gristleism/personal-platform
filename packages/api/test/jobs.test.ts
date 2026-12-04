import { Hono } from "hono";
import { beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { Job } from "@platform/contracts";
import {
  claimJob,
  createJobRoutes,
  enqueueJob,
  errorHandler,
  notFoundHandler,
  workerTokenRestriction,
  type JobRoutesOptions,
  type PlatformEnv,
} from "../src";
import { sqliteD1 } from "./sqliteD1";

// The job routes against the platform migrations on Node's SQLite (see sqliteD1.ts).

// Response bodies are read loosely here; the contract tests parse them with Job.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Body = any;
type Kind = "device" | "service" | "worker" | "widget";

function makeApp(options: JobRoutesOptions<"summarise" | "transcribe"> = {}) {
  const { db, sql } = sqliteD1();
  const { jobRoutes, workerRoutes } = createJobRoutes({ pollIntervalMs: 20, ...options });
  const app = new Hono<PlatformEnv>();
  // Stand-in for requireAuth: the kind comes from a header.
  app.use("/v1/*", async (c, next) => {
    c.set("auth", { tokenId: "t", kind: (c.req.header("x-kind") ?? "device") as Kind });
    return next();
  });
  app.use("/v1/*", workerTokenRestriction());
  app.get("/v1/me", (c) => c.json({ kind: c.get("auth").kind }));
  app.route("/v1/jobs", jobRoutes);
  app.route("/v1/worker/jobs", workerRoutes);
  app.notFound(notFoundHandler);
  app.onError(errorHandler);
  const env = { DB: db } as unknown as PlatformEnv["Bindings"];
  const call = async (method: string, path: string, json?: unknown, kind: Kind = "device") => {
    const res = await app.request(
      path,
      {
        method,
        headers: { "x-kind": kind, ...(json === undefined ? {} : { "content-type": "application/json" }) },
        body: json === undefined ? undefined : JSON.stringify(json),
      },
      env,
    );
    const text = await res.text();
    return { status: res.status, body: (text ? JSON.parse(text) : null) as Body };
  };
  const enqueue = (json: unknown) => call("POST", "/v1/jobs", json);
  const claim = (types: string[], workerId = "w1", waitSeconds?: number) =>
    call("POST", "/v1/worker/jobs/claim", { types, workerId, waitSeconds }, "worker");
  const worker = (id: string, action: string, json: unknown = {}) => call("POST", `/v1/worker/jobs/${id}/${action}`, json, "worker");
  /** Moves a job's lease into the past. */
  const expireLease = (id: string) => sql.prepare("UPDATE jobs SET lease_until = ? WHERE id = ?").run("2000-01-01T00:00:00.000Z", id);
  return { db, sql, call, enqueue, claim, worker, expireLease };
}

let t: ReturnType<typeof makeApp>;
beforeEach(() => {
  t = makeApp();
});

describe("enqueue", () => {
  it("creates a queued job that matches the contract", async () => {
    const res = await t.enqueue({ type: "summarise", input: { url: "https://x.test" }, priority: 2 });
    expect(res.status).toBe(201);
    const job = Job.parse(res.body);
    expect(job).toMatchObject({ type: "summarise", status: "queued", input: { url: "https://x.test" }, priority: 2, attempts: 0, maxAttempts: 3, output: null });
    expect((await t.call("GET", `/v1/jobs/${job.id}`)).body).toEqual(res.body);
  });

  it("returns the live job for a dedupe key with 200, and a new one once it finished", async () => {
    const first = await t.enqueue({ type: "summarise", dedupeKey: "k" });
    const again = await t.enqueue({ type: "summarise", dedupeKey: "k", input: { other: true } });
    expect(again.status).toBe(200);
    expect(again.body.id).toBe(first.body.id);
    await t.call("POST", `/v1/jobs/${first.body.id}/cancel`);
    const third = await t.enqueue({ type: "summarise", dedupeKey: "k" });
    expect(third.status).toBe(201);
    expect(third.body.id).not.toBe(first.body.id);
  });

  it("enqueueJob works for app code and dedupes too", async () => {
    const a = await enqueueJob(t.db, { type: "transcribe", input: [1], dedupeKey: "d" });
    const b = await enqueueJob(t.db, { type: "transcribe", input: [2], dedupeKey: "d" });
    expect([a.created, b.created, b.job.id]).toEqual([true, false, a.job.id]);
  });

  it("rejects bad requests, unknown types and invalid input", async () => {
    expect((await t.enqueue({ input: 1 })).status).toBe(400);
    expect((await t.enqueue({ type: "Has Spaces" })).status).toBe(400);
    const typed = makeApp({
      jobTypes: ["summarise"],
      validateInput: (_type, input) => z.object({ url: z.string().url() }).safeParse(input),
    });
    const unknown = await typed.enqueue({ type: "transcribe", input: { url: "https://x.test" } });
    expect(unknown.status).toBe(400);
    expect(unknown.body.issues[0].path).toBe("type");
    const bad = await typed.enqueue({ type: "summarise", input: { url: "nope" } });
    expect(bad.status).toBe(400);
    expect(bad.body).toMatchObject({ error: "invalid_input", issues: [{ path: "url" }] });
    expect((await typed.enqueue({ type: "summarise", input: { url: "https://x.test" } })).status).toBe(201);
  });

  it("lists with filters, newest first", async () => {
    await t.enqueue({ type: "summarise" });
    await t.enqueue({ type: "transcribe" });
    const done = await t.enqueue({ type: "summarise" });
    await t.call("POST", `/v1/jobs/${done.body.id}/cancel`);
    const all = await t.call("GET", "/v1/jobs");
    expect(all.body.jobs.map((j: Job) => j.type)).toEqual(["summarise", "transcribe", "summarise"]);
    expect((await t.call("GET", "/v1/jobs?type=summarise&status=queued")).body.jobs).toHaveLength(1);
    expect((await t.call("GET", "/v1/jobs?limit=1")).body.jobs).toHaveLength(1);
    expect((await t.call("GET", "/v1/jobs?status=nope")).status).toBe(400);
    expect((await t.call("GET", "/v1/jobs/missing")).status).toBe(404);
  });
});

describe("claim", () => {
  it("returns null when there is nothing of the given types", async () => {
    await t.enqueue({ type: "transcribe" });
    const res = await t.claim(["summarise"]);
    expect(res).toEqual({ status: 200, body: { job: null } });
  });

  it("takes the highest priority first, then the oldest, and marks it running", async () => {
    const low = await t.enqueue({ type: "summarise", priority: 0 });
    const high = await t.enqueue({ type: "summarise", priority: 5 });
    const low2 = await t.enqueue({ type: "summarise", priority: 0 });
    const ids = [];
    for (let i = 0; i < 3; i++) ids.push((await t.claim(["summarise"])).body.job.id);
    expect(ids).toEqual([high.body.id, low.body.id, low2.body.id]);
    const job = Job.parse((await t.call("GET", `/v1/jobs/${high.body.id}`)).body);
    expect(job).toMatchObject({ status: "running", attempts: 1, workerId: "w1" });
    expect(Date.parse(job.leaseUntil!)).toBeGreaterThan(Date.now() + 100_000);
    expect(job.startedAt).not.toBeNull();
    expect((await t.claim(["summarise"])).body.job).toBeNull();
  });

  it("long-polls until a job arrives", async () => {
    const pending = t.claim(["summarise"], "w1", 2);
    await new Promise((r) => setTimeout(r, 60));
    const queued = await t.enqueue({ type: "summarise" });
    const res = await pending;
    expect(res.body.job.id).toBe(queued.body.id);
  });

  it("reclaims a running job whose lease expired, and fails it when no attempts are left", async () => {
    const q = await t.enqueue({ type: "summarise", maxAttempts: 2 });
    await t.claim(["summarise"], "w1");
    expect((await t.claim(["summarise"], "w2")).body.job).toBeNull();
    t.expireLease(q.body.id);
    const again = await t.claim(["summarise"], "w2");
    expect(again.body.job).toMatchObject({ id: q.body.id, attempts: 2, workerId: "w2" });
    // The first worker lost it.
    expect((await t.worker(q.body.id, "heartbeat", { workerId: "w1" })).body.error).toBe("lease_lost");
    t.expireLease(q.body.id);
    expect((await t.claim(["summarise"], "w3")).body.job).toBeNull();
    const failed = (await t.call("GET", `/v1/jobs/${q.body.id}`)).body;
    expect(failed).toMatchObject({ status: "failed", error: "lease expired after 2 attempts" });
  });

  it("claimJob is atomic per call: two claims never get the same job", async () => {
    await enqueueJob(t.db, { type: "summarise" });
    const [a, b] = await Promise.all([
      claimJob(t.db, { types: ["summarise"], workerId: "a" }),
      claimJob(t.db, { types: ["summarise"], workerId: "b" }),
    ]);
    expect([a, b].filter(Boolean)).toHaveLength(1);
  });

  it("only claims configured types", async () => {
    const typed = makeApp({ jobTypes: ["summarise"] });
    await enqueueJob(typed.db, { type: "transcribe" });
    expect((await typed.claim(["transcribe"])).body.job).toBeNull();
  });
});

describe("worker updates", () => {
  async function running(opts: Record<string, unknown> = {}) {
    await t.enqueue({ type: "summarise", ...opts });
    return (await t.claim(["summarise"])).body.job as Job;
  }

  it("heartbeat extends the lease and stores progress", async () => {
    const job = await running();
    t.sql.prepare("UPDATE jobs SET lease_until = ? WHERE id = ?").run(new Date(Date.now() + 5000).toISOString(), job.id);
    const res = await t.worker(job.id, "heartbeat", { workerId: "w1", progress: { step: "reading", pct: 40, etaSeconds: 30 } });
    expect(res.status).toBe(200);
    expect(res.body.progress).toEqual({ step: "reading", pct: 40, etaSeconds: 30 });
    expect(Date.parse(res.body.leaseUntil)).toBeGreaterThan(Date.now() + 100_000);
    // Without progress the last one stays.
    expect((await t.worker(job.id, "heartbeat", {})).body.progress.step).toBe("reading");
    expect((await t.worker(job.id, "heartbeat", { progress: { step: "x", pct: 101 } })).status).toBe(400);
  });

  it("heartbeat answers 409 when the lease passed or the job is not running, 404 when missing", async () => {
    const job = await running();
    t.expireLease(job.id);
    expect((await t.worker(job.id, "heartbeat")).body).toEqual({ error: "lease_lost", status: "running" });
    const queued = await t.enqueue({ type: "transcribe" });
    expect((await t.worker(queued.body.id, "heartbeat")).body).toEqual({ error: "job_not_running", status: "queued" });
    expect((await t.worker("missing", "heartbeat")).status).toBe(404);
  });

  it("complete stores the output", async () => {
    const job = await running();
    const res = await t.worker(job.id, "complete", { workerId: "w1", output: { summary: "ok" } });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: "done", output: { summary: "ok" }, leaseUntil: null });
    expect(res.body.finishedAt).not.toBeNull();
    expect((await t.worker(job.id, "complete", { output: 1 })).status).toBe(409);
  });

  it("complete answers 422 when validateOutput rejects, and the job keeps running", async () => {
    t = makeApp({ validateOutput: (_type, output) => z.object({ summary: z.string() }).safeParse(output) });
    const job = await running();
    const bad = await t.worker(job.id, "complete", { output: { summary: 3 } });
    expect(bad.status).toBe(422);
    expect(bad.body).toMatchObject({ error: "invalid_output", issues: [{ path: "summary" }] });
    expect((await t.call("GET", `/v1/jobs/${job.id}`)).body.status).toBe("running");
    expect((await t.worker(job.id, "complete", { output: { summary: "s" } })).body.status).toBe("done");
  });

  it("fail with retry puts the job back in the queue until attempts run out", async () => {
    const job = await running({ maxAttempts: 2 });
    const retried = await t.worker(job.id, "fail", { error: "boom", retry: true });
    expect(retried.body).toMatchObject({ status: "queued", error: "boom", workerId: null, leaseUntil: null, attempts: 1 });
    const second = (await t.claim(["summarise"])).body.job;
    expect(second).toMatchObject({ id: job.id, attempts: 2 });
    const final = await t.worker(job.id, "fail", { error: "boom again", retry: true });
    expect(final.body).toMatchObject({ status: "failed", error: "boom again" });
    expect(final.body.finishedAt).not.toBeNull();
  });

  it("fail without retry fails at once", async () => {
    const job = await running();
    expect((await t.worker(job.id, "fail", { error: "bad output" })).body).toMatchObject({ status: "failed", attempts: 1 });
  });

  it("refuses another worker's job", async () => {
    const job = await running();
    expect((await t.worker(job.id, "complete", { workerId: "w9", output: 1 })).body.error).toBe("lease_lost");
  });
});

describe("cancel", () => {
  it("cancels a queued or running job, is idempotent, and 409s on a finished one", async () => {
    const q = await t.enqueue({ type: "summarise" });
    const res = await t.call("POST", `/v1/jobs/${q.body.id}/cancel`);
    expect(res.body).toMatchObject({ status: "cancelled" });
    expect((await t.call("POST", `/v1/jobs/${q.body.id}/cancel`)).status).toBe(200);
    expect((await t.claim(["summarise"])).body.job).toBeNull();

    await t.enqueue({ type: "summarise" });
    const job = (await t.claim(["summarise"])).body.job as Job;
    expect((await t.call("POST", `/v1/jobs/${job.id}/cancel`)).body.status).toBe("cancelled");
    // The worker finds out on its next heartbeat.
    expect((await t.worker(job.id, "heartbeat")).body).toEqual({ error: "job_not_running", status: "cancelled" });

    await t.enqueue({ type: "summarise" });
    const done = (await t.claim(["summarise"])).body.job as Job;
    await t.worker(done.id, "complete", { output: null });
    expect((await t.call("POST", `/v1/jobs/${done.id}/cancel`)).body).toEqual({ error: "job_finished", status: "done" });
    expect((await t.call("POST", "/v1/jobs/missing/cancel")).status).toBe(404);
  });
});

describe("token kinds", () => {
  it("limits worker tokens to the worker routes and GET /v1/me", async () => {
    expect((await t.call("GET", "/v1/me", undefined, "worker")).status).toBe(200);
    expect((await t.claim(["summarise"])).status).toBe(200);
    expect((await t.call("GET", "/v1/jobs", undefined, "worker")).status).toBe(403);
    expect((await t.call("POST", "/v1/jobs", { type: "summarise" }, "worker")).status).toBe(403);
    expect((await t.call("POST", "/v1/auth/tokens", { name: "x", kind: "device" }, "worker")).status).toBe(403);
  });

  it("allows only worker and service tokens on the worker routes", async () => {
    const body = { types: ["summarise"], workerId: "w" };
    expect((await t.call("POST", "/v1/worker/jobs/claim", body, "service")).status).toBe(200);
    expect((await t.call("POST", "/v1/worker/jobs/claim", body, "device")).status).toBe(403);
    expect((await t.call("POST", "/v1/worker/jobs/claim", body, "widget")).status).toBe(403);
  });

  it("api_tokens accepts the worker kind after the migration", () => {
    t.sql
      .prepare("INSERT INTO api_tokens (id, name, kind, token_hash, created_at) VALUES ('1', 'w', 'worker', 'h', 'now')")
      .run();
    expect(() =>
      t.sql.prepare("INSERT INTO api_tokens (id, name, kind, token_hash, created_at) VALUES ('2', 'x', 'bogus', 'h2', 'now')").run(),
    ).toThrow(/CHECK/);
  });
});
