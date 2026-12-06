/**
 * GitHub as the gateway's sign-in: the owner proves who they are with their
 * GitHub account, and only the GitHub user ids in `GATEWAY_OWNER_GITHUB_IDS`
 * get a grant. The GitHub token is used once to read the user and is never
 * stored. Pure functions (fetch injected) so they run in Node tests.
 */

export const GITHUB_AUTHORIZE_URL = "https://github.com/login/oauth/authorize";
export const GITHUB_TOKEN_URL = "https://github.com/login/oauth/access_token";
export const GITHUB_USER_URL = "https://api.github.com/user";

type Fetch = typeof fetch;

export function githubAuthorizeUrl(o: { clientId: string; redirectUri: string; state: string; codeChallenge: string }): string {
  const u = new URL(GITHUB_AUTHORIZE_URL);
  u.searchParams.set("client_id", o.clientId);
  u.searchParams.set("redirect_uri", o.redirectUri);
  u.searchParams.set("state", o.state);
  u.searchParams.set("code_challenge", o.codeChallenge);
  u.searchParams.set("code_challenge_method", "S256");
  // No scope: the public profile (id, login) is all the gateway reads.
  u.searchParams.set("allow_signup", "false");
  return u.toString();
}

export async function exchangeGithubCode(
  o: { clientId: string; clientSecret: string; code: string; verifier: string; redirectUri: string },
  fetchImpl: Fetch = fetch,
): Promise<string> {
  const res = await fetchImpl(GITHUB_TOKEN_URL, {
    method: "POST",
    headers: { accept: "application/json", "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: o.clientId,
      client_secret: o.clientSecret,
      code: o.code,
      code_verifier: o.verifier,
      redirect_uri: o.redirectUri,
    }),
  });
  const body = (await res.json().catch(() => ({}))) as { access_token?: string; error?: string; error_description?: string };
  if (!res.ok || !body.access_token) throw new Error(`GitHub sign-in failed: ${body.error_description ?? body.error ?? `HTTP ${res.status}`}`);
  return body.access_token;
}

export async function fetchGithubUser(token: string, fetchImpl: Fetch = fetch): Promise<{ id: number; login: string }> {
  const res = await fetchImpl(GITHUB_USER_URL, {
    headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "user-agent": "personal-gateway" },
  });
  if (!res.ok) throw new Error(`GitHub user lookup failed: HTTP ${res.status}`);
  const body = (await res.json()) as { id?: unknown; login?: unknown };
  if (typeof body.id !== "number" || typeof body.login !== "string") throw new Error("GitHub user lookup returned no id");
  return { id: body.id, login: body.login };
}

/** `GATEWAY_OWNER_GITHUB_IDS`: comma-separated numeric GitHub user ids. Empty = nobody. */
export function isOwner(githubId: number, allowList: string | undefined): boolean {
  return (allowList ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .some((s) => /^\d+$/.test(s) && Number(s) === githubId);
}

/** The gateway's user id for a GitHub user (no `:`, which the OAuth library forbids). */
export const gatewayUserId = (githubId: number) => `github-${githubId}`;

export async function s256(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return btoa(String.fromCharCode(...new Uint8Array(digest)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

export function randomVerifier(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

// ---- pages --------------------------------------------------------------------

export const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const SCOPE_WORDS: Record<string, string> = {
  "mcp:read": "Read your apps' data",
  "mcp:write": "Change your apps' data (queue jobs, add items, pause topics); never delete",
  "mcp:memory": "Save memories about your history, with their sources",
  offline_access: "Stay connected (refresh tokens)",
};

const page = (title: string, body: string) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
body{font:16px/1.5 "Helvetica Neue",Helvetica,Arial,sans-serif;max-width:34rem;margin:3rem auto;padding:0 1.25rem;color:#111;background:#fff}
h1{font-size:1.25rem;font-weight:400;margin:0 0 1rem}
p{margin:0 0 1rem}label{display:block;margin:.5rem 0}
button{font:inherit;padding:.6rem 1.1rem;margin-right:.5rem;border:1px solid #111;background:#fff;color:#111;cursor:pointer}
button[value=approve]{background:#111;color:#fff;font-weight:700}
.warn{border-left:3px solid #111;padding-left:.75rem}
@media (prefers-color-scheme:dark){body{background:#111;color:#eee}button{background:#111;color:#eee;border-color:#eee}button[value=approve]{background:#eee;color:#111}.warn{border-color:#eee}}
</style></head><body>${body}</body></html>`;

export interface ConsentFacts {
  clientName: string;
  clientDomain?: string;
  redirectHost: string;
  redirectIsLoopback: boolean;
  scope: string[];
}

/** The consent page, shown before the GitHub redirect. Every client-supplied string is escaped. */
export function consentPage(facts: ConsentFacts, handle: string, offered: string[]): string {
  const name = escapeHtml(facts.clientName);
  const origin = facts.clientDomain
    ? `Published by <strong>${escapeHtml(facts.clientDomain)}</strong>.`
    : "This app registered itself; its name is not verified.";
  const requested = new Set(facts.scope.length ? facts.scope : ["mcp:read"]);
  const boxes = offered
    .map((s) => {
      const checked = requested.has(s) || s === "mcp:memory" ? " checked" : "";
      return `<label><input type="checkbox" name="scope" value="${escapeHtml(s)}"${checked}> ${escapeHtml(SCOPE_WORDS[s] ?? s)}</label>`;
    })
    .join("");
  return page(
    `Connect ${facts.clientName}`,
    `<h1>Let ${name} use your personal apps?</h1>
<p>${origin} Access goes to <strong>${escapeHtml(facts.redirectHost)}</strong>.</p>
${facts.redirectIsLoopback ? '<p class="warn"><strong>This sends access to an app on this computer.</strong> Continue only if you just started connecting from it.</p>' : ""}
<p>After this you sign in with GitHub; only the owner's account is accepted.</p>
<form method="post">
<input type="hidden" name="handle" value="${escapeHtml(handle)}">
${boxes}
<p><button name="decision" value="approve">Continue with GitHub</button><button name="decision" value="deny">Cancel</button></p>
</form>`,
  );
}

export const messagePage = (title: string, message: string) => page(title, `<h1>${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p>`);
