import { Platform } from "react-native";
import { AppleSignInResponse } from "@platform/contracts";
import { postJson } from "../http/client";
import { defaultDeviceName } from "./pairing";

/**
 * Sign in with Apple (contract: @platform/contracts src/appleAuth.ts). iOS asks for
 * an identity token, the server checks it against Apple's keys and answers with
 * a device token. Pairing stays as the fallback. The native module is loaded
 * lazily so the web bundle and Jest never touch it. Neither the identity token
 * nor the device token is ever logged.
 */

export type AppleFailure = "cancelled" | "not_owner" | "invalid_token" | "unavailable" | "network" | "failed";
export type AppleResult = { ok: true; token: string } | { ok: false; reason: AppleFailure; message: string };

export const APPLE_MESSAGES: Record<Exclude<AppleFailure, "cancelled">, string> = {
  not_owner: "This Apple ID is not the owner of this app.",
  invalid_token: "Apple's sign-in was not accepted. Try again.",
  unavailable: "Apple sign-in is not available right now. Try again, or use a code.",
  network: "Could not reach the server. Try again.",
  failed: "Sign in did not work. Try again.",
};

type AppleModule = typeof import("expo-apple-authentication");

export type AppleDeps = {
  platform?: string;
  /** Loads the native module. Only called on iOS. */
  loadModule?: () => AppleModule;
  deviceName?: () => string;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
};

export function loadAppleModule(): AppleModule {
  // Loaded lazily so the web bundle and Jest never touch the native module.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require("expo-apple-authentication") as AppleModule;
}

const fail = (reason: AppleFailure, message?: string): AppleResult => ({
  ok: false,
  reason,
  message: message ?? (reason === "cancelled" ? "" : APPLE_MESSAGES[reason]),
});

/** True on an iOS device with Sign in with Apple; false on web and Android (without loading the module). */
export async function isAppleSignInAvailable(deps: AppleDeps = {}): Promise<boolean> {
  if ((deps.platform ?? Platform.OS) !== "ios") return false;
  try {
    return await (deps.loadModule ?? loadAppleModule)().isAvailableAsync();
  } catch {
    return false;
  }
}

export async function signInWithApple(deps: AppleDeps = {}): Promise<AppleResult> {
  if ((deps.platform ?? Platform.OS) !== "ios") return fail("unavailable");
  let identityToken: string | null | undefined;
  try {
    const apple = (deps.loadModule ?? loadAppleModule)();
    const credential = await apple.signInAsync({ requestedScopes: [] });
    identityToken = credential.identityToken;
  } catch (e) {
    const code = (e as { code?: string } | null)?.code;
    if (code === "ERR_REQUEST_CANCELED") return fail("cancelled");
    if (code === "ERR_APPLE_AUTHENTICATION_UNAVAILABLE") return fail("unavailable");
    return fail("failed");
  }
  if (!identityToken) return fail("failed");

  let res: { status: number; json: unknown };
  try {
    res = await postJson("/v1/auth/apple", { identityToken, deviceName: (deps.deviceName ?? defaultDeviceName)() }, { baseUrl: deps.baseUrl, fetchImpl: deps.fetchImpl });
  } catch {
    return fail("network");
  }
  if (res.status === 200) {
    const parsed = AppleSignInResponse.safeParse(res.json);
    return parsed.success ? { ok: true, token: parsed.data.token } : fail("failed");
  }
  if (res.status === 403) return fail("not_owner");
  if (res.status === 401) return fail("invalid_token");
  if (res.status === 503) return fail("unavailable");
  return fail("failed");
}
