import {
  AuthorizationError,
  CimdFetchError,
  OAuthProvider,
  authorizationErrorRedirect,
  type OAuthHelpers,
  type OAuthResourceContext,
} from "@cloudflare/workers-oauth-provider";
import { MCP_MEMORY_SCOPE, MCP_READ_SCOPE, MCP_WRITE_SCOPE, type McpAppEntrypoint, type McpCaller } from "@platform/contracts";
import { createEventLog } from "@platform/api";
import { pruneAuditStatement } from "./audit";
import { createFederation, type Federation, type GatewayAppConfig } from "./federation";
import {
  consentPage,
  exchangeGithubCode,
  fetchGithubUser,
  gatewayUserId,
  githubAuthorizeUrl,
  isOwner,
  messagePage,
  randomVerifier,
  s256,
} from "./github";
import { handleMcpRequest } from "./mcpServer";
import { createMemoryRoutes, enqueueMemoryRun } from "./memoryRoutes";

/**
 * The gateway Worker (`docs/mcp-gateway.md`): one OAuth authorization server
 * and one MCP endpoint (`/mcp`) in front of every app. The deployed gateway
 * repo is only config: `export default createGateway({apps: [...]})`.
 */

export interface GatewayEnv {
  /** Audit log (`migrations/0001_mcp_calls.sql`). */
  DB: D1Database;
  /** Grants, clients and tokens of the OAuth provider. */
  OAUTH_KV: KVNamespace;
  /** Provided by the OAuth provider in the default handler. */
  OAUTH_PROVIDER?: OAuthHelpers;
  /** The gateway's public origin, e.g. `https://personal-gateway-staging.example.workers.dev` (no trailing slash). */
  PUBLIC_URL: string;
  ENVIRONMENT: string;
  GIT_SHA?: string;
  /** Comma-separated GitHub user ids allowed to sign in. */
  GATEWAY_OWNER_GITHUB_IDS: string;
  /** GitHub OAuth app (callback `<PUBLIC_URL>/callback`). The secret is a Worker secret. */
  GITHUB_CLIENT_ID: string;
  GITHUB_CLIENT_SECRET: string;
  /** Kill switch: "0" or "false" answers every MCP request 503. */
  MCP_ENABLED?: string;
  /** Kill switch for writes: unless "1", grants never carry mcp:write. */
  MCP_WRITES?: string;
  /** Memory (docs/memory.md): "1" turns on the memory tools, the mcp:memory scope, the worker routes and the nightly run. */
  MEMORY_ENABLED?: string;
  /** The owner's time zone (local dates of memories and events). Default America/New_York. */
  TIME_ZONE?: string;
  /** Mints the first gateway token (`POST /v1/auth/tokens`) while no device token exists. A Worker secret. */
  OWNER_SETUP_TOKEN?: string;
  /** Optional Workers rate limiting binding (key = user id). */
  MCP_RATE_LIMITER?: { limit(o: { key: string }): Promise<{ success: boolean }> };
}

export interface GatewayAppBinding extends GatewayAppConfig {
  /** Name of the service binding (to the app's `McpEntrypoint`) in the gateway's wrangler config. */
  binding: string;
  /** Its memories stay out of `memory_brief` unless asked for (Health). */
  privateMemory?: boolean;
  /**
   * `"none"`: agent memory never touches this app. The memory worker does not read its events,
   * it has no cursor, its events cannot be a memory's source, and no memory may name it in
   * `apps` or `subject` (for an app holding other people's details, such as a CRM). Default `"on"`.
   */
  memory?: "on" | "none";
}

export interface GatewayOptions {
  apps: GatewayAppBinding[];
  serverInfo?: { name: string; version: string };
  instructions?: string;
}

type Props = { userId: string; githubLogin: string; clientName?: string };

const off = (v: string | undefined) => v === "0" || v === "false";
const writesOn = (env: GatewayEnv) => env.MCP_WRITES === "1";
const memoryOn = (env: GatewayEnv) => env.MEMORY_ENABLED === "1";
const timeZoneOf = (env: GatewayEnv) => env.TIME_ZONE || "America/New_York";
const html = (body: string, status = 200, headers = new Headers()) => {
  headers.set("content-type", "text/html; charset=utf-8");
  headers.set("cache-control", "no-store");
  return new Response(body, { status, headers });
};

export function createGateway<E extends GatewayEnv>(options: GatewayOptions) {
  // A federation per env object keeps the 60 s tool-list cache across requests of an isolate.
  const federations = new WeakMap<object, Federation>();
  const federationFor = (env: E) => {
    let f = federations.get(env);
    if (!f) {
      f = createFederation(
        options.apps.map((a) => ({ ...a, entrypoint: (env as unknown as Record<string, McpAppEntrypoint | undefined>)[a.binding] })),
      );
      federations.set(env, f);
    }
    return f;
  };

  const events = createEventLog<never>({ app: "gateway", timeZone: (env) => timeZoneOf(env as GatewayEnv) });
  const memoryApps = options.apps.filter((a) => a.memory !== "none");
  const noMemoryApps = options.apps.filter((a) => a.memory === "none").map((a) => a.id);
  const memoryRoutes = createMemoryRoutes({
    apps: memoryApps,
    noMemoryApps,
    events: events as never,
    federation: (env) => federationFor(env as E),
    timeZone: (env) => timeZoneOf(env as GatewayEnv),
  });

  const mcpApi = {
    async fetch(request: Request, env: E, ctx: OAuthResourceContext<Props>): Promise<Response> {
      if (off(env.MCP_ENABLED)) return Response.json({ error: "disabled" }, { status: 503 });
      const scopes = ctx.auth.scope.filter((s) => (s !== MCP_WRITE_SCOPE || writesOn(env)) && (s !== MCP_MEMORY_SCOPE || memoryOn(env)));
      if (!scopes.includes(MCP_READ_SCOPE)) return Response.json({ error: "insufficient_scope" }, { status: 403 });
      if (env.MCP_RATE_LIMITER) {
        const { success } = await env.MCP_RATE_LIMITER.limit({ key: ctx.props.userId });
        if (!success) return Response.json({ error: "rate_limited" }, { status: 429, headers: { "retry-after": "60" } });
      }
      const caller: McpCaller = {
        userId: ctx.props.userId,
        clientId: ctx.auth.clientId ?? "unknown",
        ...(ctx.props.clientName ? { clientName: ctx.props.clientName } : {}),
        scopes,
      };
      return handleMcpRequest(request, {
        federation: federationFor(env),
        caller,
        db: env.DB,
        waitUntil: (p) => ctx.waitUntil(p),
        serverInfo: options.serverInfo,
        instructions: options.instructions,
        ...(memoryOn(env) ? { memory: { apps: memoryApps, noMemoryApps, events: events as never, env: env as unknown as Record<string, unknown> } } : {}),
      });
    },
  };

  const defaultHandler = {
    async fetch(request: Request, env: E, _ctx: ExecutionContext): Promise<Response> {
      const url = new URL(request.url);
      if (url.pathname === "/health") {
        return Response.json({ ok: true, version: env.GIT_SHA || "unknown", environment: env.ENVIRONMENT });
      }
      if (url.pathname.startsWith("/v1/")) {
        if (!memoryOn(env)) return Response.json({ error: "not_found" }, { status: 404 });
        return memoryRoutes.app.fetch(request, env, _ctx);
      }
      if (url.pathname === "/") return html(messagePage("Personal gateway", "MCP endpoint: /mcp. Add it to Claude as a custom connector."));
      const oauth = env.OAUTH_PROVIDER!;
      try {
        if (url.pathname === "/authorize" && request.method === "GET") return await showConsent(request, env, oauth);
        if (url.pathname === "/authorize" && request.method === "POST") return await submitConsent(request, env, oauth);
        if (url.pathname === "/callback" && request.method === "GET") return await githubCallback(request, env, oauth);
      } catch (e) {
        if (e instanceof AuthorizationError && e.redirectTo) return Response.redirect(e.redirectTo, 302);
        if (e instanceof AuthorizationError) return html(messagePage("Could not connect", e.description ?? "This sign-in link expired. Start again from the app."), 400);
        if (e instanceof CimdFetchError) return html(messagePage("Could not connect", "This app could not be verified."), 400);
        throw e;
      }
      return Response.json({ error: "not_found" }, { status: 404 });
    },
  };

  const offeredScopes = (env: E) => [
    MCP_READ_SCOPE,
    ...(memoryOn(env) ? [MCP_MEMORY_SCOPE] : []),
    ...(writesOn(env) ? [MCP_WRITE_SCOPE] : []),
  ];

  async function showConsent(request: Request, env: E, oauth: OAuthHelpers) {
    const authRequest = await oauth.parseAuthRequest(request);
    const facts = await oauth.describeConsent(authRequest);
    const consent = await oauth.beginConsent(authRequest);
    return html(consentPage(facts, consent.handle, offeredScopes(env)), 200, consent.headers);
  }

  async function submitConsent(request: Request, env: E, oauth: OAuthHelpers) {
    const form = await request.formData();
    const handle = String(form.get("handle") ?? "");
    if (form.get("decision") !== "approve") {
      const denied = await oauth.denyConsent(request, handle);
      return new Response(null, { status: 302, headers: denied.headers });
    }
    const allowed = new Set(offeredScopes(env));
    const ticked = form.getAll("scope").map(String).filter((s) => allowed.has(s));
    const scope = [...new Set([MCP_READ_SCOPE, ...ticked])];
    const approved = await oauth.approveConsent(request, handle, { scope });
    const verifier = randomVerifier();
    const { state, headers } = await oauth.beginUpstream(approved.request, { data: { verifier }, headers: approved.headers });
    headers.set(
      "location",
      githubAuthorizeUrl({ clientId: env.GITHUB_CLIENT_ID, redirectUri: `${env.PUBLIC_URL}/callback`, state, codeChallenge: await s256(verifier) }),
    );
    return new Response(null, { status: 302, headers });
  }

  async function githubCallback(request: Request, env: E, oauth: OAuthHelpers) {
    const { request: original, data, headers } = await oauth.finishUpstream<{ verifier: string }>(request);
    const url = new URL(request.url);
    const code = url.searchParams.get("code");
    if (url.searchParams.get("error") || !code) {
      headers.set("location", authorizationErrorRedirect(original, "access_denied"));
      return new Response(null, { status: 302, headers });
    }
    const token = await exchangeGithubCode({
      clientId: env.GITHUB_CLIENT_ID,
      clientSecret: env.GITHUB_CLIENT_SECRET,
      code,
      verifier: data.verifier,
      redirectUri: `${env.PUBLIC_URL}/callback`,
    });
    const user = await fetchGithubUser(token);
    if (!isOwner(user.id, env.GATEWAY_OWNER_GITHUB_IDS)) {
      console.warn(JSON.stringify({ msg: "gateway_not_owner", githubId: user.id }));
      return html(messagePage("Not allowed", "This gateway only accepts its owner's GitHub account."), 403, headers);
    }
    const client = await oauth.lookupClient(original.clientId).catch(() => null);
    const userId = gatewayUserId(user.id);
    const { redirectTo } = await oauth.completeAuthorization({
      request: original,
      userId,
      metadata: { githubLogin: user.login, clientName: client?.clientName ?? null },
      scope: original.scope,
      props: { userId, githubLogin: user.login, ...(client?.clientName ? { clientName: client.clientName } : {}) } satisfies Props,
    });
    console.log(JSON.stringify({ msg: "gateway_authorized", userId, clientId: original.clientId, scope: original.scope }));
    headers.set("location", redirectTo);
    return new Response(null, { status: 302, headers });
  }

  const providers = new Map<string, OAuthProvider<E>>();
  const providerFor = (env: E) => {
    const base = env.PUBLIC_URL.replace(/\/+$/, "");
    let p = providers.get(base);
    if (!p) {
      p = new OAuthProvider<E>({
        apiRoute: "/mcp",
        apiHandler: mcpApi as never,
        defaultHandler: defaultHandler as never,
        authorizeEndpoint: "/authorize",
        tokenEndpoint: "/oauth/token",
        clientRegistrationEndpoint: "/oauth/register",
        clientIdMetadataDocumentEnabled: true,
        scopesSupported: [MCP_READ_SCOPE, MCP_MEMORY_SCOPE, MCP_WRITE_SCOPE, "offline_access"],
        requiredScopes: [MCP_READ_SCOPE],
        resourceMetadata: { resource: `${base}/mcp`, authorization_servers: [base], resource_name: "Personal apps" },
        // A grant lives while it is used: 30 days idle, then sign in again.
        refreshTokenIdleTTL: 30 * 86_400,
      });
      providers.set(base, p);
    }
    return p;
  };

  return {
    fetch(request: Request, env: E, ctx: ExecutionContext) {
      return providerFor(env).fetch(request, env, ctx);
    },
    async scheduled(_controller: ScheduledController, env: E, _ctx: ExecutionContext) {
      await pruneAuditStatement(env.DB).run();
      if (memoryOn(env)) {
        const jobId = await enqueueMemoryRun(env.DB, timeZoneOf(env));
        if (jobId) console.log(JSON.stringify({ msg: "memory_run_queued", jobId }));
      }
    },
  } satisfies ExportedHandler<E>;
}
