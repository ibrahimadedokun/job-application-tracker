import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  runtimeConfiguration,
  preparePackage,
  hostingConfiguration,
} from "../../azure/package.mjs";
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

test("Foundry publishes only the configured External ID origin and public app fields", () => {
  const externalIdentity = {
    authority:
      "https://folio-customers.ciamlogin.com/33333333-3333-4333-8333-333333333333/v2.0",
    clientId: "44444444-4444-4444-8444-444444444444",
    scope:
      "openid profile email api://44444444-4444-4444-8444-444444444444/access_as_user",
  };
  const configure = (external) =>
    runtimeConfiguration({
      ...deployment,
      runtime_config: {
        ...deployment.runtime_config,
        externalIdentity: external,
      },
    });
  const config = configure({ ...externalIdentity, unknownField: true });
  assert.deepEqual(config.externalIdentity, externalIdentity);
  const policy =
    hostingConfiguration(config).globalHeaders["Content-Security-Policy"];
  assert.match(
    policy,
    /connect-src [^;]+ https:\/\/folio-customers\.ciamlogin\.com https:\/\/33333333-3333-4333-8333-333333333333\.ciamlogin\.com;/,
  );
  assert.throws(() =>
    configure({
      ...externalIdentity,
      authority: externalIdentity.authority.replace(
        "ciamlogin.com",
        "example.com",
      ),
    }),
  );
  assert.throws(() =>
    configure({
      ...externalIdentity,
      authority: externalIdentity.authority.replace(
        "33333333-3333-4333-8333-333333333333",
        "22222222-2222-4222-8222-222222222222",
      ),
    }),
  );
});
