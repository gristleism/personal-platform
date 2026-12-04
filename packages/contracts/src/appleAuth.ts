import { z } from "zod";

/**
 * Sign in with Apple: the app's main sign-in.
 *
 *   App: asks iOS for an Apple identity token (a JWT signed by Apple whose
 *   audience is this app's bundle id), then POST /v1/auth/apple (no auth).
 *   Server: verifies the token against Apple's published keys, then
 *     - no owner bound yet: binds this Apple user id as the owner (first
 *       sign-in wins; only a build signed with our bundle id can obtain a
 *       token with our audience) and returns a new device token;
 *     - the bound owner: returns a new device token;
 *     - any other Apple user id: 403 `not_owner`.
 *
 * Device pairing (pairing.ts) stays as the fallback for the web build.
 */

export const APPLE_ISSUER = "https://appleid.apple.com";
export const APPLE_JWKS_URL = "https://appleid.apple.com/auth/keys";

export const AppleSignInRequest = z.object({
  /** `identityToken` from expo-apple-authentication (a compact JWT). */
  identityToken: z.string().min(20).max(8192),
  /** Used as the new token's name, e.g. "Ian's iPhone". */
  deviceName: z.string().min(1).max(100),
});
export type AppleSignInRequest = z.infer<typeof AppleSignInRequest>;

/** 200. `ownerBound` is true when this sign-in was the one that bound the owner. */
export const AppleSignInResponse = z.object({
  token: z.string(),
  tokenId: z.string(),
  ownerBound: z.boolean(),
});
export type AppleSignInResponse = z.infer<typeof AppleSignInResponse>;

/**
 * Error bodies are `{ error: AppleSignInError }`:
 * 400 invalid_request (body), 401 invalid_token (bad signature, issuer,
 * audience, expiry or shape), 403 not_owner, 503 apple_unavailable (could not
 * fetch Apple's keys), 503 not_configured (no audience configured).
 */
export const AppleSignInError = z.enum(["invalid_request", "invalid_token", "not_owner", "apple_unavailable", "not_configured"]);
export type AppleSignInError = z.infer<typeof AppleSignInError>;
