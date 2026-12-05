import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

/**
 * The worker's data folder, which may live on an external drive (`/Volumes/<drive>/...`). When the drive
 * is not mounted the worker must not create the path on the internal disk (macOS would happily make
 * `/Volumes/<drive>` a plain folder), must not crash-loop under launchd and must not claim jobs.
 * `createWorker({dataDir})` checks it before every claim.
 */

export interface StorageStatus {
  available: boolean;
  /** Why not, for logs. */
  reason?: string;
}

/** `/Volumes/<name>` for a path on a mounted volume (macOS), else undefined. */
export function volumeRoot(dir: string): string | undefined {
  const m = /^\/Volumes\/[^/]+/.exec(path.resolve(dir));
  return m?.[0];
}

/**
 * Whether the data folder can be used now. A missing folder is created only when its volume is there:
 * under `/Volumes/<name>` the volume itself and the folder's parent must exist (never mkdir a mount
 * point, never give a half-mounted or renamed drive a fresh tree). Then a probe file is written and removed.
 */
export function checkDataDir(dir: string): StorageStatus {
  const vol = volumeRoot(dir);
  if (vol && !fs.existsSync(vol)) return { available: false, reason: `drive ${vol} is not mounted` };
  try {
    if (!fs.existsSync(dir)) {
      if (vol) {
        const parent = path.dirname(path.resolve(dir));
        if (!fs.existsSync(parent)) return { available: false, reason: `${parent} does not exist` };
      }
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    }
    if (!fs.statSync(dir).isDirectory()) return { available: false, reason: `${dir} is not a directory` };
    const probe = path.join(dir, `.write-probe-${process.pid}`);
    fs.writeFileSync(probe, "ok");
    fs.rmSync(probe, { force: true });
    return { available: true };
  } catch (err) {
    return { available: false, reason: `${dir}: ${(err as Error).message}` };
  }
}

/** Free and total bytes of the file system holding `dir` (statfs), or undefined when it cannot be read. */
export function diskSpace(dir: string): { freeBytes: number; totalBytes: number } | undefined {
  try {
    const st = fs.statfsSync(dir);
    return { freeBytes: Number(st.bavail) * Number(st.bsize), totalBytes: Number(st.blocks) * Number(st.bsize) };
  } catch {
    return undefined;
  }
}

/** `du -sk` of a folder in bytes; undefined on any error. Never throws. */
export function duBytes(dir: string, timeoutMs = 120_000): Promise<number | undefined> {
  return new Promise((resolve) => {
    execFile("du", ["-sk", dir], { timeout: timeoutMs }, (err, stdout) => {
      const kb = Number(String(stdout).trim().split(/\s+/)[0]);
      resolve(!err && Number.isFinite(kb) ? kb * 1024 : undefined);
    });
  });
}
