import { Hono } from "hono";
import { AppleSignInRequest, type AppleSignInError, type AppleSignInResponse } from "@platform/contracts";
import { parseAudiences, verifyAppleIdentityToken } from "./apple";
import type { DeviceTokenMinter } from "./auth";
import type { PlatformEnv } from "./env";
import { nowIso } from "./lib";

/**
 * Sign in with Apple (@platform/contracts appleAuth.ts). Unauthenticated; mount
 * it (at /v1/auth/apple) before requireAuth. The Apple signature is checked before D1 is touched.
 * Never log the identity token; log only a short reason code.
 */

/** Generous cap on the raw body (the schema allows an 8 KB token + 100-char name). */
const MAX_BODY_BYTES = 16 * 1024;

const log = (requestId: string | undefined, outcome: string, reason?: string) =>
  console.log(JSON.stringify({ msg: "apple_sign_in", outcome, reason, requestId }));

/** POST / : verify the Apple identity token, bind the owner on first sign-in, mint a device token. */
export const createAppleAuthRoutes = (tokens: DeviceTokenMinter) =>
  new Hono<PlatformEnv>().post("/", async (c) => {
    const fail = (error: AppleSignInError, status: 400 | 401 | 403 | 503, reason?: string) => {
      log(c.get("requestId"), error, reason);
      return c.json({ error }, status);
    };

    const declared = Number(c.req.header("Content-Length") ?? "0");
    if (declared > MAX_BODY_BYTES) return fail("invalid_request", 400, "too_large");
    const text = await c.req.text();
    if (text.length > MAX_BODY_BYTES) return fail("invalid_request", 400, "too_large");
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      return fail("invalid_request", 400, "json");
    }
    const parsed = AppleSignInRequest.safeParse(raw);
    if (!parsed.success) return fail("invalid_request", 400, "body");
    const body = parsed.data;

    const audiences = parseAudiences(c.env.APPLE_AUDIENCES);
    if (audiences.length === 0) return fail("not_configured", 503);

    const verified = await verifyAppleIdentityToken(body.identityToken, audiences);
    if (!verified.ok) return fail(verified.error, verified.error === "apple_unavailable" ? 503 : 401, verified.reason);

    // First verified sign-in binds the owner; the primary key on provider means
    // two different Apple ids racing still end with exactly one owner.
    const db = c.env.DB;
    const [inserted, stored] = await db.batch([
      db.prepare("INSERT OR IGNORE INTO owner_identities (provider, subject, bound_at) VALUES ('apple', ?, ?)").bind(verified.sub, nowIso()),
      db.prepare("SELECT subject FROM owner_identities WHERE provider = 'apple'"),
    ]);
    const subject = (stored?.results[0] as { subject?: string } | undefined)?.subject;
    if (subject !== verified.sub) return fail("not_owner", 403);

    const ownerBound = (inserted?.meta.changes ?? 0) > 0;
    const minted = await tokens.mintApiToken(db, body.deviceName, "device", {
      env: c.env,
      actor: { kind: "human", id: "owner", via: "app" },
      method: "apple",
      correlation: c.get("requestId"),
    });
    log(c.get("requestId"), ownerBound ? "owner_bound" : "ok");
    return c.json({ token: minted.token, tokenId: minted.id, ownerBound } satisfies AppleSignInResponse);
  });
