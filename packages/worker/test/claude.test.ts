import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DEFAULT_ALLOWED_TOOLS, runClaude, type AgentMessage, type AgentQuery } from "../src";

const tempDir = () => mkdtemp(join(tmpdir(), "worker-claude-"));

/** A stand-in for the SDK's query(): records its params, optionally writes files, then yields `messages`. */
function fakeQuery(messages: AgentMessage[], write: Record<string, string> = {}) {
  const seen: { prompt: string; options?: Record<string, unknown> }[] = [];
  const query: AgentQuery = async function* (params) {
    seen.push(params);
    const cwd = String(params.options?.cwd);
    for (const [name, text] of Object.entries(write)) await writeFile(join(cwd, "out", name), text);
    yield* messages;
  };
  return { query, seen };
}

const success = (over: Partial<AgentMessage> = {}): AgentMessage => ({
  type: "result",
  subtype: "success",
  is_error: false,
  result: "All done.",
  num_turns: 4,
  total_cost_usd: 0.12,
  session_id: "s1",
  ...over,
});

describe("runClaude", () => {
  it("runs in the job folder and returns the result text and the parsed out/ files", async () => {
    const cwd = await tempDir();
    const { query, seen } = fakeQuery([{ type: "system", subtype: "init" }, success()], {
      "summary.json": '{"title":"T"}',
      "notes.txt": "ignored",
    });
    const messages: string[] = [];
    const run = await runClaude({ prompt: "Summarise", cwd, model: "claude-opus-5-5", maxTurns: 8, query, onMessage: (m) => messages.push(m.type) });
    expect(run).toEqual({
      text: "All done.",
      files: { summary: { title: "T" } },
      outDir: join(cwd, "out"),
      turns: 4,
      costUsd: 0.12,
      sessionId: "s1",
    });
    expect(messages).toEqual(["system", "result"]);
    const opts = seen[0]?.options ?? {};
    expect(seen[0]?.prompt).toBe("Summarise");
    expect(opts).toMatchObject({
      cwd,
      model: "claude-opus-5-5",
      maxTurns: 8,
      allowedTools: DEFAULT_ALLOWED_TOOLS,
      permissionMode: "dontAsk",
      settingSources: ["project"],
    });
    expect(opts.abortController).toBeInstanceOf(AbortController);
    expect((opts.env as Record<string, string>).PATH).toBe(process.env.PATH);
  });

  it("passes env, a system prompt addition and raw SDK options through", async () => {
    const { query, seen } = fakeQuery([success()]);
    await runClaude({
      prompt: "p",
      cwd: await tempDir(),
      env: { EXTRA: "1" },
      appendSystemPrompt: "Write JSON only.",
      sdkOptions: { permissionMode: "acceptEdits" },
      query,
    });
    const opts = seen[0]?.options ?? {};
    expect((opts.env as Record<string, string>).EXTRA).toBe("1");
    expect(opts.systemPrompt).toEqual({ type: "preset", preset: "claude_code", append: "Write JSON only." });
    expect(opts.permissionMode).toBe("acceptEdits");
  });

  it("throws when the session ends in an error", async () => {
    const { query } = fakeQuery([{ type: "result", subtype: "error_max_turns", is_error: true, errors: ["max turns reached"] }]);
    await expect(runClaude({ prompt: "p", cwd: await tempDir(), query })).rejects.toThrow("Claude run failed (error_max_turns): max turns reached");
  });

  it("throws when Claude wrote a file that is not JSON", async () => {
    const { query } = fakeQuery([success()], { "bad.json": "{nope" });
    await expect(runClaude({ prompt: "p", cwd: await tempDir(), query })).rejects.toThrow(/bad\.json that is not JSON/);
  });

  it("aborts the SDK run with the job's signal", async () => {
    const ac = new AbortController();
    let sdkAbort: AbortController | undefined;
    const query: AgentQuery = async function* (params) {
      sdkAbort = params.options?.abortController as AbortController;
      ac.abort(new Error("job cancelled"));
      yield { type: "assistant" };
    };
    await expect(runClaude({ prompt: "p", cwd: await tempDir(), query, signal: ac.signal })).rejects.toThrow("job cancelled");
    expect(sdkAbort?.signal.aborted).toBe(true);
  });

  it("uses an absolute outDir as given", async () => {
    const cwd = await tempDir();
    const outDir = join(await tempDir(), "results");
    const query: AgentQuery = async function* () {
      await writeFile(join(outDir, "a.json"), "[1]");
      yield success();
    };
    const run = await runClaude({ prompt: "p", cwd, outDir, query });
    expect(run.files).toEqual({ a: [1] });
    expect(await readFile(join(outDir, "a.json"), "utf8")).toBe("[1]");
  });
});
