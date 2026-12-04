import { env, exports } from "cloudflare:workers";
import { mintApiToken } from "../src/auth";
import type { TokenKind } from "../src/env";

/** The Worker's default export (the `main` module), called like a real HTTP client. */
const worker = (exports as unknown as { default: Fetcher }).default;

export const SETUP_TOKEN = "test-setup-token";
const BASE = "https://api.test";

export function call(path: string, init: RequestInit & { token?: string; json?: unknown } = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  if (init.token) headers.set("Authorization", `Bearer ${init.token}`);
  let body = init.body;
  if (init.json !== undefined) {
    headers.set("Content-Type", "application/json");
    body = JSON.stringify(init.json);
  }
  return worker.fetch(`${BASE}${path}`, { ...init, headers, body });
}

/**
 * Fixture token, written straight to D1. The setup-token path refuses once a
 * device token exists (409 already_bootstrapped), so tests do not mint through it.
 */
export async function mintToken(kind: TokenKind = "device", name = `t-${crypto.randomUUID()}`) {
  return mintApiToken(env.DB, name, kind);
}
