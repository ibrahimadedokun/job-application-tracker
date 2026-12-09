import base from "./playwright.config.js";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
export default {
  ...base,
  testDir: ".",
  webServer: [
    {
      command: "node scripts/api.mjs",
      cwd: root,
      url: "http://127.0.0.1:3002/config.json",
      timeout: 30000,
      env: {
        DEMO_AI: "true",
        TABLE_NAME: "",
        DATA_DIR: fileURLToPath(
          new URL(`../../.local/release-e2e-${Date.now()}/`, import.meta.url),
        ),
      },
    },
    {
      command:
        "node ../../scripts/dotnet.mjs Folio.Host.dll --urls http://127.0.0.1:5080",
      cwd: fileURLToPath(new URL("../../.local/publish/", import.meta.url)),
      url: "http://127.0.0.1:5080",
      timeout: 60000,
      env: { ASPNETCORE_ENVIRONMENT: "Development" },
    },
  ],
};
