import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { formatPairingCode } from "@platform/contracts";
import { Body, Button, Meta, Stack, Title } from "@platform/ui/atoms";
import { appleStandIn } from "../testHooks";
import { useStyles, useUnitTheme, type UnitTheme } from "@platform/ui/theme";
import { APPLE_MESSAGES, isAppleSignInAvailable, loadAppleModule, signInWithApple, type AppleResult } from "./apple";
import { createPairingController, verifyToken, type PairingController, type PairingState } from "./pairing";
import { signIn } from "./session";
import { getPendingPairing } from "./tokenStore";

/** Shown in place of the code until there is one. The hyphen is non-breaking so the code never wraps. */
export const CODE_PLACEHOLDER = "----‑----";

const makeStyles = (u: UnitTheme) => ({
  screen: { flex: 1, backgroundColor: u.bg },
  scroll: { flexGrow: 1, paddingHorizontal: u.gutter, paddingTop: u.space.xxxl, paddingBottom: u.space.xxl },
  column: { width: "100%" as const, maxWidth: u.maxContentWidth, alignSelf: "center" as const, gap: u.space.xxl },
  codeBox: { paddingVertical: u.space.xl, borderTopWidth: u.hairline, borderBottomWidth: u.hairline, borderColor: u.line },
  code: { ...u.fonts.regular, ...u.type.lg, color: u.fg },
  codeIdle: { color: u.muted },
  statusRow: { gap: u.space.xs },
  tokenBox: { gap: u.space.md, paddingTop: u.space.lg, borderTopWidth: u.hairline, borderColor: u.line },
  field: {
    minHeight: u.touch,
    paddingHorizontal: u.space.lg,
    paddingVertical: u.space.md,
    borderWidth: u.hairline,
    borderColor: u.line,
    borderRadius: u.radius,
    backgroundColor: u.bg,
    color: u.fg,
    ...u.fonts.regular,
    ...u.type.md,
    ...(Platform.OS === "web" ? ({ outlineWidth: 0 } as object) : {}),
  },
  fieldFocused: { borderColor: u.fg },
  appleBox: { gap: u.space.md },
  appleButton: { width: "100%" as const, height: u.optionHeight },
  standIn: { width: "100%" as const, height: u.optionHeight, alignItems: "center" as const, justifyContent: "center" as const, borderRadius: u.radius, backgroundColor: u.fg },
  standInLabel: { ...u.fonts.regular, ...u.type.md, color: u.bg },
  pressed: { opacity: u.pressedOpacity },
});

function statusLine(s: PairingState): string {
  switch (s.status) {
    case "starting":
      return "Getting a code";
    case "waiting":
      return s.offline ? "No connection. Trying again." : "Waiting for approval";
    case "expired":
      return "This code has expired";
    case "error":
      return s.message;
    case "done":
      return "Approved";
  }
}

/** "Expires in 9 minutes", or null when there is nothing to count down. */
export function expiryLine(expiresAt: string, now: number): string {
  const ms = Date.parse(expiresAt) - now;
  if (!Number.isFinite(ms)) return "";
  if (ms <= 0) return "Expired";
  const min = Math.ceil(ms / 60_000);
  return min <= 1 ? "Expires in under a minute" : `Expires in ${min} minutes`;
}

export function spokenCode(code: string): string {
  return `Pairing code ${code.split("").join(" ")}`;
}

function usePairingState(c: PairingController): PairingState {
  return useSyncExternalStore(c.subscribe, c.getState, c.getState);
}

/** What the app says on its sign-in screen. */
export type SignInCopy = {
  /** The screen's headline: the app's name. */
  title: string;
  /** The line under the pairing code: where to give the code. */
  codeInstructions: string;
  /** Placeholder of the pasted-token field (e.g. the token prefix). */
  tokenPlaceholder?: string;
  /** Path of a cheap authenticated GET that checks a pasted token (only a 200 signs in). */
  verifyPath: () => string;
};

/**
 * First screen of a signed-out install. Shows a pairing code to give to Claude,
 * and moves on by itself (the session flips to signedIn) once it is approved.
 * A pasted device token is the fallback.
 */
export function SignInScreen({
  title,
  codeInstructions,
  tokenPlaceholder,
  verifyPath,
  controller,
  appleAvailable,
  appleSignIn = signInWithApple,
}: SignInCopy & {
  controller?: PairingController;
  /** Overrides the availability check (tests). */
  appleAvailable?: boolean;
  appleSignIn?: () => Promise<AppleResult>;
}) {
  const u = useUnitTheme();
  const s = useStyles(makeStyles);
  const pairing = useMemo(() => controller ?? createPairingController({ onApproved: signIn }), [controller]);
  const state = usePairingState(pairing);
  const [now, setNow] = useState(() => Date.now());
  const [showToken, setShowToken] = useState(false);
  const [token, setToken] = useState("");
  const [focused, setFocused] = useState(false);
  const [tokenError, setTokenError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);

  // Apple first when it is available (checked once on iOS; the web test hook stands in for it).
  const standIn = appleStandIn();
  const [avail, setAvail] = useState<boolean | null>(() => (appleAvailable !== undefined ? appleAvailable : standIn ? true : Platform.OS === "ios" ? null : false));
  const [codeOpen, setCodeOpen] = useState(false);
  const [apple, setApple] = useState<{ working: boolean; message: string }>({ working: false, message: "" });
  useEffect(() => {
    if (avail !== null) return;
    let live = true;
    void isAppleSignInAvailable().then((ok) => live && setAvail(ok));
    return () => void (live = false);
  }, [avail]);
  // A pairing saved before (and still valid) keeps its code on screen so it still works.
  useEffect(() => {
    if (avail !== true || standIn) return;
    let live = true;
    void getPendingPairing()
      .then((p) => {
        if (live && p && Date.parse(p.expiresAt) > Date.now()) setCodeOpen(true);
      })
      .catch(() => undefined);
    return () => void (live = false);
  }, [avail, standIn]);

  const showCode = avail === false || codeOpen;
  useEffect(() => {
    if (!showCode) return;
    void pairing.start();
    return () => pairing.stop();
  }, [pairing, showCode]);

  async function startApple() {
    if (apple.working) return;
    if (standIn) {
      setApple({ working: false, message: APPLE_MESSAGES.network });
      return;
    }
    setApple({ working: true, message: "" });
    const result = await appleSignIn();
    if (!result.ok) {
      setApple({ working: false, message: result.reason === "cancelled" ? "" : result.message });
      return;
    }
    pairing.stop();
    try {
      await signIn(result.token);
    } catch {
      setApple({ working: false, message: "Could not save the sign-in on this phone." });
    }
  }
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(t);
  }, []);

  const code = state.status === "waiting" ? state.code : null;
  const retryable = state.status === "expired" || state.status === "error";

  async function submitToken() {
    const t = token.trim();
    if (!t || checking) return;
    setChecking(true);
    setTokenError(null);
    const result = await verifyToken(t, verifyPath());
    if (result === "ok") {
      try {
        await signIn(t);
      } catch {
        setTokenError("Could not save the token on this phone.");
      }
    } else {
      setTokenError(result === "unauthorized" ? "That token was not accepted." : "Could not reach the server. Check the connection and try again.");
    }
    setChecking(false);
  }

  return (
    <SafeAreaView style={s.screen} edges={["top", "bottom", "left", "right"]} testID="sign-in-screen">
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <ScrollView contentContainerStyle={s.scroll} keyboardShouldPersistTaps="handled">
          <View style={s.column}>
            <Title>{title}</Title>

            {avail === true ? (
              <View style={s.appleBox}>
                <Body>Sign in with the Apple ID that owns this app.</Body>
                {standIn ? (
                  <Pressable
                    testID="apple-button"
                    accessibilityRole="button"
                    onPress={() => void startApple()}
                    style={({ pressed }) => [s.standIn, pressed && s.pressed]}
                  >
                    <Text style={s.standInLabel}>Sign in with Apple</Text>
                  </Pressable>
                ) : (
                  <AppleButton dark={u.scheme === "dark"} onPress={() => void startApple()} style={s.appleButton} />
                )}
                {apple.working || apple.message ? <Meta testID="apple-status">{apple.working ? "Signing in" : apple.message}</Meta> : null}
              </View>
            ) : null}

            {avail === true && !codeOpen ? <Button label="Use a code instead" variant="link" onPress={() => setCodeOpen(true)} testID="use-code" /> : null}

            {showCode ? (
              <>
                <View style={s.codeBox}>
                  <Text
                    selectable
                    testID="pairing-code"
                    accessibilityLabel={code ? spokenCode(code) : "No code yet"}
                    style={[s.code, !code && s.codeIdle]}
                  >
                    {code ? formatPairingCode(code) : CODE_PLACEHOLDER}
                  </Text>
                </View>

                <Stack gap="sm">
                  <Body>{codeInstructions}</Body>
                  <View style={s.statusRow}>
                    <Meta testID="pairing-status">{statusLine(state)}</Meta>
                    {state.status === "waiting" ? <Meta testID="pairing-expiry">{expiryLine(state.expiresAt, now)}</Meta> : null}
                  </View>
                </Stack>

                <View>
                  <Button label="Get a new code" variant={retryable ? "outline" : "plain"} onPress={() => void pairing.restart()} testID="pairing-new-code" />
                </View>
              </>
            ) : null}

            {showCode ? (
              <View style={s.tokenBox}>
                {showToken ? (
                  <Stack gap="md">
                    <TextInput
                      testID="token-input"
                      value={token}
                      onChangeText={(t) => {
                        setToken(t);
                        setTokenError(null);
                      }}
                      onSubmitEditing={() => void submitToken()}
                      placeholder={tokenPlaceholder}
                      placeholderTextColor={u.muted}
                      accessibilityLabel="Device token"
                      secureTextEntry
                      autoCapitalize="none"
                      autoCorrect={false}
                      returnKeyType="go"
                      onFocus={() => setFocused(true)}
                      onBlur={() => setFocused(false)}
                      style={[s.field, focused && s.fieldFocused]}
                    />
                    {tokenError ? <Meta testID="token-error">{tokenError}</Meta> : null}
                    <View>
                      <Button label={checking ? "Checking" : "Sign in"} variant="primary" onPress={() => void submitToken()} disabled={checking || !token.trim()} testID="token-submit" />
                    </View>
                  </Stack>
                ) : (
                  <Button label="Use a token instead" variant="link" onPress={() => setShowToken(true)} testID="token-toggle" />
                )}
              </View>
            ) : null}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

/** Apple's own button (their guidelines require it): black in light mode, white in dark, square corners. */
function AppleButton({ dark, onPress, style }: { dark: boolean; onPress: () => void; style: object }) {
  const A = loadAppleModule();
  return (
    <A.AppleAuthenticationButton
      buttonType={A.AppleAuthenticationButtonType.SIGN_IN}
      buttonStyle={dark ? A.AppleAuthenticationButtonStyle.WHITE : A.AppleAuthenticationButtonStyle.BLACK}
      cornerRadius={0}
      onPress={onPress}
      style={style}
    />
  );
}
