import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const folder = fileURLToPath(new URL("./", import.meta.url));
const terraform = process.env.TERRAFORM_BIN || "terraform";
async function run(command, args, cwd = folder) {
  await new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      stdio: "inherit",
      windowsHide: true,
    });
    child.on("error", reject);
    child.on("exit", (code) =>
      code === 0
        ? resolve()
        : reject(new Error(`${command} failed (${code}).`)),
    );
  });
}
await run(terraform, ["fmt", "-check", "-recursive"]);
await run(terraform, [
  "init",
  "-backend=false",
  "-input=false",
  "-lockfile=readonly",
]);
await run(terraform, ["validate"]);
await run(terraform, ["test", "-no-color"]);
await run("pwsh", [
  "-NoProfile",
  "-Command",
  "$ErrorActionPreference='Stop'; Get-ChildItem -LiteralPath . -Filter '*.ps1' | ForEach-Object { $parseErrors=$null; [System.Management.Automation.Language.Parser]::ParseFile($_.FullName,[ref]$null,[ref]$parseErrors) | Out-Null; if ($parseErrors) { throw ($parseErrors | Out-String) } }; Write-Output 'PowerShell syntax checks passed.'",
]);
await run(process.execPath, [
  "--test",
  "tests/package.test.mjs",
  "../../../tests/foundry.test.mjs",
  "../azure/tests/package.test.mjs",
  "../azure/api/tests/runtime.test.mjs",
]);
await run("pwsh", ["-NoProfile", "-File", "tests/publisher.test.ps1"]);
console.log(
  "Blazor Foundry infrastructure checks passed without deploying cloud resources.",
);
