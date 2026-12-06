import { describe, expect, it } from "vitest";
import { z } from "zod";
import type { Job } from "@platform/contracts";
import { JobError, createWorker, type Logger, type WorkerOptions } from "../src";

const job = (over: Partial<Job> = {}): Job => ({
  id: "j1",
  type: "summarise",
  status: "running",
  input: { text: "hello" },
  output: null,
  error: null,
  priority: 0,
  attempts: 1,
  maxAttempts: 3,
  dedupeKey: null,
  workerId: "w1",
  leaseUntil: "2026-12-04T12:02:00.000Z",
  progress: null,
  createdAt: "2026-12-04T12:00:00.000Z",
  startedAt: "2026-12-04T12:00:00.000Z",
  finishedAt: null,
  ...over,
});

type Call = { path: string; body: Record<string, unknown>; auth: string | null };

/** A stand-in for the app's /v1/worker/jobs: hands out `jobs` one by one, records every call. */
function fakeApi(jobs: Job[], respond: (call: Call) => Response | null = () => null) {
  const calls: Call[] = [];
  const queue = [...jobs];
  const fetchFn = (async (url: string | URL | Request, init?: RequestInit) => {
    const path = String(url).replace("https://api.test/v1/worker/jobs", "");
    const call: Call = {
      path,
      body: JSON.parse(String(init?.body ?? "{}")),
      auth: new Headers(init?.headers).get("authorization"),
    };
    calls.push(call);
    const custom = respond(call);
    if (custom) return custom;
    if (path === "/claim") return Response.json({ job: queue.shift() ?? null });
    return Response.json({ ok: true });
  }) as typeof fetch;
  return { calls, fetchFn, paths: () => calls.map((c) => c.path) };
}

const quiet: Logger = { info: () => {}, warn: () => {}, error: () => {} };

function worker(api: ReturnType<typeof fakeApi>, over: Partial<WorkerOptions> = {}) {
  return createWorker({
    apiUrl: "https://api.test/",
    token: "app_wkr_x",
    workerId: "w1",
    handlers: { summarise: async (j) => ({ summary: `done ${(j.input as { text: string }).text}` }) },
    log: quiet,
    fetch: api.fetchFn,
    sleep: async () => {},
    ...over,
  });
}

describe("createWorker", () => {
  it("claims, runs the handler and completes with its output", async () => {
    const api = fakeApi([job()]);
    expect(await worker(api).runOnce()).toBe(true);
    expect(api.paths()).toEqual(["/claim", "/j1/complete"]);
    expect(api.calls[0]).toMatchObject({ body: { types: ["summarise"], workerId: "w1", waitSeconds: 0 }, auth: "Bearer app_wkr_x" });
    expect(api.calls[1]?.body).toEqual({ workerId: "w1", output: { summary: "done hello" } });
  });

  it("returns false when there is no job", async () => {
    const api = fakeApi([]);
    expect(await worker(api).runOnce()).toBe(false);
  });

  it("validates the output with the type's schema: a mismatch fails without a retry", async () => {
    const api = fakeApi([job()]);
    const w = worker(api, { outputSchemas: { summarise: z.object({ summary: z.number() }) } });
    await w.runOnce();
    expect(api.paths()).toEqual(["/claim", "/j1/fail"]);
    expect(api.calls[1]?.body).toMatchObject({ retry: false, workerId: "w1" });
    expect(String(api.calls[1]?.body.error)).toMatch(/^invalid output: summary: Expected number/);
  });

  it("completes with the schema's parsed data", async () => {
    const api = fakeApi([job()]);
    const schema = z.object({ summary: z.string().transform((s) => s.toUpperCase()) });
    await worker(api, { outputSchemas: { summarise: schema } }).runOnce();
    expect(api.calls[1]?.body.output).toEqual({ summary: "DONE HELLO" });
  });

  it("fails with a retry when the handler throws, without one for a JobError", async () => {
    const api = fakeApi([job(), job({ id: "j2" })]);
    let n = 0;
    const w = worker(api, {
      handlers: {
        summarise: async () => {
          if (n++ === 0) throw new Error("network down");
          throw new JobError("input is unusable");
        },
      },
    });
    await w.runOnce();
    await w.runOnce();
    expect(api.calls.filter((c) => c.path.endsWith("/fail")).map((c) => c.body)).toEqual([
      { workerId: "w1", error: "network down", retry: true },
      { workerId: "w1", error: "input is unusable", retry: false },
    ]);
  });

  it("sends heartbeats while the handler runs, with its progress", async () => {
    const api = fakeApi([job()]);
    const w = worker(api, {
      heartbeatMs: 10,
      handlers: {
        summarise: async (_j, ctx) => {
          ctx.progress("reading", 50, 12.4);
          await new Promise((r) => setTimeout(r, 35));
          return { ok: true };
        },
      },
    });
    await w.runOnce();
    const beats = api.calls.filter((c) => c.path === "/j1/heartbeat");
    expect(beats.length).toBeGreaterThanOrEqual(2);
    expect(beats[0]?.body).toEqual({ workerId: "w1", progress: { step: "reading", pct: 50, etaSeconds: 12 } });
    expect(api.paths().at(-1)).toBe("/j1/complete");
  });

  it("aborts the handler and reports nothing when the job was cancelled", async () => {
    const api = fakeApi([job()], (c) =>
      c.path === "/j1/heartbeat" ? Response.json({ error: "job_not_running", status: "cancelled" }, { status: 409 }) : null,
    );
    let aborted = false;
    const w = worker(api, {
      handlers: {
        summarise: (_j, ctx) =>
          new Promise((resolve) => {
            ctx.signal.addEventListener("abort", () => {
              aborted = true;
              resolve({ late: true });
            });
            ctx.progress("starting");
          }),
      },
    });
    await w.runOnce();
    expect(aborted).toBe(true);
    expect(api.paths()).toEqual(["/claim", "/j1/heartbeat"]);
  });

  it("fails without a retry when the API rejects the output (422)", async () => {
    const api = fakeApi([job()], (c) =>
      c.path === "/j1/complete" ? Response.json({ error: "invalid_output", issues: [] }, { status: 422 }) : null,
    );
    await worker(api).runOnce();
    expect(api.paths()).toEqual(["/claim", "/j1/complete", "/j1/fail"]);
    expect(api.calls[2]?.body.retry).toBe(false);
  });

  it("retries complete after a network error", async () => {
    let failures = 2;
    const api = fakeApi([job()], (c) => {
      if (c.path === "/j1/complete" && failures-- > 0) throw new TypeError("fetch failed");
      return null;
    });
    await worker(api).runOnce();
    expect(api.paths()).toEqual(["/claim", "/j1/complete", "/j1/complete", "/j1/complete"]);
  });

  it("run() long-polls, backs off after network errors and stops on the signal", async () => {
    const ac = new AbortController();
    let claims = 0;
    const delays: number[] = [];
    const api = fakeApi([], (c) => {
      if (c.path !== "/claim") return null;
      claims++;
      if (claims <= 3) throw new TypeError("fetch failed");
      if (claims === 4) return Response.json({ job: job() });
      ac.abort();
      return Response.json({ job: null });
    });
    const w = worker(api, {
      backoff: { initialMs: 100, maxMs: 300 },
      sleep: async (ms) => void delays.push(ms),
    });
    await w.run(ac.signal);
    expect(delays).toEqual([100, 200, 300]);
    expect(api.paths()).toEqual(["/claim", "/claim", "/claim", "/claim", "/j1/complete", "/claim"]);
    expect(api.calls[0]?.body.waitSeconds).toBe(20);
  });

  it("on stop, gives a running job the grace period, then aborts it and puts it back with a retry", async () => {
    const ac = new AbortController();
    const api = fakeApi([job()]);
    const w = worker(api, {
      stopGraceMs: 20,
      handlers: {
        summarise: () => {
          ac.abort();
          return new Promise(() => {}); // never finishes on its own
        },
      },
    });
    await w.run(ac.signal);
    expect(api.paths()).toEqual(["/claim", "/j1/fail"]);
    expect(api.calls[1]?.body).toMatchObject({ error: "worker stopped", retry: true });
  });

  it("rejects a type without a handler", () => {
    expect(() => worker(fakeApi([]), { types: ["other"] })).toThrow(/no handler for job type other/);
  });
});

describe("job files", () => {
  it("downloads a job's file into the job folder", async () => {
    const { mkdtemp, readFile } = await import("node:fs/promises");
    const os = await import("node:os");
    const path = await import("node:path");
    const dir = await mkdtemp(path.join(os.tmpdir(), "wk-"));
    const api = fakeApi([job({ input: { files: ["file_aaaaaaaaaaaaaaaaaaaaaa"] } })], (c) =>
      c.path.startsWith("/j1/files/file_aaaaaaaaaaaaaaaaaaaaaa?workerId=w1")
        ? new Response("%PDF-1.7", { headers: { "content-type": "application/pdf" } })
        : c.path.startsWith("/j1/files/")
          ? Response.json({ error: "not_found" }, { status: 404 })
          : null,
    );
    let saved: unknown;
    let refused: unknown;
    const w = worker(api, {
      handlers: {
        summarise: async (_j, ctx) => {
          saved = await ctx.download("file_aaaaaaaaaaaaaaaaaaaaaa", path.join(dir, "in", "report.pdf"));
          refused = await ctx.download("file_bbbbbbbbbbbbbbbbbbbbbb", path.join(dir, "in", "x.pdf")).catch((e: Error) => e.message);
          return { ok: true };
        },
      },
    });
    expect(await w.runOnce()).toBe(true);
    expect(saved).toEqual({ path: path.join(dir, "in", "report.pdf"), contentType: "application/pdf", size: 8 });
    expect(await readFile(path.join(dir, "in", "report.pdf"), "utf8")).toBe("%PDF-1.7");
    expect(String(refused)).toMatch(/HTTP 404/);
  });
});
