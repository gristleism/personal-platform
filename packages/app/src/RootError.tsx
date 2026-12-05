import { useEffect } from "react";
import { View } from "react-native";
import { Body, Button, Stack as Column, ThemeProvider, useStyles, type UnitTheme } from "@platform/ui";
import { reportError } from "./errors";

/**
 * The screen of an app's root error boundary (expo-router's `ErrorBoundary` export in `src/app/_layout.tsx`):
 * anything nothing below caught lands here, is reported (`POST /v1/errors`, where "root"), and offers a retry.
 *
 * ```tsx
 * export function ErrorBoundary(props: ErrorBoundaryProps) {
 *   return <RootErrorBoundary {...props} message="Something went wrong." />;
 * }
 * ```
 */
export type RootErrorProps = {
  error: Error;
  retry: () => Promise<void> | void;
  /** Default "Something went wrong." */
  message?: string;
};

const makeStyles = (u: UnitTheme) => ({
  screen: { flex: 1, justifyContent: "center" as const, padding: u.gutter, backgroundColor: u.bg },
});

/** The error screen alone (inside the app's ThemeProvider). */
export function RootErrorScreen({ error, retry, message = "Something went wrong." }: RootErrorProps) {
  const s = useStyles(makeStyles);
  useEffect(() => reportError(error, "root"), [error]);
  return (
    <View testID="root-error" style={s.screen}>
      <Column gap="lg">
        <Body>{message}</Body>
        <Button variant="outline" label="Try again" testID="root-error-retry" onPress={() => void retry()} />
      </Column>
    </View>
  );
}

/** The screen in its own ThemeProvider: the root layout's provider is gone when this renders. */
export function RootErrorBoundary(props: RootErrorProps) {
  return (
    <ThemeProvider>
      <RootErrorScreen {...props} />
    </ThemeProvider>
  );
}
