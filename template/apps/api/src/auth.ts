import { createTokenAuth } from "@platform/api";
import { TOKEN_PREFIX } from "./appInfo";
import type { TokenKind } from "./env";

/**
 * The app's bearer tokens (@platform/api createTokenAuth): `<prefix>_dev_` for the app,
 * `<prefix>_svc_` for automation. Only SHA-256 hashes are stored (`api_tokens`).
 */
export const TOKEN_KINDS: Record<TokenKind, string> = { device: "dev", service: "svc" };

export const tokenAuth = createTokenAuth<TokenKind>({ prefix: TOKEN_PREFIX, kinds: TOKEN_KINDS });

/** Bearer auth for /v1/*. */
export const requireAuth = tokenAuth.requireAuth;
/** POST/GET /v1/auth/tokens, DELETE /v1/auth/tokens/:id. */
export const authRoutes = tokenAuth.routes;
/** Insert an api_tokens row (hash only) and return the plaintext token, which exists nowhere else. */
export const mintApiToken = (db: D1Database, name: string, kind: TokenKind) => tokenAuth.mintApiToken(db, name, kind);
