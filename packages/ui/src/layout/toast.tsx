import { useCallback, useEffect, useState } from "react";
import { Text, View } from "react-native";
import { useStyles, type UnitTheme } from "../theme";

const makeStyles = (u: UnitTheme) => ({
  toast: { paddingHorizontal: u.gutter, paddingVertical: u.space.sm, borderTopWidth: u.hairline, borderTopColor: u.line, backgroundColor: u.raise },
  toastText: { ...u.fonts.regular, ...u.type.sm, color: u.fg },
});

export const TOAST_MS = 3000;

/** A one-line notice on a raised strip over a hairline (place it above the bottom bar), announced politely. Nothing when `message` is null. */
export function Toast({ message, testID }: { message: string | null; testID?: string }) {
  const s = useStyles(makeStyles);
  if (!message) return null;
  return (
    <View style={s.toast} testID={testID}>
      <Text style={s.toastText} accessibilityLiveRegion="polite" aria-live="polite">
        {message}
      </Text>
    </View>
  );
}

/** `const [toast, show] = useToast()`: `show("Saved")` shows it for `ms` (3 s), a newer message replaces it. */
export function useToast(ms = TOAST_MS): [string | null, (message: string) => void] {
  const [toast, setToast] = useState<string | null>(null);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), ms);
    return () => clearTimeout(t);
  }, [toast, ms]);
  return [toast, useCallback((m: string) => setToast(m), [])];
}
