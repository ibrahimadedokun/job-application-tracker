import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { basename, dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  hostingConfiguration,
  runtimeConfiguration,
  sharedApiSources,
} from "../package.mjs";

const folder = fileURLToPath(new URL("../", import.meta.url));
const config = {
  local: false,
  provider: "azure",
  aiProvider: "bedrock",
  apiUrl: "https://blazor-test.azurewebsites.net",
  authority:
    "https://login.microsoftonline.com/22222222-2222-4222-8222-222222222222/v2.0",
  clientId: "11111111-1111-4111-8111-111111111111",
  scope:
    "openid profile email api://11111111-1111-4111-8111-111111111111/access_as_user",
};
test("static hosting supports WASM and protects configuration and missing assets", () => {
  const hosting = hostingConfiguration(config);
  assert.equal(hosting.mimeTypes[".wasm"], "application/wasm");
  assert.ok(
    hosting.globalHeaders["Content-Security-Policy"].includes(
      "'wasm-unsafe-eval'",
    ),
  );
  assert.ok(
    !hosting.globalHeaders["Content-Security-Policy"].includes(
      "'unsafe-inline'",
    ),
  );
  assert.ok(hosting.navigationFallback.exclude.includes("/_framework/*"));
  assert.ok(hosting.navigationFallback.exclude.includes("/interop/*"));
  assert.equal(
    hosting.routes.find((route) => route.route === "/config.json").headers[
      "Cache-Control"
    ],
    "no-store",
  );
});
test("packaging rejects other installations, demo configuration and unsafe API URLs", () => {
  const deployment = { cloud: "blazor-azure-bedrock", runtime_config: config };
  const parsed = runtimeConfiguration({
    ...deployment,
    runtime_config: { ...config, clientSecret: "must-not-be-copied" },
  });
  assert.equal(parsed.clientSecret, undefined);
  assert.equal(parsed.demo, false);
  assert.throws(() => runtimeConfiguration({ ...deployment, cloud: "combo" }));
  assert.throws(() =>
    runtimeConfiguration({
      ...deployment,
      runtime_config: { ...config, local: true },
    }),
  );
  for (const apiUrl of [
    "http://localhost:3002",
    "https://evil.example/path",
    "https://x.azurewebsites.net/with-path",
    "javascript:alert(1)",
  ])
    assert.throws(() => hostingConfiguration({ ...config, apiUrl }));
});
test("deployment source has no modules or imports outside blazor", async () => {
  async function inspect(directory) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      if (["node_modules", ".terraform", "tests"].includes(entry.name))
        continue;
      const file = resolve(directory, entry.name);
      if (entry.isDirectory()) await inspect(file);
      else if (/\.(tf|mjs|ps1)$/.test(entry.name)) {
        const source = await readFile(file, "utf8");
        assert.ok(
          !/source\s*=\s*"\.\.\//.test(source),
          "Do not consume another stack as a Terraform module.",
        );
        assert.ok(
          !source.includes("terraform_remote_state"),
          "Do not read another installation's state.",
        );
        for (const match of source.matchAll(/from\s+["'](\.[^"']+)["']/g)) {
          const imported = resolve(dirname(file), match[1]);
          assert.ok(
            !relative(resolve(folder, "../.."), imported).startsWith(".."),
            `External import: ${imported}`,
          );
          const staged = dirname(imported) === resolve(folder, "api/shared");
          const sourceFile = staged
            ? sharedApiSources.get(basename(imported))
            : imported;
          assert.ok(sourceFile, `Missing package source for ${imported}`);
          await readFile(sourceFile);
        }
      }
    }
  }
  await inspect(folder);
  const main = await readFile(resolve(folder, "main.tf"), "utf8");
  assert.ok(main.includes("${var.name}-${var.environment}-blazor"));
  assert.ok(!main.includes("CognitiveServices"));
});
