# Deployment and operations

The deployment runner selects a Terraform root using `cloud: "combo"`, `"aws"` or `"azure"`. The [current design](../architecture.md) explains the architecture; provider guides cover [combo](combo.md), [AWS](aws.md) and [Azure](azure.md). Check [validation status](../validation.md) before treating any target as production-ready.

## Prerequisites

| Requirement                                                                     | Applies to                                                                        |
| ------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| Node.js 22+, npm, Terraform >=1.11 and <2                                       | All targets; CI pins Terraform 1.17.2                                             |
| AWS SDK credentials, typically an SSO/profile session                           | `aws` and `combo`                                                                 |
| PowerShell 7, Azure CLI >=2.80, Azure/Entra authentication                      | `azure` and `combo`                                                               |
| Resource creation, role assignment and provider-registration permissions        | Azure deployment identity                                                         |
| Entra app-management permissions; app-role assignment permission for federation | Azure/combo directory identity; subscription ownership alone is insufficient      |
| IAM and applicable service administration permissions                           | AWS deployment identity                                                           |
| Enabled model, eligible account, valid agreement and sufficient quota           | Each model provider; infrastructure provisioning does not grant model eligibility |

Use `TERRAFORM_BIN` if the intended Terraform executable is not on PATH. Credentials belong in the cloud credential chain, not JSON configuration, source files or frontend assets. For unattended deployments, use workload identity and an auditable deployment role.

## Configure and deploy

For a new installation only:

```powershell
npm ci
Copy-Item infra/environments/combo.dev.example.json deployment.json
# Alternatives: aws.dev.example.json or azure.dev.example.json
# Edit installation identity, account/subscription, tenant, regions and model.
az login --tenant YOUR-TENANT-ID
$env:AWS_PROFILE = 'YOUR-AWS-PROFILE'
aws sso login --profile $env:AWS_PROFILE
npm run check
npm run infra:plan -- --config deployment.json
npm run deploy -- --config deployment.json
```

Only authenticate to the clouds used by the selected target. Keep existing configuration and state when updating an installation. `deployment.json` is ignored by Git.

### Missing configuration on an existing combo installation

The tracked example is [infra/environments/combo.dev.example.json](../../infra/environments/combo.dev.example.json), relative to the repository root. `deployment.json` is a private local file and is intentionally absent from a fresh clone. Run deployment commands from the repository root, outside `blazor`.

If the installation already exists but its configuration or Terraform state is unavailable, recover public publishing metadata from Azure and publish code to the existing resources:

```powershell
az login --tenant YOUR-EXISTING-TENANT-ID
az account set --subscription YOUR-EXISTING-SUBSCRIPTION-ID
npm ci
npm run deploy:recover -- -ResourceGroup folio-dev-combo
# Test, build, verify packages, then publish the existing API and React site:
npm run deploy:recover -- -ResourceGroup folio-dev-combo -Publish
```

The command reads the selected subscription's resource group and live Function settings. It requires exactly one Static Web App and one combo Function, and writes only public deployment outputs and runtime config under `.local/recovered/<subscription>/<resource-group>/`. It does not require an operator AWS session, create infrastructure, change Function settings, reconstruct Terraform state or create `deployment.json`. The deployed Function retains its managed-identity AWS federation.

Restore the original `deployment.json`, backend configuration and Terraform state from their secure backup before planning or applying infrastructure updates. Copying the example into an empty state directory does not recover an existing installation. Keep the original budget start date, account/region identifiers and backend when restoring configuration.

| Command                                              | Behavior                                                                                                  |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `npm run check`                                      | Application tests, frontend build, mocked Terraform and package verification; no cloud deployment         |
| `npm run infra:init -- --config deployment.json`     | Initialize selected root/backend and validate it                                                          |
| `npm run infra:plan -- --config deployment.json`     | Live infrastructure plan; combo also checks service regions and validates resources when its group exists |
| `npm run deploy -- --config deployment.json`         | Tests/build, interactive Terraform apply, then publish code/assets                                        |
| `npm run deploy:publish -- --config deployment.json` | Build and retry publication against existing infrastructure; no apply                                     |
| `npm run infra:output -- --config deployment.json`   | Public endpoints and deployment identifiers from state                                                    |

Configuration selection order is explicit `--config`, then `DEPLOYMENT_CONFIG`, then `deployment.json`. The runner does not automatically approve applies. Model inference is not part of apply or publication. Both Azure targets use `infra/azure/publish.ps1`; Azure-only also provisions a Foundry agent version.

## Provider lock files

CI uses Linux (`linux_amd64`), and local Windows development uses `windows_amd64`. Infrastructure checks and deployments initialize Terraform with `-lockfile=readonly`, so the committed lock files must contain provider content hashes (`h1:`) for both platforms. ZIP hashes (`zh:`) alone cannot verify an unpacked provider during validation.

After changing provider versions or constraints, regenerate the source lock files from the repository root:

```powershell
foreach ($cloud in 'aws', 'azure', 'combo') {
  terraform "-chdir=infra/$cloud" providers lock -platform=linux_amd64 -platform=windows_amd64
  if ($LASTEXITCODE -ne 0) { throw "Provider locking failed for $cloud" }
}
```

Review and commit all three `infra/<cloud>/.terraform.lock.hcl` files, then run `npm run infra:check`. The deployment runner copies these locks into generated roots. If initialization succeeds but validation reports cached packages that do not match any lock-file checksum, check for missing platform content hashes and regenerate them with the command above. See HashiCorp's [provider locking documentation](https://developer.hashicorp.com/terraform/cli/commands/providers/lock).

## Configuration reference

| Key                                            | Purpose                                                                                                           |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `cloud`, `name`, `environment`                 | Target and stable installation identity; each combination has separate state                                      |
| `region`                                       | Hosting region; combo defaults to Azure `eastus2`                                                                 |
| `aws.account_id`                               | Expected 12-digit account; provider rejects other accounts                                                        |
| `aws.region`                                   | Combo Bedrock/STS source region; AWS-only uses top-level `region`                                                 |
| `aws.model_id`, `aws.extra_model_arns`         | Explicit model ID or full inference-profile ARN and its exact model resources; no wildcards                       |
| `aws.existing_oidc_provider_arn`               | Combo only: reuse a provider managed elsewhere; normally empty on a first installation                            |
| `aws.cognito_domain_prefix`                    | Optional AWS-only hosted-login domain prefix                                                                      |
| `azure.subscription_id`, `azure.tenant_id`     | Azure resource and directory targets                                                                              |
| `azure.static_web_region`                      | Combo static-app resource region; default `eastus2`                                                               |
| `azure.resource_group_region`                  | Combo only: preserve a retained group's metadata location during deliberate recovery; omit for a new installation |
| `azure.extra_origins`                          | Additional HTTPS origins for CORS and SPA callbacks; custom domain/DNS binding remains separate                   |
| `azure.budget_start_date`                      | First day of the initial deployment month; keep stable on updates                                                 |
| Azure Foundry model/region/SKU/capacity fields | Azure-only; ignored by combo                                                                                      |
| `budget.amount`, `budget.email`                | Optional monthly alerts; empty email disables them. Azure billing currency and AWS USD; alerts are not caps       |
| `backend`                                      | Local, S3 or AzureRM state backend; independent of hosting cloud                                                  |

For inference profiles, keep `aws.account_id` and the source region consistent with the profile ARN. Regional and exact region-agnostic foundation-model ARNs can both be valid. Use the provider's returned values rather than inventing destinations. The combo guide covers Claude Haiku 4.5 profile validation and account access.

## State and recovery

The runner creates:

```text
.local/terraform/<name>/<environment>/<cloud>/
  root/                   # generated Terraform copy and backend metadata
  artifacts/              # deployable code and public runtime config
  terraform.tfstate       # default local state
  target.json             # account, tenant, region and backend guard
  outputs.json            # public deployment outputs
```

Edit source under `infra/<cloud>`; generated roots are overwritten. Never commit `.local`, state, plans, tokens or private document exports. Treat state and backups as sensitive. Back up local state securely, and never run concurrent operations against the same target.

The guard rejects account, tenant, hosting region or backend changes; combo also guards the AWS account and source region. A new environment creates a separate installation, not a migration. Do not delete state or the guard to bypass an error.

| Situation                                        | Recovery                                                                                                           |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| Apply partially failed                           | Retain state, fix the cause and review a fresh plan; do not start another empty state over live resources          |
| Infrastructure exists but publishing failed      | Retry `deploy:publish` with the same configuration                                                                 |
| Resource exists outside this state               | Confirm exclusive ownership, then import/adopt it deliberately; do not destroy records to resolve bookkeeping      |
| Region/account/backend must change               | Back up state/configuration; review resource replacements and identity/data migration before changing the guard    |
| Empty deployment intentionally destroyed         | Confirm no managed resources remain, then update the guarded target deliberately and rebuild with protected source |
| Provider returns stale/missing child information | Reconcile cloud existence with state before modifying either; retain backups and review the resulting plan         |

## Remote state

Use encrypted, access-controlled remote state with locking for team or production work. Provision the backend separately and choose a unique key per installation. Configure it before the first apply when possible.

Example top-level `backend` object:

```json
{
  "type": "s3",
  "config": {
    "bucket": "YOUR-EXISTING-STATE-BUCKET",
    "key": "folio/prod/combo/terraform.tfstate",
    "region": "eu-west-2",
    "encrypt": true,
    "use_lockfile": true
  }
}
```

An AzureRM backend instead uses `resource_group_name`, `storage_account_name`, `container_name`, `key` and `use_azuread_auth: true`. Authenticate through the backend's credential chain; do not put access keys in configuration.

For an existing backend migration, back up state, configure the generated root's backend, run `terraform init -migrate-state` there, verify state/resource ownership, then align configuration and target metadata. Do not use ordinary deployment commands as an implicit migration tool.

## Verify and operate

Set the top-level `privacy_url` to the HTTPS address of your published operator notice. This is optional for local and private testing. Include it when releasing a public deployment. Review the [identity onboarding guide](onboarding.md), [data protection guide](../privacy/README.md) and [observability runbook](../operations/observability.md) for launch verification. For Azure-backed targets, verify that the deployment identity can manage the Log Analytics workspace and Function diagnostic settings, and that the subscription permits `Microsoft.OperationalInsights` and `Microsoft.Insights` resources.

Open `web_url` from the outputs. Public health checks establish only frontend/configuration delivery and anonymous API rejection. Before using real documents, verify signed-in CRUD, export, sign-out, session expiry, two-user isolation and a consented fictional AI request. Record model access, latency and quota separately from infrastructure health.

For Bedrock targets, verify model activation, profile permissions and actual inference through the runtime identity. See the [combo guide](combo.md#bedrock-model-access) and [validation status](../validation.md).

## Teardown

Export application data and preserve a protected state/configuration backup. Review the exact cloud resources and any shared identity/provider dependencies. Azure storage/browser registration and AWS DynamoDB/Cognito have Terraform destruction guards; Azure storage also has a lock and AWS data/identity resources have service protections.

Remove protections only for an explicitly authorized teardown. Use a reviewed saved destroy plan, keep state until completion, and restore protected source before any rebuild. Inspect cloud resources and a final plan afterwards. Deleting a resource group does not remove its global Entra apps or AWS federation resources. Retained resources and backup copies may still incur charges.
