import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { preparePackage, blazorRoot } from "../azure/package.mjs";

export const artifacts = resolve(blazorRoot, ".local/azure-foundry");
export async function packageFoundry(deployment, options = {}) {
  if (deployment.cloud !== "blazor-azure-foundry")
    throw new Error(
      "Expected the independent Blazor Foundry deployment outputs.",
    );
  await preparePackage(deployment, { ...options, output: artifacts });
}
if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const flag = process.argv.indexOf("--outputs");
  if (flag < 0 || !process.argv[flag + 1])
    throw new Error("Pass --outputs PATH [--skip-build].");
  await packageFoundry(
    JSON.parse(await readFile(resolve(process.argv[flag + 1]), "utf8")),
    {
      skipBuild: process.argv.includes("--skip-build"),
    },
  );
}
