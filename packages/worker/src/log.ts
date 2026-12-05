import fs from "node:fs";
import path from "node:path";

/**
 * JSON-lines logging for an app's worker. Lines go to stdout (launchd writes them to the LaunchAgent's log
 * file) and, with a `RotatingFileSink`, to a file of their own with size-based rotation.
 *
 * Every line passes through `redact`, which replaces each registered secret (the worker token, values read
 * from 1Password) with "[redacted]", so a secret that slips into an error message or a response body never
 * reaches a log. `createWorker` registers its token; `opRead` registers what it reads.
 */
export type Level = "debug" | "info" | "warn" | "error";
export type Fields = Record<string, unknown>;

export interface LogSink {
  write(line: string, level: Level): void;
}

/** What the worker kit logs through (`createWorker`'s `log`); `createLogger` and `jsonLogger` both fit. */
export interface Logger {
  info(msg: string, fields?: Fields): void;
  warn(msg: string, fields?: Fields): void;
  error(msg: string, fields?: Fields): void;
}

export interface FullLogger extends Logger {
  debug(msg: string, fields?: Fields): void;
  /** A logger that adds `fields` to every line. */
  child(fields: Fields): FullLogger;
}

const secrets = new Set<string>();

/** Registers a value that must never appear in a log line (values under 8 characters are ignored). */
export function addSecret(value: string | undefined | null): void {
  if (value && value.length >= 8) secrets.add(value);
}

/** `line` with every registered secret replaced by "[redacted]". */
export function redact(line: string): string {
  let out = line;
  for (const s of secrets) if (out.includes(s)) out = out.split(s).join("[redacted]");
  return out;
}

/** Tests: forget the registered secrets. */
export function _resetSecrets(): void {
  secrets.clear();
}

/** stdout for debug and info, stderr for warnings and errors. */
export const stdoutSink: LogSink = {
  write: (line, level) => (level === "warn" || level === "error" ? process.stderr : process.stdout).write(line + "\n"),
};

/** Appends to `file` (mode 600), rotating to `file.1` .. `file.<keep>` when it would grow past `maxBytes`. Never throws. */
export class RotatingFileSink implements LogSink {
  private size: number;
  constructor(
    private readonly file: string,
    private readonly maxBytes = 10 * 1024 * 1024,
    private readonly keep = 5,
  ) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    this.size = fs.existsSync(file) ? fs.statSync(file).size : 0;
  }
  write(line: string): void {
    const data = line + "\n";
    try {
      if (this.size + Buffer.byteLength(data) > this.maxBytes && this.size > 0) this.rotate();
      fs.appendFileSync(this.file, data, { mode: 0o600 });
      this.size += Buffer.byteLength(data);
    } catch {
      // Logging must never take the worker down.
    }
  }
  private rotate() {
    for (let i = this.keep - 1; i >= 1; i--) {
      const from = `${this.file}.${i}`;
      if (fs.existsSync(from)) fs.renameSync(from, `${this.file}.${i + 1}`);
    }
    fs.renameSync(this.file, `${this.file}.1`);
    this.size = 0;
  }
}

/** Keeps lines in memory (tests). */
export class MemorySink implements LogSink {
  lines: string[] = [];
  write(line: string): void {
    this.lines.push(line);
  }
  records(): Fields[] {
    return this.lines.map((l) => JSON.parse(l) as Fields);
  }
}

function errorFields(v: unknown): unknown {
  if (v instanceof Error) return { name: v.name, message: v.message, ...(v.stack ? { stack: v.stack.split("\n").slice(0, 6).join("\n") } : {}) };
  return v;
}

const ORDER: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };

export interface LoggerOptions {
  sinks?: LogSink[];
  /** Fields on every line. */
  base?: Fields;
  /** Lines below this level are dropped. Default info. */
  minLevel?: Level;
  /** Name of the timestamp field. Default "at". */
  timeKey?: string;
}

/** One redacted JSON object per line: `{at, level, msg, ...base, ...fields}` (`timeKey` renames `at`); Error values become `{name, message, stack}`. */
export function createLogger(options: LoggerOptions = {}): FullLogger {
  const { sinks = [stdoutSink], base = {}, minLevel = "info", timeKey = "at" } = options;
  const emit = (level: Level, msg: string, fields?: Fields) => {
    if (ORDER[level] < ORDER[minLevel]) return;
    const at = new Date().toISOString();
    const rec: Fields = { [timeKey]: at, level, msg, ...base };
    for (const [k, v] of Object.entries(fields ?? {})) rec[k] = errorFields(v);
    let line: string;
    try {
      line = JSON.stringify(rec);
    } catch {
      line = JSON.stringify({ [timeKey]: at, level, msg, note: "unserialisable fields" });
    }
    line = redact(line);
    for (const s of sinks) s.write(line, level);
  };
  return {
    debug: (m, f) => emit("debug", m, f),
    info: (m, f) => emit("info", m, f),
    warn: (m, f) => emit("warn", m, f),
    error: (m, f) => emit("error", m, f),
    child: (fields) => createLogger({ sinks, base: { ...base, ...fields }, minLevel, timeKey }),
  };
}

/** The default logger: one redacted JSON line per event, stdout for info, stderr for warnings and errors. */
export const jsonLogger: FullLogger = createLogger();
