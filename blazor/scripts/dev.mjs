import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { existsSync } from "node:fs";
import { dotnet } from "./dotnet.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
if (!existsSync(path.join(root, "../node_modules/zod/package.json")))
  throw new Error(
    "Install the shared backend dependencies first: run npm ci in the repository root.",
  );
const children = new Set();
function launch(command, args, extraEnv = {}) {
  const child = spawn(command, args, {
    cwd: root,
    stdio: "inherit",
    windowsHide: true,
    env: { ...process.env, ...extraEnv },
  });
  children.add(child);
  child.on("error", (error) => {
    console.error(error.message);
    stop(1);
  });
  child.on("exit", () => children.delete(child));
  return child;
}
let stopping = false;
async function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  await Promise.all(
    [...children].map((child) => {
      if (!child.pid) return;
      if (process.platform !== "win32") {
        child.kill();
        return;
      }
      return new Promise((resolve) => {
        const cleanup = spawn(
          "taskkill.exe",
          ["/PID", String(child.pid), "/T", "/F"],
          { windowsHide: true, stdio: "ignore" },
        );
        cleanup.on("exit", resolve);
        cleanup.on("error", resolve);
      });
    }),
  );
  process.exit(code);
}
const build = launch(process.execPath, [
  "node_modules/vite/bin/vite.js",
  "build",
]);
build.on("exit", (code) => {
  if (stopping) return;
  if (code) return stop(code);
  const apiPort = process.env.BLAZOR_API_PORT || "3002";
  const api = launch(process.execPath, ["scripts/api.mjs"], {
    DATA_DIR: process.env.DATA_DIR || path.join(root, ".local/data"),
  });
  const host = launch(
    dotnet,
    [
      "run",
      "--project",
      "Host/Folio.Host.csproj",
      "--no-launch-profile",
      "--urls",
      process.env.BLAZOR_URL || "http://127.0.0.1:5080",
    ],
    {
      ASPNETCORE_ENVIRONMENT: "Development",
      DevelopmentApi: `http://127.0.0.1:${apiPort}`,
    },
  );
  api.on("exit", (status) => stop(status || 0));
  host.on("exit", (status) => stop(status || 0));
});
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => stop());
