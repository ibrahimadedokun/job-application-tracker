import { defineConfig } from "@playwright/test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
export default defineConfig({
  testDir: ".",
  timeout: 60000,
  expect: { timeout: 15000 },
  workers: 1,
  use: {
    baseURL: "http://127.0.0.1:5080",
    headless: true,
    launchOptions: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
      ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH }
      : {},
    screenshot: "only-on-failure",
  },
  webServer: {
    command: "node scripts/dev.mjs",
    cwd: root,
    url: "http://127.0.0.1:5080",
    timeout: 180000,
    reuseExistingServer: false,
    env: {
      DEMO_AI: "true",
      TABLE_NAME: "",
      DATA_DIR: fileURLToPath(
        new URL(`../../.local/e2e-${Date.now()}/`, import.meta.url),
      ),
    },
  },
});
