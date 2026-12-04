import { z } from "zod";

/**
 * Device pairing: how the app gets its device token without a secret ever
 * being typed, pasted or shown outside the phone (the device authorization
 * pattern, RFC 8628).
 *
 *   1. App: POST /v1/auth/pair/start (no auth) -> { pairingId, secret, code }.
 *      The app keeps pairingId + secret and shows the code.
 *   2. Owner: reads the code to something already signed in (a signed-in
 *      device, or automation holding a service token), which calls
 *      POST /v1/auth/pair/approve { code }.
 *   3. App: polls POST /v1/auth/pair/claim { pairingId, secret } (no auth) and
 *      receives the device token exactly once.
 *
 * The code alone is useless: approving needs an existing token, claiming
 * needs the secret that never left the phone.
 */

/** A pairing must be approved and claimed within this long of being started. */
export const PAIRING_TTL_SECONDS = 600;
/** How often the app polls /claim while waiting. */
export const PAIRING_POLL_SECONDS = 3;
/** At most this many unexpired, unclaimed pairings exist at once (start returns 429 beyond it). */
export const PAIRING_MAX_PENDING = 10;
/** Code alphabet: no 0/O, 1/I/L, so it can be read aloud or retyped. */
export const PAIRING_CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const PAIRING_CODE_LENGTH = 8;

/** "abcd-efgh", "ABCD EFGH" -> "ABCDEFGH". Returns null when it is not a well-formed code. */
export function normalizePairingCode(input: string): string | null {
  const code = input.toUpperCase().replace(/[\s-]/g, "");
  if (code.length !== PAIRING_CODE_LENGTH) return null;
  for (const ch of code) if (!PAIRING_CODE_ALPHABET.includes(ch)) return null;
  return code;
}

/** "ABCDEFGH" -> "ABCD-EFGH" for display. */
export function formatPairingCode(code: string): string {
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}

export const PairingStartRequest = z.object({
  /** Shown to the approver and used as the new token's name, e.g. "Ian's iPhone". */
  deviceName: z.string().min(1).max(100),
});
export type PairingStartRequest = z.infer<typeof PairingStartRequest>;

export const PairingStartResponse = z.object({
  pairingId: z.string(),
  /** Proves the claimer is the device that started the pairing. Stored only as a hash on the server. */
  secret: z.string(),
  /** PAIRING_CODE_LENGTH characters of PAIRING_CODE_ALPHABET, unformatted. */
  code: z.string(),
  expiresAt: z.string(),
  pollIntervalSeconds: z.number(),
});
export type PairingStartResponse = z.infer<typeof PairingStartResponse>;

export const PairingApproveRequest = z.object({ code: z.string().min(1).max(32) });
export type PairingApproveRequest = z.infer<typeof PairingApproveRequest>;

export const PairingApproveResponse = z.object({
  pairingId: z.string(),
  deviceName: z.string(),
  approved: z.literal(true),
});
export type PairingApproveResponse = z.infer<typeof PairingApproveResponse>;

export const PairingClaimRequest = z.object({ pairingId: z.string(), secret: z.string() });
export type PairingClaimRequest = z.infer<typeof PairingClaimRequest>;

/**
 * 200 for all three. `approved` is returned once: the token is minted at that
 * moment and the pairing is then spent (later claims are 404, like an unknown
 * id or a wrong secret). `expired` means start again.
 */
export const PairingClaimResponse = z.discriminatedUnion("status", [
  z.object({ status: z.literal("pending"), expiresAt: z.string() }),
  z.object({ status: z.literal("approved"), token: z.string(), tokenId: z.string() }),
  z.object({ status: z.literal("expired") }),
]);
export type PairingClaimResponse = z.infer<typeof PairingClaimResponse>;
