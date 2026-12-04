import "../platform";
import { useEffect } from "react";
import { View } from "react-native";
import { Stack, type ErrorBoundaryProps } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { installGlobalErrorHandlers, reportError } from "@platform/app/errors";
import { Body, Button, Stack as Column } from "@platform/app/primitives";
import { ThemeProvider, useStyles, useTheme, type UnitTheme } from "@platform/app/theme";

// Uncaught errors and unhandled rejections anywhere in the app are reported (js_error, POST /v1/errors).
installGlobalErrorHandlers();

function Themed() {
  const theme = useTheme();
  return (
    <>
      <StatusBar style={theme.scheme === "dark" ? "light" : "dark"} />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: theme.palette.ground } }} />
    </>
  );
}

export default function RootLayout() {
  return (
    <ThemeProvider>
      <Themed />
    </ThemeProvider>
  );
}

const makeErrorStyles = (u: UnitTheme) => ({
  screen: { flex: 1, justifyContent: "center" as const, padding: u.gutter, backgroundColor: u.bg },
});

function RootError({ error, retry }: ErrorBoundaryProps) {
  const s = useStyles(makeErrorStyles);
  useEffect(() => reportError(error, "root"), [error]);
  return (
    <View testID="root-error" style={s.screen}>
      <Column gap="lg">
        <Body>Something went wrong.</Body>
        <Button variant="outline" label="Try again" testID="root-error-retry" onPress={() => void retry()} />
      </Column>
    </View>
  );
}

/** Root error boundary (expo-router): anything not caught below lands here, reported, with a retry. */
export function ErrorBoundary(props: ErrorBoundaryProps) {
  return (
    <ThemeProvider>
      <RootError {...props} />
    </ThemeProvider>
  );
}
