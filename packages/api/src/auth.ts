import { type Context, Hono, type MiddlewareHandler } from "hono";
import type { EventActor } from "@platform/contracts";
import { createMiddleware } from "hono/factory";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import type { PlatformBindings, PlatformEnv } from "./env";
import { actorFromAuth, type EventLog } from "./events";
import { base64url, nowIso, parse, readJson, sha256Hex, timingSafeEqualStr } from "./lib";

/**
 * Bearer tokens: `api_tokens` rows hold only the SHA-256 hex hash. A token
 * reads `<prefix>_<kind code>_<43 base64url chars>`, e.g. `be_dev_...`.
 * `OWNER_SETUP_TOKEN` mints the first token. Never log a token.
 */

export const unauthorized = () =>
  new HTTPException(401, {
    res: Response.json({ error: "unauthorized" }, { status: 401, headers: { "WWW-Authenticate": "Bearer" } }),
  });
export const forbidden = () => new HTTPException(403, { res: Response.json({ error: "forbidden" }, { status: 403 }) });
const alreadyBootstrapped = () =>
  new HTTPException(409, { res: Response.json({ error: "already_bootstrapped" }, { status: 409 }) });

/** True while at least one un-revoked device token exists; the setup token is refused then. */
const ACTIVE_DEVICE_SQL = "SELECT 1 FROM api_tokens WHERE kind = 'device' AND revoked_at IS NULL LIMIT 1";

/** Only refresh last_used_at when it is older than this, to avoid a write per request. */
const LAST_USED_RESOLUTION_MS = 60_000;

/** Throws 403 unless the caller's token kind is one of `kinds`. */
export function requireKind<K extends string>(kind: string, kinds: readonly K[]) {
  if (!(kinds as readonly string[]).includes(kind)) throw forbidden();
}

export type MintedToken<K extends string = string> = { id: string; name: string; kind: K; createdAt: string; token: string };

/** What Sign in with Apple and pairing need from the token kit: minting a device token. */
/** What a mint is recorded as in the event log (when the token auth has one): who asked, and how. */
export interface MintEvent {
  env: PlatformBindings;
  actor: EventActor;
  /** `apple`, `pairing`, `api`, ... */
  method: string;
  correlation?: string;
}

export interface DeviceTokenMinter {
  mintApiToken(db: D1Database, name: string, kind: "device", event?: MintEvent): Promise<MintedToken>;
}

export interface TokenAuthOptions<K extends string> {
  /** First segment of every token, e.g. "be" for `be_dev_...`. */
  prefix: string;
  /**
   * Token kinds and the code each puts in the token, e.g.
   * `{device: "dev", service: "svc"}`. `device` is required (the app's
   * tokens; Apple sign-in and pairing mint it; it alone manages tokens).
   * The key order is the order in the kind enum's validation messages.
   */
  kinds: Record<K, string> & { device: string };
  /**
   * Another place a request may carry the token when it has no
   * `Authorization: Bearer` header (e.g. a WebSocket subprotocol). Return
   * null when it has none.
   */
  extraToken?: (req: Request) => string | null;
  /** The only route the setup token is accepted on (POST). Default `/v1/auth/tokens`. */
  setupPath?: string;
  /** The app's event log: mints (`token.minted`) and revokes (`token.revoked`) are recorded in it. Never the token. */
  events?: EventLog;
}

export interface TokenAuth<K extends string> {
  /** zod enum of the kinds, in the order given. */
  TokenKind: z.ZodType<K>;
  CreateTokenRequest: z.ZodType<{ name: string; kind: K }>;
  ApiTokenInfo: z.ZodType<{
    id: string;
    name: string;
    kind: K;
    createdAt: string;
    lastUsedAt: string | null;
    revokedAt: string | null;
  }>;
  /**
   * Bearer auth. Accepts a non-revoked api_tokens row (matched by SHA-256
   * hash), or OWNER_SETUP_TOKEN but only for POST `setupPath` and only while
   * no un-revoked device token exists (409 already_bootstrapped otherwise; it
   * works again once every device token is revoked).
   */
  requireAuth: MiddlewareHandler<PlatformEnv<K>>;
  /** POST/GET /tokens, DELETE /tokens/:id; mount at the parent of `setupPath` (`/v1/auth`). */
  routes: Hono<PlatformEnv<K>>;
  /**
   * Insert an api_tokens row (hash only) and return the plaintext token, which
   * exists nowhere else. With `event` and an event log, a `token.minted` event
   * is written in the same batch.
   */
  mintApiToken(db: D1Database, name: string, kind: K, event?: MintEvent): Promise<MintedToken<K>>;
  /** The event log given in the options, if any. */
  events?: EventLog;
}

/** Token management is limited to the setup token (mint only) and device tokens. */
function assertCanManage(kind: string, op: "mint" | "manage") {
  if (kind === "device") return;
  if (kind === "setup" && op === "mint") return;
  throw forbidden();
}

export function createTokenAuth<K extends string>(options: TokenAuthOptions<K>): TokenAuth<K> {
  const { prefix, kinds, extraToken, setupPath: setupRoute = "/v1/auth/tokens", events } = options;
  const kindList = Object.keys(kinds) as K[];
  if (!kindList.includes("device" as K)) throw new Error("createTokenAuth: kinds must include device");

  const kindEnum = z.enum(kindList as unknown as [string, ...string[]]);
  const TokenKind = kindEnum as unknown as z.ZodType<K>;
  const createTokenRequest = z.object({
    name: z.string().min(1).max(100),
    kind: kindEnum,
  });
  const CreateTokenRequest = createTokenRequest as unknown as TokenAuth<K>["CreateTokenRequest"];
  const apiTokenInfo = z.object({
    id: z.string(),
    name: z.string(),
    kind: kindEnum,
    createdAt: z.string(),
    lastUsedAt: z.string().nullable(),
    revokedAt: z.string().nullable(),
  });
  const ApiTokenInfo = apiTokenInfo as unknown as TokenAuth<K>["ApiTokenInfo"];

  type TokenRow = {
    id: string;
    name: string;
    kind: K;
    created_at: string;
    last_used_at: string | null;
    revoked_at: string | null;
  };
  const toInfo = (r: TokenRow) =>
    ApiTokenInfo.parse({
      id: r.id,
      name: r.name,
      kind: r.kind,
      createdAt: r.created_at,
      lastUsedAt: r.last_used_at,
      revokedAt: r.revoked_at,
    });

  const mintedEvent = (db: D1Database, id: string, name: string, kind: K, event: MintEvent) =>
    events!.statement(
      db,
      event.env,
      event.actor,
      { type: "token.minted", entity: { type: "token", id }, payload: { kind, name, method: event.method } },
      { correlation: event.correlation },
    );

  async function insertToken(db: D1Database, name: string, kind: K, guarded: boolean, event?: MintEvent): Promise<MintedToken<K> | null> {
    const code = kinds[kind];
    const token = `${prefix}_${code}_${base64url(crypto.getRandomValues(new Uint8Array(32)))}`;
    const id = crypto.randomUUID();
    const createdAt = nowIso();
    const sql = guarded
      ? `INSERT INTO api_tokens (id, name, kind, token_hash, created_at) SELECT ?, ?, ?, ?, ? WHERE NOT EXISTS (${ACTIVE_DEVICE_SQL})`
      : "INSERT INTO api_tokens (id, name, kind, token_hash, created_at) VALUES (?, ?, ?, ?, ?)";
    const insert = db.prepare(sql).bind(id, name, kind, await sha256Hex(token), createdAt);
    let changes: number;
    if (events && event && !guarded) {
      const [res] = await db.batch([insert, mintedEvent(db, id, name, kind, event)]);
      changes = res?.meta.changes ?? 0;
    } else {
      changes = (await insert.run()).meta.changes;
      // The guarded insert may write nothing (already bootstrapped): record only a real mint.
      if (changes && events && event) await mintedEvent(db, id, name, kind, event).run();
    }
    return changes ? { id, name, kind, createdAt, token } : null;
  }

  async function mintApiToken(db: D1Database, name: string, kind: K, event?: MintEvent): Promise<MintedToken<K>> {
    const minted = await insertToken(db, name, kind, false, event);
    if (!minted) throw new Error("api token insert wrote no row");
    return minted;
  }

  /**
   * Setup-token mint: inserts only while no un-revoked device token exists (null
   * otherwise), so concurrent setup mints cannot both pass the requireAuth check.
   */
  const mintBootstrapToken = (db: D1Database, name: string, kind: K, event?: MintEvent) => insertToken(db, name, kind, true, event);

  const requireAuth = createMiddleware<PlatformEnv<K>>(async (c, next) => {
    const header = c.req.header("Authorization") ?? "";
    const match = /^Bearer\s+(\S+)$/i.exec(header);
    const presented = match?.[1] ?? extraToken?.(c.req.raw) ?? null;
    if (!presented) throw unauthorized();

    const setup = c.env.OWNER_SETUP_TOKEN;
    const setupPath = c.req.method === "POST" && c.req.path === setupRoute;
    if (setupPath && setup && (await timingSafeEqualStr(presented, setup))) {
      if (await c.env.DB.prepare(ACTIVE_DEVICE_SQL).first()) throw alreadyBootstrapped();
      c.set("auth", { tokenId: null, kind: "setup" });
      return next();
    }

    const hash = await sha256Hex(presented);
    const row = await c.env.DB.prepare(
      "SELECT id, name, kind, last_used_at FROM api_tokens WHERE token_hash = ? AND revoked_at IS NULL",
    )
      .bind(hash)
      .first<{ id: string; name: string; kind: K; last_used_at: string | null }>();
    if (!row) {
      // A wrong token on the setup path (neither the setup token nor a live api token). Never log the token.
      if (setupPath) console.warn(JSON.stringify({ msg: "setup_token_rejected", requestId: c.get("requestId") }));
      throw unauthorized();
    }

    c.set("auth", { tokenId: row.id, tokenName: row.name, kind: row.kind });
    const now = Date.now();
    if (!row.last_used_at || now - Date.parse(row.last_used_at) > LAST_USED_RESOLUTION_MS) {
      const touch = c.env.DB.prepare("UPDATE api_tokens SET last_used_at = ? WHERE id = ?")
        .bind(new Date(now).toISOString(), row.id)
        .run();
      try {
        c.executionCtx.waitUntil(touch);
      } catch {
        await touch; // no ExecutionContext (e.g. app.request in unit tests)
      }
    }
    return next();
  });

  const routes = new Hono<PlatformEnv<K>>()
    .post("/tokens", async (c) => {
      assertCanManage(c.get("auth").kind, "mint");
      const body = parse(CreateTokenRequest, await readJson(c.req));
      const auth = c.get("auth");
      const event: MintEvent = { env: c.env, actor: actorFromAuth(auth), method: auth.kind === "setup" ? "setup_token" : "api", correlation: c.get("requestId") };
      const minted =
        auth.kind === "setup"
          ? await mintBootstrapToken(c.env.DB, body.name, body.kind, event)
          : await mintApiToken(c.env.DB, body.name, body.kind, event);
      if (!minted) throw alreadyBootstrapped();
      // The plaintext token is returned exactly once and never stored.
      return c.json(minted, 201);
    })
    .get("/tokens", async (c) => {
      assertCanManage(c.get("auth").kind, "manage");
      const { results } = await c.env.DB.prepare(
        "SELECT id, name, kind, created_at, last_used_at, revoked_at FROM api_tokens ORDER BY created_at DESC",
      ).all<TokenRow>();
      return c.json({ tokens: results.map(toInfo) });
    })
    .delete("/tokens/:id", async (c) => {
      assertCanManage(c.get("auth").kind, "manage");
      const id = c.req.param("id");
      const revoke = c.env.DB.prepare("UPDATE api_tokens SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL").bind(nowIso(), id);
      const res = await revoke.run();
      if (res.meta.changes && events) await events.record(c as unknown as Context<PlatformEnv>, { type: "token.revoked", entity: { type: "token", id } });
      if (!res.meta.changes) {
        const exists = await c.env.DB.prepare("SELECT 1 FROM api_tokens WHERE id = ?").bind(id).first();
        if (!exists) return c.json({ error: "not_found" }, 404);
      }
      return c.json({ id, revoked: true });
    });

  return { TokenKind, CreateTokenRequest, ApiTokenInfo, requireAuth, routes, mintApiToken, events };
}

export interface KindAllowListOptions {
  /** The token kind this restricts (e.g. a job worker's kind). Other kinds pass. */
  kind: string;
  /** Path prefixes the kind may use freely. */
  allowPrefixes?: string[];
  /** Further method + path pairs it may use (path without trailing slashes; HEAD counts as GET). */
  allowed: [method: string, path: RegExp][];
}

/** Limits one token kind to an allow-list of routes (403 forbidden otherwise). Mount after requireAuth. */
export function restrictTokenKind(options: KindAllowListOptions): MiddlewareHandler<PlatformEnv> {
  const { kind, allowPrefixes = [], allowed } = options;
  return createMiddleware<PlatformEnv>(async (c, next) => {
    if (c.get("auth").kind !== kind) return next();
    const path = c.req.path.replace(/\/+$/, "");
    if (allowPrefixes.some((p) => path.startsWith(p))) return next();
    const method = c.req.method === "HEAD" ? "GET" : c.req.method;
    if (allowed.some(([m, re]) => m === method && re.test(path))) return next();
    throw forbidden();
  });
}
