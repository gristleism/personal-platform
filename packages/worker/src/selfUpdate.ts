import { execFile } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Self-update for a worker that runs from a git checkout on the Mac: `bin/self-update.sh` fast-forwards
 * the checkout, reinstalls (and rebuilds) when the worker's files changed, and says whether to restart.
 * `createWorker({selfUpdate})` runs it while idle and stops the worker when there is new code, so the
 * process exits and launchd's KeepAlive starts the new one. Merging to the branch is deploying to the Mac.
 */

export interface SelfUpdateOptions {
  /** Root of the app's checkout. */
  repoDir: string;
  /** Default "main". */
  branch?: string;
  /** Repo paths whose change needs a restart, e.g. ["apps/worker", "packages/shared", "platform"]. Default: any change. */
  watch?: string[];
  /** Shell command run after `pnpm install` (e.g. a bundle build). */
  build?: string;
  /** File holding the sha the running code came from. Default `<repoDir>/.worker-built-sha`. */
  stamp?: string;
  /** How often to check while idle. Default 10 minutes. */
  everyMs?: number;
  /** Default 10 minutes. */
  timeoutMs?: number;
  /** The script. Default this package's `bin/self-update.sh`. */
  script?: string;
  /** Environment for the script (default `process.env`). */
  env?: NodeJS.ProcessEnv;
}

export type SelfUpdateResult = { outcome: "current" | "updated" | "failed"; detail: string; code: number };

export const SELF_UPDATE_SCRIPT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "bin", "self-update.sh");

/** Runs the script once. "updated" = exit 10 (restart), "current" = exit 0, else "failed". Never throws. */
export function runSelfUpdate(o: SelfUpdateOptions, exec: typeof execFile = execFile): Promise<SelfUpdateResult> {
  const args = [o.script ?? SELF_UPDATE_SCRIPT, "--repo", o.repoDir, "--branch", o.branch ?? "main"];
  for (const w of o.watch ?? []) args.push("--watch", w);
  if (o.build) args.push("--build", o.build);
  if (o.stamp) args.push("--stamp", o.stamp);
  return new Promise((resolve) => {
    exec("/bin/bash", args, { env: o.env ?? process.env, timeout: o.timeoutMs ?? 10 * 60_000 }, (err, stdout, stderr) => {
      const code = err ? (typeof (err as { code?: unknown }).code === "number" ? ((err as { code: number }).code) : 1) : 0;
      const last = String(stdout).trim().split("\n").pop() ?? "";
      const detail = (code !== 0 && code !== 10 ? String(stderr).trim() || last : last).slice(-500);
      resolve({ outcome: code === 10 ? "updated" : code === 0 ? "current" : "failed", detail, code });
    });
  });
}
