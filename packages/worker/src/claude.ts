import { mkdir, readdir, readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { isAbsolute, join } from "node:path";
import { pathToFileURL } from "node:url";

/**
 * Runs Claude (Claude Code, through `@anthropic-ai/claude-agent-sdk`'s `query()`)
 * in a job's own folder and collects the JSON files it wrote to `out/`. The SDK
 * is not a dependency of this package (its native binary is large): the app's
 * worker depends on it and passes `query`, or it is loaded from the worker's
 * working directory. Claude uses the login that exists on the machine (`claude`
 * signed in, or whatever the environment carries); the kit needs no API key.
 */

/** The part of an Agent SDK message this reads; the rest passes through to `onMessage`. */
export interface AgentMessage {
  type: string;
  subtype?: string;
  result?: string;
  errors?: string[];
  is_error?: boolean;
  num_turns?: number;
  total_cost_usd?: number;
  session_id?: string;
  [key: string]: unknown;
}

/** The SDK's `query` (`import { query } from "@anthropic-ai/claude-agent-sdk"`), or a stand-in in tests. */
export type AgentQuery = (params: { prompt: string; options?: Record<string, unknown> }) => AsyncIterable<AgentMessage>;

export const DEFAULT_ALLOWED_TOOLS = ["Read", "Write", "Edit", "Glob", "Grep", "WebSearch", "WebFetch"];

export interface RunClaudeOptions {
  prompt: string;
  /** The job's folder (created when missing). Claude works here. */
  cwd: string;
  /** Where the prompt tells Claude to write its JSON results; relative to `cwd`. Default `out`. */
  outDir?: string;
  /** Tools Claude may use without asking; with `permissionMode` `dontAsk` every other tool is denied. */
  allowedTools?: string[];
  maxTurns?: number;
  /** e.g. `claude-opus-5-5`. Default: the CLI's default. */
  model?: string;
  /** Appended to Claude Code's system prompt. */
  appendSystemPrompt?: string;
  /** Default `dontAsk` (unattended: deny what is not allowed). */
  permissionMode?: string;
  /** Filesystem settings to load. Default `["project"]`: a CLAUDE.md or .claude/ in `cwd`, not the machine user's. */
  settingSources?: string[];
  /** Added to `process.env` for the Claude process. */
  env?: Record<string, string | undefined>;
  /** Aborts the run (pass the job context's signal). */
  signal?: AbortSignal;
  /** Every SDK message, for logs or progress. */
  onMessage?: (message: AgentMessage) => void;
  /** Further SDK options, passed as they are (they win over the ones above). */
  sdkOptions?: Record<string, unknown>;
  /** The SDK's `query`. Default: loaded from `@anthropic-ai/claude-agent-sdk`. */
  query?: AgentQuery;
}

export interface ClaudeRun {
  /** The final result text. */
  text: string;
  /** Parsed JSON files of `outDir`, by name without `.json` (`out/summary.json` -> `files.summary`). */
  files: Record<string, unknown>;
  outDir: string;
  turns: number | null;
  costUsd: number | null;
  sessionId: string | null;
}

export const AGENT_SDK_PACKAGE = "@anthropic-ai/claude-agent-sdk";

/** Imports the Agent SDK's `query`: from this package's resolution, else from `fromDir` (default the process's cwd). */
export async function loadAgentQuery(fromDir = process.cwd()): Promise<AgentQuery> {
  const name: string = AGENT_SDK_PACKAGE;
  let mod: { query?: AgentQuery };
  try {
    mod = (await import(name)) as { query?: AgentQuery };
  } catch {
    let resolved: string;
    try {
      resolved = createRequire(join(fromDir, "package.json")).resolve(name);
    } catch {
      throw new Error(`${AGENT_SDK_PACKAGE} is not installed: add it to the app's worker package, or pass \`query\` to runClaude`);
    }
    mod = (await import(pathToFileURL(resolved).href)) as { query?: AgentQuery };
  }
  if (typeof mod.query !== "function") throw new Error(`${AGENT_SDK_PACKAGE} has no query()`);
  return mod.query;
}

/** Reads `dir`'s `*.json` files (top level), parsed, by name without `.json`. A file that does not parse throws. */
export async function readJsonFiles(dir: string): Promise<Record<string, unknown>> {
  let names: string[];
  try {
    names = (await readdir(dir)).filter((n) => n.endsWith(".json")).sort();
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw err;
  }
  const out: Record<string, unknown> = {};
  for (const n of names) {
    const text = await readFile(join(dir, n), "utf8");
    try {
      out[n.slice(0, -".json".length)] = JSON.parse(text);
    } catch (err) {
      throw new Error(`Claude wrote ${n} that is not JSON: ${(err as Error).message}`);
    }
  }
  return out;
}

/**
 * Runs one Claude session in `cwd` and returns its result text and the JSON
 * files in `outDir`. Throws when the session ends in an error (max turns, an
 * execution error) or is aborted, so the worker fails the job (with a retry).
 */
export async function runClaude(options: RunClaudeOptions): Promise<ClaudeRun> {
  const { prompt, cwd, signal, onMessage } = options;
  const outDir = isAbsolute(options.outDir ?? "out") ? options.outDir! : join(cwd, options.outDir ?? "out");
  await mkdir(outDir, { recursive: true });
  const query = options.query ?? (await loadAgentQuery());

  const abortController = new AbortController();
  const onAbort = () => abortController.abort(signal?.reason);
  if (signal?.aborted) onAbort();
  else signal?.addEventListener("abort", onAbort, { once: true });

  const sdkOptions: Record<string, unknown> = {
    cwd,
    allowedTools: options.allowedTools ?? DEFAULT_ALLOWED_TOOLS,
    permissionMode: options.permissionMode ?? "dontAsk",
    settingSources: options.settingSources ?? ["project"],
    env: { ...process.env, ...options.env },
    abortController,
    ...(options.maxTurns !== undefined && { maxTurns: options.maxTurns }),
    ...(options.model !== undefined && { model: options.model }),
    ...(options.appendSystemPrompt !== undefined && {
      systemPrompt: { type: "preset", preset: "claude_code", append: options.appendSystemPrompt },
    }),
    ...options.sdkOptions,
  };

  let result: AgentMessage | null = null;
  try {
    for await (const message of query({ prompt, options: sdkOptions })) {
      onMessage?.(message);
      if (message.type === "result") result = message;
    }
  } finally {
    signal?.removeEventListener("abort", onAbort);
  }
  if (signal?.aborted) throw signal.reason instanceof Error ? signal.reason : new Error("aborted");
  if (!result) throw new Error("Claude ended without a result");
  if (result.subtype !== "success" || result.is_error) {
    const detail = result.errors?.length ? result.errors.join("; ") : (result.result ?? "");
    throw new Error(`Claude run failed (${result.subtype ?? "error"})${detail ? `: ${detail}` : ""}`);
  }
  return {
    text: result.result ?? "",
    files: await readJsonFiles(outDir),
    outDir,
    turns: result.num_turns ?? null,
    costUsd: result.total_cost_usd ?? null,
    sessionId: result.session_id ?? null,
  };
}
