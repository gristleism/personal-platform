import "../platform";
import { Stack, type ErrorBoundaryProps } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { installGlobalErrorHandlers } from "@platform/app/errors";
import { RootErrorBoundary } from "@platform/app/RootError";
import { ThemeProvider, useTheme } from "@platform/ui/theme";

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

/** Root error boundary (expo-router): anything not caught below lands here, reported, with a retry. */
export function ErrorBoundary(props: ErrorBoundaryProps) {
  return <RootErrorBoundary {...props} />;
}
