import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Job } from "@platform/contracts";
import {
  MemorySink,
  RotatingFileSink,
  _resetSecrets,
  addSecret,
  checkDataDir,
  createLogger,
  createWorker,
  isSecretRef,
  opRead,
  opToken,
  redact,
  runSelfUpdate,
  volumeRoot,
  withoutSecrets,
  type Logger,
} from "../src";

afterEach(() => _resetSecrets());

const quiet: Logger = { info: () => {}, warn: () => {}, error: () => {} };
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "upkeep-"));

describe("logging", () => {
  it("redacts registered secrets and keeps error details", () => {
    addSecret("short");
    addSecret("app_wkr_supersecret");
    const sink = new MemorySink();
    const log = createLogger({ sinks: [sink], base: { app: "demo" } }).child({ jobId: "j1" });
    log.info("hello", { body: "token app_wkr_supersecret here", note: "short" });
    log.debug("dropped");
    log.error("boom", { error: new Error("bad app_wkr_supersecret") });
    const [a, b] = sink.records();
    expect(sink.lines).toHaveLength(2);
    expect(a).toMatchObject({ level: "info", msg: "hello", app: "demo", jobId: "j1", body: "token [redacted] here", note: "short" });
    expect(typeof a!.at).toBe("string");
    expect(b!.error).toMatchObject({ name: "Error", message: "bad [redacted]" });
    expect(redact("x app_wkr_supersecret y")).toBe("x [redacted] y");
  });

  it("renames the time field and honours the level", () => {
    const sink = new MemorySink();
    createLogger({ sinks: [sink], minLevel: "debug", timeKey: "t" }).debug("d");
    expect(sink.records()[0]).toMatchObject({ level: "debug", msg: "d" });
    expect(sink.records()[0]!.t).toBeTypeOf("string");
  });

  it("rotates the log file", () => {
    const dir = tmp();
    const file = path.join(dir, "logs", "worker.log");
    const sink = new RotatingFileSink(file, 50, 2);
    for (let i = 0; i < 6; i++) sink.write(`line ${i} ${"x".repeat(20)}`);
    expect(fs.existsSync(`${file}.1`)).toBe(true);
    expect(fs.existsSync(`${file}.2`)).toBe(true);
    expect(fs.existsSync(`${file}.3`)).toBe(false);
    expect(fs.readFileSync(file, "utf8")).toContain("line 5");
  });
});

describe("data folder", () => {
  it("finds the volume of a path", () => {
    expect(volumeRoot("/Volumes/Drive/app/jobs")).toBe("/Volumes/Drive");
    expect(volumeRoot("/Users/ian/jobs")).toBeUndefined();
  });

  it("creates a local folder and probes it", () => {
    const dir = path.join(tmp(), "a", "jobs");
    expect(checkDataDir(dir)).toEqual({ available: true });
    expect(fs.statSync(dir).isDirectory()).toBe(true);
    expect(fs.readdirSync(dir)).toEqual([]);
  });

  it("never creates a folder on a drive that is not mounted", () => {
    const status = checkDataDir("/Volumes/NotMountedForTests-xyz/app/jobs");
    expect(status.available).toBe(false);
    expect(status.reason).toContain("not mounted");
    expect(fs.existsSync("/Volumes/NotMountedForTests-xyz")).toBe(false);
  });

  it("reports a file in the way", () => {
    const file = path.join(tmp(), "jobs");
    fs.writeFileSync(file, "x");
    expect(checkDataDir(file)).toMatchObject({ available: false });
  });
});

describe("1Password", () => {
  it("reads the token from the env or the Keychain item", () => {
    expect(opToken({ env: { OP_SERVICE_ACCOUNT_TOKEN: " ops_token_123 " } })).toBe("ops_token_123");
    const keychain = vi.fn(() => "ops_from_keychain");
    expect(opToken({ env: {}, platform: "darwin", keychainService: "demo-op", keychain })).toBe("ops_from_keychain");
    expect(keychain).toHaveBeenCalledWith("demo-op");
    expect(opToken({ env: {}, platform: "linux", keychainService: "demo-op", keychain })).toBeUndefined();
    expect(opToken({ env: {}, platform: "darwin", keychain })).toBeUndefined();
    expect(redact("ops_from_keychain")).toBe("[redacted]");
  });

  it("checks references and fails clearly without a token or a CLI", async () => {
    expect(isSecretRef("op://Vault/Item/password")).toBe(true);
    expect(isSecretRef("Vault/Item")).toBe(false);
    await expect(opRead("nope")).rejects.toThrow("not a secret reference");
    await expect(opRead("op://V/I/f", { env: {} })).rejects.toThrow("no 1Password service account token");
    await expect(opRead("op://V/I/f", { env: { OP_SERVICE_ACCOUNT_TOKEN: "ops_token_123", PATH: "" }, bin: "/nonexistent/op" })).rejects.toThrow("not found");
  });

  it("reads a value through the CLI and redacts it", async () => {
    const dir = tmp();
    const bin = path.join(dir, "op");
    fs.writeFileSync(bin, `#!/bin/sh\n[ "$OP_SERVICE_ACCOUNT_TOKEN" = "ops_token_123" ] || exit 3\n[ -z "$SECRET_ENV" ] || exit 4\nprintf 'value-for-%s' "$3"\n`, { mode: 0o755 });
    const value = await opRead("op://V/I/f", { env: { OP_SERVICE_ACCOUNT_TOKEN: "ops_token_123", SECRET_ENV: "leak", PATH: process.env.PATH }, bin });
    expect(value).toBe("value-for-op://V/I/f");
    expect(redact(`got ${value}`)).toBe("got [redacted]");
  });

  it("strips OP_* and named secrets from a child's environment", () => {
    expect(withoutSecrets({ PATH: "/bin", OP_SERVICE_ACCOUNT_TOKEN: "x", APP_TOKEN: "y", HOME: "/h" }, ["APP_TOKEN"])).toEqual({ PATH: "/bin", HOME: "/h" });
  });
});

describe("self-update", () => {
  it("maps the script's exit codes", async () => {
    const exec = ((_: string, args: string[], _o: unknown, cb: (e: unknown, out: string, err: string) => void) => {
      const repo = args[args.indexOf("--repo") + 1];
      if (repo === "/new") cb(Object.assign(new Error("exit"), { code: 10 }), "updated to abc123\n", "");
      else if (repo === "/same") cb(null, "", "");
      else cb(Object.assign(new Error("exit"), { code: 1 }), "", "fatal: no remote");
    }) as never;
    expect(await runSelfUpdate({ repoDir: "/new", watch: ["apps/worker"] }, exec)).toEqual({ outcome: "updated", detail: "updated to abc123", code: 10 });
    expect((await runSelfUpdate({ repoDir: "/same" }, exec)).outcome).toBe("current");
    expect(await runSelfUpdate({ repoDir: "/bad" }, exec)).toEqual({ outcome: "failed", detail: "fatal: no remote", code: 1 });
  });

  it("the script fast-forwards a checkout and asks for a restart only when watched files moved", async () => {
    const root = tmp();
    const git = (cwd: string, ...a: string[]) => {
      return execFileSync("git", a, { cwd, encoding: "utf8", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } });
    };
    const origin = path.join(root, "origin");
    fs.mkdirSync(origin);
    git(origin, "init", "-q", "-b", "main");
    fs.mkdirSync(path.join(origin, "apps", "worker"), { recursive: true });
    fs.writeFileSync(path.join(origin, "apps", "worker", "a.ts"), "1");
    fs.writeFileSync(path.join(origin, "README.md"), "1");
    git(origin, "add", "-A");
    git(origin, "commit", "-q", "-m", "one");
    const clone = path.join(root, "clone");
    git(root, "clone", "-q", origin, clone);
    // A stand-in pnpm on PATH so the script's install step runs offline.
    const bin = path.join(root, "bin");
    fs.mkdirSync(bin);
    fs.writeFileSync(path.join(bin, "pnpm"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
    const env = { ...process.env, PATH: `${bin}:${process.env.PATH}` };
    const opts = { repoDir: clone, watch: ["apps/worker"], env };

    expect((await runSelfUpdate(opts)).outcome).toBe("updated"); // first run: no stamp yet
    expect((await runSelfUpdate(opts)).outcome).toBe("current");
    fs.writeFileSync(path.join(origin, "README.md"), "2");
    git(origin, "commit", "-q", "-am", "docs");
    expect((await runSelfUpdate(opts)).outcome).toBe("current");
    expect(fs.readFileSync(path.join(clone, "README.md"), "utf8")).toBe("2");
    fs.writeFileSync(path.join(origin, "apps", "worker", "a.ts"), "2");
    git(origin, "commit", "-q", "-am", "worker");
    expect((await runSelfUpdate(opts)).outcome).toBe("updated");
    expect(fs.readFileSync(path.join(clone, "apps", "worker", "a.ts"), "utf8")).toBe("2");
  });
});

describe("createWorker upkeep", () => {
  const job: Job = {
    id: "j1", type: "t", status: "running", input: {}, output: null, error: null, priority: 0, attempts: 1, maxAttempts: 3,
    dedupeKey: null, workerId: "w1", leaseUntil: null, progress: null, createdAt: "2026-12-05T00:00:00.000Z", startedAt: null, finishedAt: null,
  };

  it("claims nothing while the data folder is unavailable", async () => {
    const paths: string[] = [];
    const fetchFn = (async (url: string | URL | Request) => {
      paths.push(String(url).replace("https://api.test/v1/worker/jobs", ""));
      return Response.json(paths.at(-1) === "/claim" ? { job } : { ok: true });
    }) as typeof fetch;
    let mounted = false;
    const warn = vi.fn();
    const w = createWorker({
      apiUrl: "https://api.test", token: "app_wkr_tokenvalue", workerId: "w1", handlers: { t: async () => ({}) },
      log: { ...quiet, warn }, fetch: fetchFn, sleep: async () => {},
      dataDir: "/Volumes/X/jobs", checkDataDir: () => (mounted ? { available: true } : { available: false, reason: "drive /Volumes/X is not mounted" }),
    });
    expect(await w.runOnce()).toBe(false);
    expect(await w.runOnce()).toBe(false);
    expect(paths).toEqual([]);
    expect(warn).toHaveBeenCalledTimes(1);
    mounted = true;
    expect(await w.runOnce()).toBe(true);
    expect(paths).toEqual(["/claim", "/j1/complete"]);
    expect(redact("app_wkr_tokenvalue")).toBe("[redacted]");
  });

  it("stops and reports 'updated' when a self-update put new code in place", async () => {
    vi.useFakeTimers();
    try {
      const fetchFn = (async (_url: string | URL | Request, init?: RequestInit) =>
        new Promise<Response>((resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
          setTimeout(() => resolve(Response.json({ job: null })), 1000);
        })) as typeof fetch;
      const update = vi.fn(async () => ({ outcome: "updated" as const, detail: "updated to abc", code: 10 }));
      const w = createWorker({
        apiUrl: "https://api.test", token: "app_wkr_x", workerId: "w1", handlers: { t: async () => ({}) }, log: quiet,
        fetch: fetchFn, sleep: async () => {}, selfUpdate: { repoDir: "/repo", everyMs: 5000 }, runSelfUpdate: update,
      });
      const done = w.run(new AbortController().signal);
      await vi.advanceTimersByTimeAsync(5000);
      expect(await done).toBe("updated");
      expect(update).toHaveBeenCalledWith({ repoDir: "/repo", everyMs: 5000 });
    } finally {
      vi.useRealTimers();
    }
  });
});
