# Independent Blazor deployment: Azure + AWS Bedrock

This Terraform root deploys a **new Blazor installation**. Azure hosts the static Blazor WebAssembly client, authenticated Node.js API and private records. AWS Bedrock generates CVs and cover letters using temporary credentials obtained through Entra managed-identity federation.

Everything needed to build the cloud packages is inside `blazor`. This target does not reference another Terraform module or state, call another deployment's scripts, deploy React, or provision Foundry. Its API source, application validation, Bedrock adapter and npm lock are versioned separately in `api/`.

**No cloud resources were provisioned when this implementation was created.** Local mock and package checks are available below; they do not prove subscription eligibility, directory permissions, model activation or successful live federation.

## Resources and isolation

| Component            | Configuration                                                                                                                |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Azure resource group | Dedicated `${name}-${environment}-blazor` group                                                                              |
| Frontend             | Free Static Web App; standalone .NET 10 WebAssembly client                                                                   |
| API                  | Node.js 22 Flex Consumption Function, 512 MB, no always-ready instances                                                      |
| Records and code     | New private Standard LRS account, separate `applications` and `function-packages` containers                                 |
| Identity             | New managed identity, storage RBAC, browser Entra registration and dedicated federation registration                         |
| AWS                  | Dedicated role restricted to the exact issuer, audience and managed-identity subject; invocation on selected model resources |
| Data protection      | Seven-day blob/container soft deletion, storage deletion lock, Terraform destruction guards                                  |
| Optional alerts      | Azure group budget and AWS account budget, disabled until an email is supplied                                               |

The ASP.NET Core Host is not deployed; the static client calls the Function API. No static AWS access keys or storage keys are configured. Browser users receive Entra API tokens, not AWS credentials. Documents travel from Azure to the configured Bedrock region/profile destinations.

Names and storage hashes use a Blazor-specific namespace. State defaults to this directory's `terraform.tfstate`. Keep installation names, accounts and state stable after applying. Do not point this root at another stack's state or import its Azure resources. No existing application data is migrated.

## Prerequisites and configuration

Install .NET **10 SDK**, Node.js **22+**, npm, Terraform **>=1.11 and <2**, PowerShell **7**, Azure CLI **>=2.80**, and AWS CLI **v2**. Deployment requires Azure resource/RBAC/provider-registration rights, Entra application and app-role-assignment rights, and AWS IAM/OIDC management rights. Subscription Owner alone does not grant Entra directory rights. Budget management permissions are needed if enabling alerts.

From `blazor`:

```powershell
npm ci
Push-Location infra/azure/api
npm ci
Pop-Location
npm run azure:check
Copy-Item infra/azure/terraform.tfvars.example infra/azure/terraform.tfvars
```

Edit `terraform.tfvars` with your actual subscription, tenant, AWS account, regions and model/profile resources. The supplied identifiers are fictional examples. `region` selects Functions/storage; `static_web_region` is independent. The example uses Azure `eastus2` and Bedrock `eu-west-2`. Check current [Flex Consumption availability](https://learn.microsoft.com/azure/azure-functions/flex-consumption-how-to), subscription eligibility and regional quota before deployment.

Leave `budget_email` empty to disable both budgets. When enabling them, set an email, amount and `budget_start_date` to the first day of the initial deployment month (`YYYY-MM-01T00:00:00Z`), then retain that date on updates. Azure uses its billing currency; AWS uses USD and covers the entire AWS account. Alerts do not cap spending. Hosting, storage, traffic and inference can incur charges.

`azure:check` downloads locked provider binaries, checks formatting, validates Terraform, runs mocked security/model plans and tests JWT authentication, STS caching, consent, user isolation and packaging policy. It does not log into either cloud, deploy resources or invoke a model.

Set `privacy_url` in the Blazor Terraform variables to show the published operator notice before sign-in and in **Profile**. The deployment also provisions Log Analytics for Function diagnostics. The packager copies the shared Node application modules into the standalone deployment artifact. [Onboarding](onboarding.md) · [Operations](../operations/observability.md)

## Bedrock model access

Authenticate the intended AWS profile, then query the actual profile resources. For the example Claude Haiku 4.5 EU profile:

```powershell
$env:AWS_PROFILE = 'YOUR-DEPLOYMENT-PROFILE'
aws sso login --profile $env:AWS_PROFILE
aws sts get-caller-identity
aws bedrock get-inference-profile --region eu-west-2 --inference-profile-identifier eu.anthropic.claude-haiku-4-5-20251001-v1:0 --query '{profileArn:inferenceProfileArn,modelArns:models[].modelArn,status:status}' --output json
```

Set `model_id` to the returned **full profile ARN** and `extra_model_arns` to **every returned destination-model ARN**. The profile must match `account_id` and `aws_region`. A bare Haiku 4.5 model ID is rejected. For a supported regional model, use its model ID and leave `extra_model_arns` empty. Avoid wildcards.

The Function receives only `bedrock:InvokeModel`; it cannot subscribe to models or administer the account. Complete any model activation, marketplace/first-time-use requirements and quota setup separately. Profile permissions include the profile and its model destinations; review [AWS cross-region authorization](https://docs.aws.amazon.com/bedrock/latest/userguide/geographic-cross-region-inference.html). Provisioning does not prove model access. The adapter validates full JSON, retains originals and never persists invalid results. Its optional corrective request is also billable.

## AWS issuer collision: check before apply

All Azure resources and Entra registrations here are new. AWS, however, permits only **one IAM OIDC provider per issuer URL per account**. An existing installation may already have registered `https://sts.windows.net/TENANT-ID/`. Changing an application name does not avoid this constraint. See [AWS's provider rules](https://docs.aws.amazon.com/IAM/latest/UserGuide/id_roles_providers_create_oidc.html).

For complete isolation, select an AWS account or Entra tenant where that issuer has not already been registered. Leave `existing_oidc_provider_arn = ""`; this stack owns its new provider. Do not import another stack's provider into this state.

If you deliberately share only the AWS issuer provider, set `existing_oidc_provider_arn`. This root reads it without managing its audiences or lifecycle. Its owner must add the new federation audience. This is an explicit shared AWS dependency; the Azure resources remain independent. Bootstrap it as follows after initializing this root:

```powershell
terraform -chdir=infra/azure plan -target=azuread_application_registration.bedrock -target=azuread_application_identifier_uri.bedrock -out=federation.tfplan
terraform -chdir=infra/azure apply federation.tfplan
terraform -chdir=infra/azure output -raw federation_audience
```

Have the existing provider's owner add that audience in its owning configuration, then use the normal complete plan below. Do not overwrite its audience list using this stack. Terraform verifies the issuer/audience and restricts runtime subject trust to this Function's identity. Targeted plans are only for this bootstrap case.

## Authenticate, plan and apply later

From `blazor`, with development servers stopped:

```powershell
az login --tenant YOUR-TENANT-ID
az account set --subscription YOUR-SUBSCRIPTION-ID
$env:AWS_PROFILE = 'YOUR-DEPLOYMENT-PROFILE'
aws sso login --profile $env:AWS_PROFILE

# Read-only checks: use the same IDs as terraform.tfvars.
pwsh -File infra/azure/preflight.ps1 -SubscriptionId YOUR-SUBSCRIPTION-ID -TenantId YOUR-TENANT-ID -AwsAccountId YOUR-12-DIGIT-ACCOUNT

terraform -chdir=infra/azure init -lockfile=readonly
terraform -chdir=infra/azure plan -out=blazor.tfplan
# Review: every Azure resource must belong to the new Blazor installation.
terraform -chdir=infra/azure apply blazor.tfplan
```

For deliberate provider reuse, also pass `-ExistingOidcProviderArn YOUR-ARN` to preflight. It checks CLI accounts and issuer collisions, not every permission or quota. Terraform uses Azure CLI credentials and the AWS credential chain; the AWS provider rejects account mismatches. Keep credentials out of variables and frontend files.

`apply` provisions infrastructure and identity, not application code, and does not invoke a model. Provider registration and RBAC propagation may take time. If provisioning fails, retain state, fix the specific issue and plan again; do not delete state or adopt resources from another installation.

## Publish Blazor and its API

After applying, run inside `blazor`:

```powershell
npm run azure:publish
```

The publisher reads **this root's** Terraform output, rejects other deployment types, checks the Azure CLI subscription/tenant, builds the browser assets and standalone client, and stages `.local/azure/web`. It stages the independent API with canonical shared server modules, installs its locked production dependencies, verifies everything, creates `.local/azure/api.zip`, uploads the ready-to-run Function ZIP with remote build disabled, and publishes the site with pinned SWA CLI `2.1.0`.

The SWA token is held only in a temporary process environment variable and restored afterwards. It is not written to files or passed on the command line. Protect Terraform state and local deployment files. Upload **only** `.local/azure/web` to SWA, not the whole checkout or the ASP.NET Core Host output.

The generated `staticwebapp.config.json` sets WASM MIME types, excludes framework/interop files from SPA fallback, disables config caching and allows `'wasm-unsafe-eval'` without enabling inline scripts. Stable loader files revalidate on update. See [SWA configuration](https://learn.microsoft.com/azure/static-web-apps/configuration) and [Flex package deployment](https://learn.microsoft.com/azure/azure-functions/deployment-zip-push).

To build and verify packages without publishing after a real apply:

```powershell
New-Item -ItemType Directory -Force .local/azure | Out-Null
$outputs = terraform -chdir=infra/azure output -json deployment
if ($LASTEXITCODE -ne 0) { throw 'Terraform output failed.' }
[IO.File]::WriteAllText((Join-Path (Get-Location) '.local/azure/deployment.json'), ($outputs | Out-String))
npm run azure:package -- --outputs .local/azure/deployment.json
node infra/azure/verify.mjs
npx playwright install chromium
npm run azure:test:package
```

Packaging builds locally and installs npm dependencies but makes no deployment/inference request. The browser package check serves the generated static files with their CSP/MIME settings and fictional API responses to verify WebAssembly startup and bearer-token calls. Retry publication with the same state after fixing a failure. `npm run azure:publish -- -SkipBuild` reuses `.local/azure/client` but still prepares the API and current config; use the normal command after code changes.

## Live verification

```powershell
terraform -chdir=infra/azure output -json deployment
node infra/azure/smoke.mjs https://YOUR-NEW-SITE.azurestaticapps.net
```

The default smoke check verifies config and anonymous API rejection. Test browser sign-in/out, tracking, pagination, notes, upload/download and two-user isolation. Check that records appear in this installation's own storage account.

Set `BLAZOR_SMOKE_ACCESS_TOKEN` locally to a delegated API token for this new installation to exercise fictional authenticated CRUD/export. Add `--tailor` only to authorize a billable Bedrock request through the actual managed-identity → STS → Bedrock path. The fixture is deleted afterwards. Clear the token when finished; do not put it in source or logs.

| Failure              | Check                                                                        |
| -------------------- | ---------------------------------------------------------------------------- |
| Loader/WASM 404      | Upload generated `web`, including framework files and static-site config     |
| Sign-in/API 401      | New redirect URI, tenant/client, delegated scope, consent and expiry         |
| Storage 403          | New managed identity, storage RBAC and propagation                           |
| OIDC provider exists | Resolve the issuer constraint; do not import another installation's provider |
| STS denied           | Dedicated app role, exact v1 issuer, audience and managed-identity subject   |
| Bedrock denied/429   | Activation, organization policies, all profile destinations and quota        |
| AI 502/504           | Output validation, source size and generation deadline                       |

## State, updates and removal

Commit source, examples and `.terraform.lock.hcl`. Do not commit variables, plan files, state, `backend.tf` or `.local` artifacts. For team use, create a **separate** state account/container first, copy `backend.tf.example` to `backend.tf`, fill in its names and run `terraform init -migrate-state`. Use a unique key. The state store must exist before initialization and should not be the application data account.

For updates: run checks, review a complete plan, apply and republish. API code here is a versioned copy; changes to older backends are not incorporated automatically.

Export records before removal. Use this state's Blazor group/identity names and review the destroy plan. Storage/browser `prevent_destroy` guards require a deliberate source change, and the Blazor storage lock must be removed before deletion. Soft-deleted data may remain recoverable for seven days. Never remove a reused AWS OIDC provider; its original owner controls its lifecycle. Remove optional budget alerts deliberately. Deleting state is not a teardown procedure.
