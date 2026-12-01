import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

export const dotnet =
  process.env.DOTNET_EXE ||
  (process.platform === "win32"
    ? path.join(
        process.env.ProgramW6432 || "C:/Program Files",
        "dotnet/dotnet.exe",
      )
    : "dotnet");
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const child = spawn(dotnet, process.argv.slice(2), {
    stdio: "inherit",
    windowsHide: true,
  });
  child.on("error", (error) => {
    console.error(
      `Install the .NET 10 SDK or set DOTNET_EXE: ${error.message}`,
    );
    process.exitCode = 1;
  });
  child.on("exit", (code) => {
    process.exitCode = code ?? 1;
  });
}
