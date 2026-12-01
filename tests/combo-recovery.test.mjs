import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFile, rm } from "node:fs/promises";
import { randomUUID } from "node:crypto";

const available = !spawnSync("pwsh", ["-NoProfile", "-Command", "exit 0"])
  .error;

test(
  "combo recovery exports only public metadata and rejects ambiguous or mismatched resources",
  { skip: !available },
  async (t) => {
    const group = `folio-recovery-${randomUUID()}`;
    const account = "00000000-0000-4000-8000-000000000001";
    const directory = `.local/recovered/${account}/${group}`;
    t.after(() => rm(directory, { recursive: true, force: true }));
    const run = (mode) =>
      spawnSync(
        "pwsh",
        [
          "-NoProfile",
          "-Command",
          `
    function global:az {
      $global:LASTEXITCODE = 0
      if ($args[0] -eq 'account') {
        return '{"id":"${account}","tenantId":"tenant"}'
      }
      if ($args[0] -eq 'functionapp') {
        $tenant = if ('${mode}' -eq 'tenant') { 'other' } else { 'tenant' }
        return (@(
          @{name='ENTRA_TENANT_ID';value=$tenant},
          @{name='ENTRA_CLIENT_ID';value='client'},
          @{name='AWS_ROLE_ARN';value='role'},
          @{name='BEDROCK_MODEL_ID';value='model'},
          @{name='AWS_TOKEN_SCOPE';value='api://federation/.default'},
          @{name='PRIVATE_SECRET';value='must-never-be-exported'}
        ) | ConvertTo-Json)
      }
      if ($args[1] -eq 'list') {
        $resources = @(
          @{id='web';name='web';type='Microsoft.Web/staticSites'},
          @{id='api';name='api';type='Microsoft.Web/sites';kind='functionapp,linux'}
        )
        if ('${mode}' -eq 'ambiguous') { $resources += $resources[0] }
        return ($resources | ConvertTo-Json)
      }
      return '{"properties":{"defaultHostname":"app.example.com"}}'
    }
    & ./infra/combo/recover.ps1 -ResourceGroup '${group}'
  `,
        ],
        { encoding: "utf8" },
      );
    const recovered = run("valid");
    assert.equal(recovered.status, 0, recovered.stderr);
    const contents = await readFile(`${directory}/outputs.json`, "utf8");
    const outputs = JSON.parse(contents);
    assert.equal(outputs.cloud, "combo");
    assert.equal(outputs.runtime_config.clientId, "client");
    assert.equal(outputs.release.subscription_id, account);
    assert.equal(outputs.federation_audience, "api://federation");
    assert.doesNotMatch(contents, /PRIVATE_SECRET|must-never-be-exported/);
    for (const mode of ["tenant", "ambiguous"]) {
      const rejected = run(mode);
      assert.notEqual(rejected.status, 0);
      assert.equal(
        await readFile(`${directory}/outputs.json`, "utf8"),
        contents,
      );
    }
  },
);
