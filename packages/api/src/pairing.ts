import { Hono } from "hono";
import {
  normalizePairingCode,
  PAIRING_CODE_ALPHABET,
  PAIRING_CODE_LENGTH,
  PAIRING_MAX_PENDING,
  PAIRING_POLL_SECONDS,
  PAIRING_TTL_SECONDS,
  PairingApproveRequest,
  PairingClaimRequest,
  PairingStartRequest,
  type PairingApproveResponse,
  type PairingClaimResponse,
  type PairingStartResponse,
} from "@platform/contracts";
import { requireKind, type DeviceTokenMinter } from "./auth";
import type { PlatformEnv } from "./env";
import { base64url, nowIso, parse, readJson, sha256Hex, timingSafeEqualStr } from "./lib";

/**
 * Device pairing (@platform/contracts pairing.ts). `publicRoutes` (start,
 * claim) are mounted before the auth middleware; `approveRoutes` after it,
 * both at /v1/auth/pair. Never log or store the secret, the code or the token in plaintext
 * (only the secret's hash is stored).
 */

/** Uniform random code from the alphabet, without modulo bias. */
function randomCode(): string {
  const n = PAIRING_CODE_ALPHABET.length;
  const limit = 256 - (256 % n);
  let out = "";
  while (out.length < PAIRING_CODE_LENGTH) {
    for (const b of crypto.getRandomValues(new Uint8Array(PAIRING_CODE_LENGTH * 2))) {
      if (b < limit && out.length < PAIRING_CODE_LENGTH) out += PAIRING_CODE_ALPHABET[b % n];
    }
  }
  return out;
}

type PairingRow = {
  id: string;
  secret_hash: string;
  device_name: string;
  status: "pending" | "approved" | "claimed";
  expires_at: string;
};

export function createPairingRoutes(tokens: DeviceTokenMinter) {
  const publicRoutes = new Hono<PlatformEnv>()
    .post("/start", async (c) => {
      const body = parse(PairingStartRequest, await readJson(c.req));
      const db = c.env.DB;
      const now = nowIso();
      // Expired rows (claimed or not) are dead weight; the code is free again.
      await db.prepare("DELETE FROM device_pairings WHERE expires_at <= ?").bind(now).run();
      const live = await db
        .prepare("SELECT COUNT(*) AS n FROM device_pairings WHERE status != 'claimed' AND expires_at > ?")
        .bind(now)
        .first<{ n: number }>();
      if ((live?.n ?? 0) >= PAIRING_MAX_PENDING) return c.json({ error: "too_many_pairings" }, 429);

      const id = crypto.randomUUID();
      const secret = base64url(crypto.getRandomValues(new Uint8Array(32)));
      const secretHash = await sha256Hex(secret);
      const expiresAt = new Date(Date.now() + PAIRING_TTL_SECONDS * 1000).toISOString();
      for (let attempt = 0; attempt < 8; attempt++) {
        const code = randomCode();
        try {
          await db
            .prepare(
              "INSERT INTO device_pairings (id, code, secret_hash, device_name, status, created_at, expires_at) VALUES (?, ?, ?, ?, 'pending', ?, ?)",
            )
            .bind(id, code, secretHash, body.deviceName, now, expiresAt)
            .run();
        } catch (e) {
          if (/UNIQUE/i.test(String(e))) continue; // code collision: draw another
          throw e;
        }
        const res: PairingStartResponse = { pairingId: id, secret, code, expiresAt, pollIntervalSeconds: PAIRING_POLL_SECONDS };
        return c.json(res, 201);
      }
      throw new Error("could not allocate a pairing code");
    })
    .post("/claim", async (c) => {
      const body = parse(PairingClaimRequest, await readJson(c.req));
      const db = c.env.DB;
      const notFound = () => c.json({ error: "not_found" }, 404);
      const row = await db
        .prepare("SELECT id, secret_hash, device_name, status, expires_at FROM device_pairings WHERE id = ?")
        .bind(body.pairingId)
        .first<PairingRow>();
      // Hash the presented secret even for unknown ids so timing does not tell them apart.
      const presented = await sha256Hex(body.secret);
      if (!row || !(await timingSafeEqualStr(presented, row.secret_hash)) || row.status === "claimed") return notFound();

      if (row.expires_at <= nowIso()) return c.json({ status: "expired" } satisfies PairingClaimResponse);
      if (row.status === "pending") {
        return c.json({ status: "pending", expiresAt: row.expires_at } satisfies PairingClaimResponse);
      }
      // Approved: exactly one concurrent claimer wins the UPDATE and mints the token.
      const won = await db
        .prepare("UPDATE device_pairings SET status = 'claimed', claimed_at = ? WHERE id = ? AND status = 'approved' RETURNING id")
        .bind(nowIso(), row.id)
        .first<{ id: string }>();
      if (!won) return notFound();
      const minted = await tokens.mintApiToken(db, row.device_name, "device", {
        env: c.env,
        actor: { kind: "human", id: "owner", via: "app" },
        method: "pairing",
        correlation: c.get("requestId"),
      });
      return c.json({ status: "approved", token: minted.token, tokenId: minted.id } satisfies PairingClaimResponse);
    });

  const approveRoutes = new Hono<PlatformEnv>().post("/approve", async (c) => {
    const auth = c.get("auth");
    requireKind(auth.kind, ["device", "service"]);
    const body = parse(PairingApproveRequest, await readJson(c.req));
    const code = normalizePairingCode(body.code);
    if (!code) return c.json({ error: "invalid_code" }, 400);
    const db = c.env.DB;
    const now = nowIso();
    const row = await db
      .prepare("SELECT id, device_name, status FROM device_pairings WHERE code = ? AND status != 'claimed' AND expires_at > ?")
      .bind(code, now)
      .first<{ id: string; device_name: string; status: string }>();
    if (!row) return c.json({ error: "not_found" }, 404);
    if (row.status === "pending") {
      await db
        .prepare("UPDATE device_pairings SET status = 'approved', approved_at = ?, approved_by = ? WHERE id = ? AND status = 'pending'")
        .bind(now, auth.tokenId, row.id)
        .run();
    }
    const res: PairingApproveResponse = { pairingId: row.id, deviceName: row.device_name, approved: true };
    return c.json(res);
  });

  return { publicRoutes, approveRoutes };
}
