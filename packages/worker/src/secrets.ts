import { execFile, execFileSync } from "node:child_process";
import { addSecret } from "./log";

/**
 * Secrets for jobs (site logins, API keys) from 1Password, through the `op` CLI and a read-only service
 * account. Its token comes from `OP_SERVICE_ACCOUNT_TOKEN` or, on macOS, a login Keychain item (generic
 * password, service = `keychainService`, e.g. "<app>-op"). Like the worker token it stays in the worker:
 * `op` runs with a minimal environment, and every value read is registered with the log redactor. Give
 * Claude an environment without `OP_*` (see `runClaude`'s `env`).
 */

export interface OpOptions {
  /** Keychain service holding the service account token (macOS). Without it only the env variable is read. */
  keychainService?: string;
  /** The `op` binary. Default "op" (on PATH). */
  bin?: string;
  env?: Record<string, string | undefined>;
  platform?: NodeJS.Platform;
  keychain?: (service: string) => string | undefined;
  timeoutMs?: number;
}

export class OpError extends Error {}

/** A generic password from the login Keychain (`security find-generic-password -w -s <service>`), or undefined. */
export function readKeychain(service: string, run: (cmd: string, args: string[]) => string = runSync): string | undefined {
  try {
    const out = run("security", ["find-generic-password", "-w", "-s", service]).trim();
    return out || undefined;
  } catch {
    return undefined;
  }
}

function runSync(cmd: string, args: string[]): string {
  return execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 10_000 });
}

/** The service account token: `OP_SERVICE_ACCOUNT_TOKEN`, else (macOS) the Keychain item `keychainService`. */
export function opToken(o: OpOptions = {}): string | undefined {
  const env = o.env ?? process.env;
  let token = env.OP_SERVICE_ACCOUNT_TOKEN?.trim() || undefined;
  if (!token && o.keychainService && (o.platform ?? process.platform) === "darwin") token = (o.keychain ?? readKeychain)(o.keychainService);
  addSecret(token);
  return token;
}

function runOp(args: string[], o: OpOptions): Promise<string> {
  const token = opToken(o);
  if (!token) {
    const where = o.keychainService ? ` or Keychain item ${o.keychainService}` : "";
    return Promise.reject(new OpError(`no 1Password service account token (OP_SERVICE_ACCOUNT_TOKEN${where})`));
  }
  const base = o.env ?? process.env;
  // A minimal environment: `op` needs nothing else, and no worker secrets go to it.
  const env: Record<string, string> = { OP_SERVICE_ACCOUNT_TOKEN: token };
  for (const k of ["PATH", "HOME", "TMPDIR"]) if (base[k]) env[k] = base[k]!;
  return new Promise((resolve, reject) => {
    execFile(o.bin ?? "op", args, { env, timeout: o.timeoutMs ?? 20_000, maxBuffer: 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        const missing = (err as NodeJS.ErrnoException).code === "ENOENT";
        reject(new OpError(missing ? "1Password CLI `op` not found (brew install 1password-cli)" : `op ${args[0]} failed: ${String(stderr).trim() || err.message}`));
      } else resolve(String(stdout));
    });
  });
}

const REF_RE = /^op:\/\/[^/]+\/[^/]+\/.+$/;

/** Whether `ref` looks like a secret reference `op://<vault>/<item>/<field>`. */
export const isSecretRef = (ref: string): boolean => REF_RE.test(ref);

/**
 * Reads one secret reference, e.g. `op://Vault/Item/password`, or `op://Vault/Item/one-time password?attribute=otp`
 * for a TOTP code. The value is registered with the log redactor.
 */
export async function opRead(ref: string, o: OpOptions = {}): Promise<string> {
  if (!isSecretRef(ref)) throw new OpError(`not a secret reference: ${ref}`);
  const value = (await runOp(["read", "--no-newline", ref], o)).replace(/\n$/, "");
  addSecret(value);
  return value;
}

/** Names of the vaults the service account can read (for a doctor command). */
export async function opVaults(o: OpOptions = {}): Promise<string[]> {
  const out = await runOp(["vault", "list", "--format", "json"], o);
  const list = JSON.parse(out) as { name?: string }[];
  return list.map((v) => v.name ?? "").filter(Boolean);
}

/**
 * For a doctor command, when a reference does not resolve: what is actually there, names only. The field
 * labels of the item the reference names, or, when there is no such item, the titles in that vault that
 * look related. Never returns, logs or keeps a field value (values seen are registered with the redactor).
 */
export async function opDescribeRef(ref: string, o: OpOptions = {}): Promise<{ labels: string[] } | { similarTitles: string[]; items: number }> {
  const m = /^op:\/\/([^/]+)\/([^/]+)\/.+$/.exec(ref);
  if (!m) throw new OpError(`not a secret reference: ${ref}`);
  const [, vault, item] = m as unknown as [string, string, string];
  try {
    const out = await runOp(["item", "get", item, "--vault", vault, "--format", "json"], o);
    const fields = (JSON.parse(out) as { fields?: { label?: string; value?: unknown }[] }).fields ?? [];
    for (const f of fields) if (typeof f.value === "string") addSecret(f.value);
    return { labels: fields.map((f) => f.label ?? "").filter(Boolean) };
  } catch {
    const out = await runOp(["item", "list", "--vault", vault, "--format", "json"], o);
    const titles = (JSON.parse(out) as { title?: string }[]).map((i) => i.title ?? "").filter(Boolean);
    const words = item.toLowerCase().split(/\s+/).filter((w) => w.length > 2);
    return { similarTitles: titles.filter((t) => words.some((w) => t.toLowerCase().includes(w))), items: titles.length };
  }
}

/** The process environment without `OP_*` variables and the given secret names, for a child such as Claude. */
export function withoutSecrets(env: Record<string, string | undefined> = process.env, names: string[] = []): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) {
    if (v === undefined || k.startsWith("OP_") || names.includes(k)) continue;
    out[k] = v;
  }
  return out;
}
