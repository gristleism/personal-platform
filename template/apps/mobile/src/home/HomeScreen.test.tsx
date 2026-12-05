import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { ThemeProvider } from "@platform/ui/theme";
import { createApiClient } from "../api/client";
import { APP_NAME } from "../appInfo";
import { HomeScreen } from "./HomeScreen";

const mockSignOut = jest.fn(async () => undefined);
jest.mock("@platform/app/auth", () => ({ ...jest.requireActual("@platform/app/auth"), signOut: () => mockSignOut() }));

async function renderHome(client: ReturnType<typeof createApiClient>) {
  await render(
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
      <ThemeProvider scheme="light">
        <HomeScreen client={client} />
      </ThemeProvider>
    </SafeAreaProvider>,
  );
  await act(async () => undefined);
}

test("fixture mode: the app's name, the fixture note, no sign out", async () => {
  await renderHome(createApiClient({ useFixtures: true }));
  expect(screen.getAllByText(APP_NAME).length).toBeGreaterThan(0);
  expect(screen.getByTestId("home-status").props.children).toMatch(/Fixture mode/);
  await fireEvent.press(screen.getByTestId("tab-settings"));
  expect(screen.getByTestId("home-theme-dark")).toBeTruthy();
  expect(screen.queryByTestId("home-sign-out")).toBeNull();
});

test("the example form: an empty name is refused, a name is saved with a toast", async () => {
  await renderHome(createApiClient({ useFixtures: true }));
  await fireEvent.press(screen.getByTestId("home-save"));
  expect(screen.getByTestId("field-name-error").props.children).toBe("Write a name");
  await fireEvent.changeText(screen.getByTestId("field-name"), "Ada");
  await fireEvent.press(screen.getByTestId("home-save"));
  await act(async () => undefined);
  expect(screen.getByTestId("toast")).toBeTruthy();
  expect(screen.getByText("Saved Ada")).toBeTruthy();
  expect(screen.getByTestId("field-name").props.value).toBe("");
});

test("signed in: shows the token kind from GET /v1/me and signs out", async () => {
  const fetchImpl = jest.fn(async () => ({ ok: true, status: 200, json: async () => ({ kind: "device", tokenId: "t1", environment: "staging" }) }));
  const client = createApiClient({ baseUrl: "https://api.test", useFixtures: false, getToken: async () => "x_dev_1", fetchImpl: fetchImpl as unknown as typeof fetch });
  await renderHome(client);
  expect(fetchImpl).toHaveBeenCalledWith("https://api.test/v1/me", expect.objectContaining({ method: "GET" }));
  expect(screen.getByTestId("home-status").props.children).toBe("Signed in with a device token (staging).");
  await fireEvent.press(screen.getByTestId("tab-settings"));
  await fireEvent.press(screen.getByTestId("home-sign-out"));
  expect(mockSignOut).toHaveBeenCalledTimes(1);
});

test("an unreachable server says so", async () => {
  const client = createApiClient({ baseUrl: "https://api.test", useFixtures: false, getToken: async () => null, fetchImpl: (async () => { throw new TypeError("offline"); }) as unknown as typeof fetch });
  await renderHome(client);
  expect(screen.getByTestId("home-status").props.children).toBe("Could not reach the server.");
});
