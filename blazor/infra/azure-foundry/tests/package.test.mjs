import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runtimeConfiguration, preparePackage } from "../../azure/package.mjs";
import { packageFoundry } from "../package.mjs";

const deployment = {
  cloud: "blazor-azure-foundry",
  runtime_config: {
    local: false,
    provider: "azure",
    aiProvider: "foundry",
    apiUrl: "https://foundry-fixture.azurewebsites.net",
    authority:
      "https://login.microsoftonline.com/22222222-2222-4222-8222-222222222222/v2.0",
    clientId: "11111111-1111-4111-8111-111111111111",
    scope:
      "openid profile email api://11111111-1111-4111-8111-111111111111/access_as_user",
  },
};

test("Foundry packaging keeps provider and installation identity consistent", async () => {
  assert.equal(runtimeConfiguration(deployment).aiProvider, "foundry");
  assert.throws(() =>
    runtimeConfiguration({ ...deployment, cloud: "blazor-azure-bedrock" }),
  );
  await assert.rejects(packageFoundry({ ...deployment, cloud: "combo" }));
  await assert.rejects(
    preparePackage(deployment, { output: "C:/", skipBuild: true }),
  );
});

test("Foundry deployment has no AWS providers or runtime dependencies", async () => {
  const read = async (file) => readFile(new URL(file, import.meta.url), "utf8");
  const versions = await read("../versions.tf");
  const main = await read("../main.tf");
  assert.ok(!versions.includes("hashicorp/aws"));
  assert.ok(!main.includes("AWS_") && !main.includes("BEDROCK_"));
  const manifest = JSON.parse(await read("../api/package.json"));
  assert.ok(manifest.dependencies["@azure/ai-projects"]);
  const lock = JSON.parse(await read("../api/package-lock.json"));
  assert.ok(
    !Object.keys(lock.packages).some((name) => name.includes("@aws-sdk/")),
  );
});
