import type { EventActor } from "@platform/contracts";

/**
 * Bindings and Hono variables every platform app has. An app's own bindings
 * extend `PlatformBindings` (its generated `Env` usually satisfies it as is),
 * and its Hono env is `PlatformEnv<TokenKind, Bindings>`.
 */
export interface PlatformBindings {
  DB: D1Database;
  ENVIRONMENT: string;
  GIT_SHA: string;
  /** Comma-separated allowed origins; `*` (or unset) allows any. */
  CORS_ORIGINS?: string;
  /** Comma-separated bundle ids accepted as the Apple identity token's `aud`. */
  APPLE_AUDIENCES?: string;
  /** Secret that mints the first token while no un-revoked device token exists. */
  OWNER_SETUP_TOKEN?: string;
  /** Analytics Engine; telemetry writes to it only when bound. */
  METRICS?: AnalyticsEngineDataset;
}

export interface AuthContext<K extends string = string> {
  /** null when the caller authenticated with OWNER_SETUP_TOKEN. */
  tokenId: string | null;
  /** The token's name (`api_tokens.name`); the event log names agents by it. */
  tokenName?: string;
  kind: K | "setup";
  /**
   * Who is really acting, when the token is not the whole story: an MCP tool
   * running a route in process sets the model (`agent`, `mcp:<client>`, via
   * `mcp`). `actorFromAuth` returns it as is.
   */
  actor?: EventActor;
}

export type PlatformEnv<K extends string = string, B extends PlatformBindings = PlatformBindings> = {
  Bindings: B;
  Variables: { auth: AuthContext<K>; requestId: string };
};
