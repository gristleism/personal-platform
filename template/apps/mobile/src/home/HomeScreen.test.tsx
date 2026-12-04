import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { ThemeProvider } from "@platform/app/theme";
import { createApiClient } from "../api/client";
import { APP_NAME } from "../appInfo";
import { HomeScreen } from "./HomeScreen";

const mockSignOut = jest.fn(async () => undefined);
jest.mock("@platform/app/auth", () => ({ ...jest.requireActual("@platform/app/auth"), signOut: () => mockSignOut() }));

async function renderHome(client: ReturnType<typeof createApiClient>) {
  await render(
    <ThemeProvider scheme="light">
      <HomeScreen client={client} />
    </ThemeProvider>,
  );
  await act(async () => undefined);
}

test("fixture mode: the app's name, the fixture note, no sign out", async () => {
  await renderHome(createApiClient({ useFixtures: true }));
  expect(screen.getByText(APP_NAME)).toBeTruthy();
  expect(screen.getByTestId("home-status").props.children).toMatch(/Fixture mode/);
  expect(screen.queryByTestId("home-sign-out")).toBeNull();
});

test("signed in: shows the token kind from GET /v1/me and signs out", async () => {
  const fetchImpl = jest.fn(async () => ({ ok: true, status: 200, json: async () => ({ kind: "device", tokenId: "t1", environment: "staging" }) }));
  const client = createApiClient({ baseUrl: "https://api.test", useFixtures: false, getToken: async () => "x_dev_1", fetchImpl: fetchImpl as unknown as typeof fetch });
  await renderHome(client);
  expect(fetchImpl).toHaveBeenCalledWith("https://api.test/v1/me", expect.objectContaining({ method: "GET" }));
  expect(screen.getByTestId("home-status").props.children).toBe("Signed in with a device token (staging).");
  await fireEvent.press(screen.getByTestId("home-sign-out"));
  expect(mockSignOut).toHaveBeenCalledTimes(1);
});

test("an unreachable server says so", async () => {
  const client = createApiClient({ baseUrl: "https://api.test", useFixtures: false, getToken: async () => null, fetchImpl: (async () => { throw new TypeError("offline"); }) as unknown as typeof fetch });
  await renderHome(client);
  expect(screen.getByTestId("home-status").props.children).toBe("Could not reach the server.");
});
