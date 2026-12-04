import { existsSync } from "node:fs";
import { defineConfig, devices } from "@playwright/test";

// Not 4173/4174 (Better Everyday's e2e ports), so both can run on one machine.
const PORT = Number(process.env.E2E_PORT ?? 4273);

// Use a preinstalled chromium when there is one (CI runs `playwright install chromium` instead).
const candidate = process.env.PW_CHROMIUM_PATH ?? "/opt/pw-browsers/chromium";
const executablePath = existsSync(candidate) ? candidate : undefined;

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  reporter: [["list"]],
  use: {
    trace: "off",
    ...devices["iPhone 15"],
    // The iPhone profile defaults to webkit; force chromium.
    defaultBrowserType: "chromium",
    baseURL: `http://localhost:${PORT}`,
    launchOptions: { executablePath, args: ["--no-sandbox"] },
  },
  projects: [{ name: "mobile-chromium" }],
  // Fixture build: bundled data, no API, always signed in (?signin=1 shows the sign-in screen).
  webServer: {
    command: `${process.env.SKIP_BUILD ? "" : "pnpm export:web && "}pnpm exec serve dist -l ${PORT} -s`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: !process.env.CI,
    timeout: 240_000,
    env: { EXPO_PUBLIC_USE_FIXTURES: "1", npm_config_manage_package_manager_versions: "false" },
  },
});
