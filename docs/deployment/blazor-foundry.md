# Deploy Blazor entirely on Azure with Foundry

`blazor/infra/azure-foundry` is a separate Terraform root for a new Azure-only installation. It deploys the Blazor WebAssembly frontend, authenticated Function API, private records, Foundry account/project/model, and diagnostics. It requires no AWS account, Bedrock access, federation registration, or AWS credentials.

This root owns its state and uses the namespace `${name}-${environment}-blazor-foundry`. It does not adopt resources or migrate records from React, combo, or the [Blazor Bedrock target](blazor-azure.md). Keep an existing installation's state with its original root. The ASP.NET Core development host is not deployed: the browser runs the static WASM client and calls the Function directly.

## Architecture and defaults

| Component        | Default                                                                     | Cost/performance reasoning                                                           |
| ---------------- | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| Frontend         | Free Azure Static Web Apps                                                  | Static distribution without an always-running .NET server                            |
| API              | Linux Flex Consumption, Node.js 22, 512 MB, HTTP concurrency 4              | Small baseline for an I/O-bound API; scales to zero, no always-ready reservation     |
| Scale ceiling    | 40 instances                                                                | Configurable Flex scale ceiling; coordinate traffic with model quota                 |
| Records/packages | Private Standard LRS Blob Storage, separate containers                      | No database server; keyless access and seven-day soft deletion                       |
| AI               | Foundry account and project; `gpt-4.1-mini`, `2025-04-14`, `GlobalStandard` | Consumption inference; a small model intended as a cost/quality baseline for editing |
| Model capacity   | 30 units                                                                    | Quota allocation, not prepaid throughput or a monthly spending cap                   |
| Generation       | 75-second deadline, 7,500 output tokens                                     | One bounded Responses call, structured JSON, no automatic retries                    |
| Identity         | Single-tenant Entra browser registration and managed identities             | PKCE in the browser; no model keys or storage secrets                                |
| Diagnostics      | Dedicated Log Analytics workspace, 30 days, 0.1 GB/day cap                  | Retained request/dependency events and sanitized AI failure categories               |
| Budget           | Disabled until an email/start date is supplied                              | Optional resource-group cost alert at 80% of the amount                              |

The API invokes the deployed model through the Foundry project Responses API. It supplies the career-editor instructions separately from untrusted document input, uses `store: false`, and does not create conversation threads, hosted agents, tools, vector stores, or search indexes. It validates complete output before saving a version. Failed generation does not overwrite originals or save partial documents.

The API identity and the project's identity receive Foundry User (formerly Azure AI User) at this installation's Foundry account scope. The project identity needs account-level model access when inference is proxied through the project endpoint. Storage access is scoped to this installation's account. Browser tokens grant delegated application access; they are not Foundry credentials. See Microsoft's [Foundry RBAC guidance](https://learn.microsoft.com/azure/foundry/concepts/rbac-foundry) and [structured Responses example](https://github.com/Azure/azure-sdk-for-js/blob/main/sdk/ai/ai-projects/samples/v2/typescript/src/responses/responseStructureOutput.ts).

## Cost, latency, and region choices

The example places Functions, storage, and Foundry in `eastus2` to reduce network distance. `static_web_region` selects the static-app resource region independently. Change these before first apply if another location offers better proximity, policy compliance, quota, or model availability. Azure resource region does not itself constrain Global Standard inference processing to that region. Use a supported `DataZoneStandard` or `Standard` deployment where processing locality is required, after checking availability and pricing.

`gpt-4.1-mini` is a configurable starting point, not a guarantee of optimal cost or output quality. The published base-model retirement date is currently **14 April 2027**; verify the [current lifecycle schedule](https://learn.microsoft.com/azure/ai-foundry/concepts/model-lifecycle-retirement) before deploying or upgrading. Select another Responses/structured-output-compatible Azure OpenAI model and version when appropriate. Test factual fidelity, complete CV/letter output, latency, and token usage with fictional examples before release. Provisioned-throughput SKUs are rejected by this root.

Actual spend is input-token cost plus output-token cost, Functions compute/executions, storage/operations, monitoring ingestion, and applicable transfer charges. Obtain current region/currency rates from [Azure OpenAI pricing](https://azure.microsoft.com/pricing/details/cognitive-services/openai-service/), [Functions pricing](https://azure.microsoft.com/pricing/details/functions/), and [Azure Monitor pricing](https://azure.microsoft.com/pricing/details/monitor/). No fixed monthly estimate is promised. Neither model capacity, the scale ceiling, nor budget alerts is a spending cap.

Start with `model_capacity = 30`, but size it for the full input plus output reservation and expected concurrent requests. A long CV, letter, and job description can exhaust a small token-per-minute allocation even at low request rates. Increasing Function concurrency alone will amplify model throttling. Increase approved model quota first, then load-test with fictional documents. The maximum output limit is a ceiling, not the number of tokens every request generates.

For higher concurrency, benchmark `function_memory_mb = 2048` with an appropriate `http_concurrency`; smaller memory is not always cheaper per completed request. [Flex Consumption](https://learn.microsoft.com/azure/azure-functions/flex-consumption-plan) shares memory between the Functions host and application. The default avoids always-ready idle charges and therefore accepts cold-start latency. Measure end-to-end p50/p95 latency before changing hosting tiers. Reducing document size or the output ceiling can improve latency and reduce cost but may truncate useful content.

## 1. Install tools and dependencies

Install the 64-bit **.NET 10 SDK**, **Node.js 22+**, npm, **Terraform >=1.11 and <2**, **PowerShell 7**, and **Azure CLI >=2.80**. On Windows the build launcher selects the 64-bit .NET installation; set `DOTNET_EXE` if it is elsewhere. Put the intended Terraform executable on PATH for both publishing and preflight.

From the repository root:

```powershell
npm ci
npm ci --prefix blazor
cd blazor
Copy-Item infra/azure-foundry/terraform.tfvars.example infra/azure-foundry/terraform.tfvars
```

The packager installs the Function's locked production dependencies into its artifact directory; no manual edits to that directory are needed. Canonical application modules under repository `server/` are copied into the standalone API package at build time. Build from the complete repository checkout.

For production client delivery, install the optional WebAssembly build workload with `dotnet workload install wasm-tools` using the same 64-bit SDK. This enables additional runtime size optimizations; AOT is not enabled by this template because its larger downloads can hurt first-load performance for this application.

Deployment rights must cover resource creation, model deployment, provider registration, diagnostic settings, Log Analytics, and role assignments. The deployer also needs Entra application-registration/service-principal management rights; subscription Owner alone does not grant directory permissions. Budget permissions are needed if alerts are enabled. Developers are not automatically granted runtime model access by this template.

## 2. Configure a new installation

Edit `infra/azure-foundry/terraform.tfvars`:

- Replace the example subscription and tenant UUIDs.
- Choose a stable `name` and `environment`; they select the new resource namespace.
- Set workload, static-app, and Foundry regions; verify support in the selected subscription.
- Review `model_id`, `model_version`, `model_sku`, and `model_capacity` together.
- Set `privacy_url` to the operator's published HTTPS privacy notice before public release.
- To enable alerts, set `budget_email`, `budget_amount`, and `budget_start_date` to the first day of the initial deployment month, for example `2026-12-01T00:00:00Z`. Keep that date stable on updates.
- Leave `account_ledger` empty unless configuring the separate closure ledger described below.

Local variable files and state are ignored by Git. They still require secure backup. Do not put credentials in variables or frontend configuration.

The default registration serves members and invited guests of the workforce tenant. To enable consumer self-service sign-up alongside it, configure [Entra External ID](onboarding.md#public-sign-up-for-blazor-foundry). Review [privacy](../privacy/README.md) and [account closure](../operations/account-closure.md) before opening access.

## 3. Authenticate and check availability

Run from `blazor`, substituting the same values as your variable file:

```powershell
az login --tenant YOUR-TENANT-ID
az account set --subscription YOUR-SUBSCRIPTION-ID
az account show --query '{subscription:id,tenant:tenantId}' --output json

pwsh -NoProfile -File infra/azure-foundry/preflight.ps1 -SubscriptionId YOUR-SUBSCRIPTION-ID -TenantId YOUR-TENANT-ID -Region eastus2 -FoundryRegion eastus2 -ModelId gpt-4.1-mini -ModelVersion 2025-04-14 -ModelSku GlobalStandard

az cognitiveservices usage list --location eastus2 --output table
npm run foundry:check
```

Preflight reads the selected account, advertised Flex regions, and model/version/SKU catalog. It does not create resources or prove remaining capacity, model eligibility, tenant consent, or successful inference. Review quota in the Foundry portal and request an increase if needed. `foundry:check` validates Terraform, runs mocked security/cost-control plans, checks PowerShell syntax/publishing argument handling, and tests packaging and API behavior without provisioning resources or calling a model.

If your subscription has not registered the required providers, register them deliberately before apply:

```powershell
foreach ($namespace in 'Microsoft.Web', 'Microsoft.Storage', 'Microsoft.ManagedIdentity', 'Microsoft.CognitiveServices', 'Microsoft.OperationalInsights', 'Microsoft.Insights') {
    az provider register --namespace $namespace --wait
    if ($LASTEXITCODE -ne 0) { throw "Provider registration failed: $namespace" }
}
```

## 4. Choose and initialize Terraform state

For a solo evaluation, the default is local state inside `infra/azure-foundry`. Back it up securely. For shared or production operation, first provision a separate encrypted Azure Blob state store with appropriate Entra data-plane access, then copy `backend.tf.example` to `backend.tf` and fill in its existing group/account/container. The example key is `blazor-foundry/dev/terraform.tfstate`; give each environment a unique key. The backend must exist before initialization and should not be destroyed with this application.

```powershell
terraform -chdir=infra/azure-foundry init -lockfile=readonly
terraform -chdir=infra/azure-foundry validate
terraform -chdir=infra/azure-foundry plan '-out=blazor-foundry.tfplan'
```

Review the saved plan: all resources must belong to this new installation. It should include a Foundry account/project/model and no AWS resources. Keep the committed provider lock, which supports both Windows and Linux. Never point this root at another target's state. Migrating an existing backend requires a secure backup and an explicit `terraform init -migrate-state` procedure; ordinary deployment is not a migration.

## 5. Apply and publish

After reviewing the saved plan:

```powershell
terraform -chdir=infra/azure-foundry apply blazor-foundry.tfplan
terraform -chdir=infra/azure-foundry output -json deployment
terraform -chdir=infra/azure-foundry output -json foundry
npm run foundry:publish
```

Apply provisions infrastructure and the model deployment; publication builds Vite interop assets and the Release Blazor client, packages an independent Foundry Function API, verifies it, uploads the API ZIP, and publishes the Static Web App to production. It does not deploy the local ASP.NET host or React. Output is under `blazor/.local/azure-foundry`. The publisher verifies that Azure CLI matches the state subscription/tenant and clears its temporary static-app deployment token after use.

There is no separate agent-provisioning step: model selection, instructions, and schema are sent with each isolated Responses request. Managed identity/RBAC propagation can take time after apply. Retry publication after resolving deployment errors; do not create empty state over the partially provisioned installation.

## 6. Automatic deployment from GitHub main

The repository includes `.github/workflows/deploy-blazor-foundry.yml`. Every push to `main` runs application tests, mocked infrastructure checks, dependency auditing, and Blazor preview/DOCX regression tests, then publishes the existing API and frontend. Manual runs also require `main`. Deployments run sequentially and finish with a public smoke check.

The workflow authenticates with [GitHub OIDC and Azure Login](https://learn.microsoft.com/azure/developer/github/connect-from-azure-openid-connect). It uses no client secret. The optional Terraform `github.tf` creates a dedicated publisher registration, a main-branch federated credential, and Contributor assignments scoped to just the Function and Static Web App. The pipeline cannot apply Terraform or modify the model, storage, or account-level roles with those assignments.

To bootstrap a different installation, use GitHub CLI with repository administration access and Azure CLI with the deployment permissions described above. Query the repository's current subject prefix; do not assume it uses the legacy `repo:OWNER/REPO` format. GitHub can include immutable owner/repository IDs:

```powershell
gh api repos/OWNER/REPO/actions/oidc/customization/sub
```

Set `github_repository = "OWNER/REPO"` and `github_oidc_subject` to that `sub_claim_prefix` followed by `:ref:refs/heads/main` in the local Terraform variables. Review and apply a new saved plan. Then, from `blazor`:

```powershell
$publisher = terraform -chdir=infra/azure-foundry output -json github_actions | ConvertFrom-Json
gh variable set BLAZOR_FOUNDRY_AZURE_CLIENT_ID --body $publisher.client_id
gh variable set BLAZOR_FOUNDRY_AZURE_TENANT_ID --body $publisher.tenant_id
gh variable set BLAZOR_FOUNDRY_AZURE_SUBSCRIPTION_ID --body $publisher.subscription_id
terraform -chdir=infra/azure-foundry output -json deployment | Set-Content infra/azure-foundry/deployment.public.json
```

Commit `deployment.public.json` with the workflow. It contains only public runtime configuration and resource identifiers. Never commit Terraform state, variable files, deployment tokens, or access tokens. The publisher accepts `-OutputsFile` so a fresh Actions runner does not need private Terraform state. Local publishing without that argument still reads the current state. After changing resource names, site URL, tenant, browser registration, or privacy URL through Terraform, regenerate the public metadata and review it before pushing. If recreating the publisher identity, update the repository variables as well.

The configured live installation is `folio-dev-blazor-foundry`. The workflow publishes to that installation; it does not create environments or migrate data. A failed validation prevents publication. If login fails, compare the exact GitHub OIDC subject with the Terraform credential and verify all three repository variables.

## 7. Verify the live deployment

Use `deployment.web_url` from Terraform output:

```powershell
npm run foundry:smoke -- https://YOUR-SITE.azurestaticapps.net
```

The public check verifies runtime configuration and that anonymous API calls return 401. It does not prove sign-in, storage access, or model generation. In a browser, sign in with a permitted tenant account, create a fictional opportunity, save a profile, tailor a fictional CV, download the generated documents, and verify sign-out. Check a second account cannot read the first account's data. Do not publish bearer tokens in logs or screenshots.

For an authenticated automated smoke test, set `BLAZOR_SMOKE_ACCESS_TOKEN` locally to a short-lived API access token from your own signed-in browser session, then run:

```powershell
try {
    npm run foundry:smoke -- https://YOUR-SITE.azurestaticapps.net --tailor
} finally {
    Remove-Item Env:BLAZOR_SMOKE_ACCESS_TOKEN -ErrorAction SilentlyContinue
}
```

With the token present the script checks fictional CRUD/export and deletes its fixture. `--tailor` also makes one billable AI request. Export, document downloads, two-user isolation, token expiry, tenant policies, and factual draft quality still require appropriate browser checks. Infrastructure success alone is not a production acceptance test.

## Logs and troubleshooting

Open the workspace identified by `terraform output -json foundry`. After ingestion delay, use:

```kusto
FunctionAppLogs
| extend data = parse_json(Message)
| where tostring(data.service) in ("folio-api", "folio-ai")
| project TimeGenerated, service=tostring(data.service), traceId=tostring(data.traceId),
          route=tostring(data.route), event=tostring(data.event), status=toint(data.status),
          category=tostring(data.category), providerRequestId=tostring(data.requestId),
          durationMs=tolong(data.durationMs)
| order by TimeGenerated desc
```

Request and dependency events share the Function invocation trace ID. AI warnings supply a safe category and provider request ID when available; correlate those by timestamp with model dependency/request spans. They omit CVs, prompts, provider exception messages, tokens, and user IDs. The 0.1 GB/day cap can stop ingestion and leave gaps; monitor it and adjust `log_daily_quota_gb` deliberately. The [operations runbook](../operations/observability.md) covers alerting and investigation.

| Failure                        | Check                                                                                                                         |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| Terraform model creation fails | Model/version/SKU availability, lifecycle, subscription access, and region-specific quota                                     |
| API returns 401                | Tenant, delegated `access_as_user` scope, token audience/client, expiry, consent                                              |
| Storage returns 403            | API identity's storage role and RBAC propagation                                                                              |
| Foundry returns 503            | `provider_error` warnings; account/project identity roles, endpoint, model deployment                                         |
| AI returns 429                 | `throttled` warnings; request/token quota and competing concurrency                                                           |
| AI returns 504                 | `timeout` warnings; input/output size and model latency; avoid repeated concurrent retries                                    |
| AI returns 502                 | `output_limit`, `incomplete`, `invalid_json`, or `invalid_fields`; inspect safe diagnostics and evaluate with fictional input |
| Frontend will not load WASM    | Generated MIME types/CSP, static-app publication, client caching, browser console                                             |
| No retained logs               | Diagnostic destination, log categories, ingestion delay, workspace permissions and daily cap                                  |

## Updates, recovery, and removal

For code-only changes, use the same checkout/state/variables and rerun `npm run foundry:publish`. For infrastructure/model changes, review a fresh saved Terraform plan, apply it, and republish. Changing the prompt or schema requires publication. `-SkipBuild` is available on `publish.ps1` only when deliberately reusing the already-built client; normal releases should rebuild.

For custom domains, configure the domain/DNS binding separately, then add the HTTPS origin without a trailing slash to `extra_origins`, apply, and republish. That updates Function CORS and the workforce SPA callbacks. For External ID, add the custom callback separately in the external app registration. Keep the same origins in the checked-in release output under `release.extra_origins`. The GitHub publisher uses that list to allow API requests and verify browser preflight from each custom domain. Custom domain and DNS binding remain separate.

Account closure is disabled when `account_ledger` is empty. Enabling it requires a separately managed private Blob account with an `account-ledger` container, the API identity's data access, retention/hold controls, and the documented operator/scheduled closure workflow. Do not use the application account for the ledger or assume setting the URL provisions it. See [account closure operations](../operations/account-closure.md).

Back up state and configuration after apply. Preserve them after a partial failure and fix the cause in place; do not delete state or create a replacement installation to bypass a conflict. Soft deletion is recovery assistance, not a tested backup/restore procedure. Before teardown, export records and review retention obligations. Storage and the browser registration have Terraform destruction guards, and storage also has a deletion lock. Remove protections only for an explicit reviewed teardown, inspect the destroy plan, and account for retained state stores and recovery data afterward.

## Validation boundary

Local Terraform mock plans, adapter tests, package verification, and a production client build are provided. They do not establish live Azure capacity, identity propagation, model quality/latency, or subscription eligibility. Run the live acceptance steps against your selected subscription before using real documents.
