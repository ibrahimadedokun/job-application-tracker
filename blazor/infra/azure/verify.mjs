import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  artifacts,
  hostingConfiguration,
  runtimeConfiguration,
} from "./package.mjs";

export async function verifyPackage(folder = artifacts) {
  const json = async (name) =>
    JSON.parse(await readFile(resolve(folder, name), "utf8"));
  const config = await json("web/config.json");
  runtimeConfiguration({
    cloud:
      config.aiProvider === "foundry"
        ? "blazor-azure-foundry"
        : "blazor-azure-bedrock",
    runtime_config: config,
  });
  assert.deepEqual(
    await json("web/staticwebapp.config.json"),
    hostingConfiguration(config),
  );
  const html = await readFile(resolve(folder, "web/index.html"), "utf8");
  assert.ok(html.includes("_framework/blazor.webassembly.js"));
  assert.ok(!html.includes("fingerprint") && !html.includes("localhost"));
  await readFile(resolve(folder, "web/_framework/blazor.webassembly.js"));
  await readFile(resolve(folder, "web/interop/bridge.js"));
  assert.ok(
    (await readdir(resolve(folder, "web/_framework"))).some((name) =>
      name.endsWith(".wasm"),
    ),
  );
  const manifest = await json("api/package.json");
  assert.equal(manifest.name, `folio-blazor-azure-${config.aiProvider}-api`);
  assert.equal(manifest.main, "index.mjs");
  if (config.aiProvider === "foundry") {
    assert.ok(manifest.dependencies["@azure/ai-projects"]);
    assert.ok(
      !Object.keys(manifest.dependencies).some((name) =>
        name.startsWith("@aws-sdk/"),
      ),
    );
  } else {
    assert.ok(manifest.dependencies["@aws-sdk/client-bedrock-runtime"]);
    assert.equal(manifest.dependencies["@azure/ai-projects"], undefined);
  }
  for (const [name, dependency] of Object.entries(
    (await json("api/package-lock.json")).packages,
  ))
    assert.ok(
      !name.startsWith("..") &&
        !dependency.link &&
        !dependency.resolved?.startsWith("file:"),
      "Deployment dependencies must not link to another checkout.",
    );
  async function inspect(directory) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      if (entry.name === "node_modules") continue;
      const file = resolve(directory, entry.name);
      if (entry.isDirectory()) await inspect(file);
      else if (entry.name.endsWith(".mjs")) {
        const source = await readFile(file, "utf8");
        assert.ok(
          !source.includes("infra/combo") &&
            !source.includes("infra/azure") &&
            !source.includes("agent_reference"),
        );
        for (const match of source.matchAll(/from\s+["'](\.[^"']+)["']/g)) {
          const imported = resolve(dirname(file), match[1]);
          assert.ok(
            imported.startsWith(resolve(folder, "api") + "/") ||
              imported.startsWith(resolve(folder, "api") + "\\"),
            "API source must be self-contained.",
          );
          await readFile(imported);
        }
      }
    }
  }
  await inspect(resolve(folder, "api"));
  const { createApi } = await import(
    pathToFileURL(resolve(folder, "api/shared/application.mjs")).href
  );
  const request = createApi({
    store: {
      get: async () => ({ displayName: "Packaging fixture", headline: "" }),
    },
  });
  assert.deepEqual(
    await request({ method: "GET", path: "/api/profile", user: "fixture" }),
    {
      status: 200,
      body: { displayName: "Packaging fixture", headline: "" },
    },
  );
  await readFile(
    resolve(folder, "api/node_modules/@azure/functions/package.json"),
  );
  console.log(
    `Blazor Azure package verified: WASM, CSP, Entra, ${config.aiProvider} and independent API dependencies.`,
  );
}
if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  await verifyPackage();
