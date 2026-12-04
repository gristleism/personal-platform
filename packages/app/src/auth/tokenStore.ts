import { Platform } from "react-native";
import * as SecureStore from "expo-secure-store";

/**
 * Storage keys. An app that already stored its token under other keys passes
 * them with `configureTokenStore` before the first read (existing installs must
 * keep their sign-in).
 */
export type TokenStoreKeys = { token: string; pendingPairing: string };
export const DEFAULT_TOKEN_STORE_KEYS: TokenStoreKeys = { token: "app_api_token", pendingPairing: "app_pending_pairing" };
let keys: TokenStoreKeys = DEFAULT_TOKEN_STORE_KEYS;

export function configureTokenStore(next: Partial<TokenStoreKeys>): void {
  keys = { ...keys, ...next };
}
export const tokenStoreKeys = (): TokenStoreKeys => keys;

/** Bearer token storage: SecureStore on native, localStorage on web. */
export async function getToken(): Promise<string | null> {
  try {
    if (Platform.OS === "web") return globalThis.localStorage?.getItem(keys.token) ?? null;
    return await SecureStore.getItemAsync(keys.token);
  } catch {
    return null;
  }
}

export async function setToken(token: string): Promise<void> {
  if (Platform.OS === "web") {
    globalThis.localStorage?.setItem(keys.token, token);
    return;
  }
  await SecureStore.setItemAsync(keys.token, token);
}

export async function clearToken(): Promise<void> {
  if (Platform.OS === "web") {
    globalThis.localStorage?.removeItem(keys.token);
    return;
  }
  await SecureStore.deleteItemAsync(keys.token);
}

/** A pairing in progress. Holds the claim secret, so it lives in the same secure storage as the token. */
export type PendingPairing = { pairingId: string; secret: string; code: string; expiresAt: string; pollIntervalSeconds?: number };

export async function getPendingPairing(): Promise<PendingPairing | null> {
  try {
    const raw = Platform.OS === "web" ? (globalThis.localStorage?.getItem(keys.pendingPairing) ?? null) : await SecureStore.getItemAsync(keys.pendingPairing);
    if (!raw) return null;
    const p = JSON.parse(raw) as Partial<PendingPairing>;
    if (typeof p.pairingId !== "string" || typeof p.secret !== "string" || typeof p.code !== "string" || typeof p.expiresAt !== "string") return null;
    return p as PendingPairing;
  } catch {
    return null;
  }
}

export async function setPendingPairing(p: PendingPairing): Promise<void> {
  const raw = JSON.stringify(p);
  if (Platform.OS === "web") {
    globalThis.localStorage?.setItem(keys.pendingPairing, raw);
    return;
  }
  await SecureStore.setItemAsync(keys.pendingPairing, raw);
}

export async function clearPendingPairing(): Promise<void> {
  try {
    if (Platform.OS === "web") globalThis.localStorage?.removeItem(keys.pendingPairing);
    else await SecureStore.deleteItemAsync(keys.pendingPairing);
  } catch {
    /* nothing to clear */
  }
}
