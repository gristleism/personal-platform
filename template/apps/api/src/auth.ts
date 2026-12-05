import { createTokenAuth, widgetTokenRestriction } from "@platform/api";
import { WIDGET_TOKEN_CODE, WIDGET_TOKEN_KIND } from "@app/shared";
import { TOKEN_PREFIX } from "./appInfo";
import { events } from "./events";
import type { TokenKind } from "./env";

/**
 * The app's bearer tokens (@platform/api createTokenAuth): `<prefix>_dev_` for the app,
 * `<prefix>_svc_` for automation, `<prefix>_wdg_` for the home-screen widget (GET /v1/today only).
 * Only SHA-256 hashes are stored (`api_tokens`).
 */
export const TOKEN_KINDS: Record<TokenKind, string> = { device: "dev", service: "svc", [WIDGET_TOKEN_KIND]: WIDGET_TOKEN_CODE };

export const tokenAuth = createTokenAuth<TokenKind>({ prefix: TOKEN_PREFIX, kinds: TOKEN_KINDS, events });

/** Bearer auth for /v1/*. */
export const requireAuth = tokenAuth.requireAuth;
/** Limits widget tokens to GET /v1/today; mounted right after requireAuth. */
export const restrictWidgetTokens = widgetTokenRestriction();
/** POST/GET /v1/auth/tokens, DELETE /v1/auth/tokens/:id. */
export const authRoutes = tokenAuth.routes;
/** Insert an api_tokens row (hash only) and return the plaintext token, which exists nowhere else. */
export const mintApiToken = (db: D1Database, name: string, kind: TokenKind) => tokenAuth.mintApiToken(db, name, kind);
