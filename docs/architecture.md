# Current architecture

Folio provides a private job-search workspace through a React client or a Blazor WebAssembly client. Both use the same Node.js application rules. Deployment choices determine the identity provider, storage, AI adapter and hosting, and can have separate users and data.

## C4 level 1 — System context

```mermaid
flowchart LR
    User["Job seeker · person"]
    Operator["Service operator · person"]
    Folio["Folio · software system"]
    Identity["Identity provider · Cognito or Microsoft Entra"]
    Model["AI service · Bedrock or Azure AI Foundry"]
    Monitor["Operations services · CloudWatch/X-Ray or Azure Monitor"]
    User -->|"Tracks applications, manages profile, requests drafts"| Folio
    Operator -->|"Publishes configuration and handles support"| Folio
    User -->|"Registers or signs in via hosted pages"| Identity
    Folio -->|"Trusts verified identity and delegated access"| Identity
    Folio -->|"Submits text for an explicitly requested draft"| Model
    Folio -->|"Emits operational signals"| Monitor
    Operator -->|"Investigates and responds"| Monitor
```

Employers are outside the system. Users decide where to send exported drafts.

## C4 level 2 — Containers

```mermaid
flowchart LR
    Person["Job seeker"]
    IdP["Cognito or Entra"]
    AI["Bedrock or Foundry"]
    Observability["Cloud observability"]
    subgraph Folio["Folio software system"]
        Web["Static site host · serves app and public runtime configuration"]
        UI["Browser client · React or Blazor WASM + JavaScript"]
        API["HTTP API · Node.js Lambda or Azure Function"]
        Store["Private application and profile store · DynamoDB or Azure Blob"]
    end
    Person -->|"Uses"| UI
    Web -->|"Delivers frontend over HTTPS"| UI
    UI <-->|"OIDC with PKCE"| IdP
    UI -->|"HTTPS, bearer token and JSON"| API
    API -->|"Owner-scoped read/write/delete"| Store
    API -->|"Requests generation"| AI
    API -->|"Emits request and dependency events"| Observability
```

The Blazor ASP.NET Core host serves the client for local development and can host the published static assets. Its demo proxy is enabled only in Development. The independent Blazor Azure target serves the WebAssembly assets statically and deploys a separate Azure Function, storage and identity. Its packager copies the canonical server modules into the Function artifact.

## C4 level 3 — API components

```mermaid
flowchart LR
    Client["Browser client"] --> Auth["HTTP and identity adapter · API Gateway JWT or Entra JWT validation"]
    Auth --> Routes["Shared API router · applications, profiles, export and tailoring"]
    Routes --> Rules["Validation and document rules · Zod schemas and prompt assembly"]
    Routes --> Data["Storage adapters · DynamoDB, Blob, local files"]
    Routes --> Generator["AI adapters · Bedrock, Foundry, demo"]
    Routes --> Trace["Observability · request and dependency spans"]
    Data --> Records["Private record store"]
    Generator --> AI["Provider model"]
    Trace --> Monitor["Cloud monitoring"]
```

Browser components handle navigation, OIDC, local file extraction, output preview and DOCX download. The HTTP adapter supplies the verified identity. The router never accepts an owner from the request body.

## C4 level 4 — Shared API code

```mermaid
flowchart LR
    Create["createApi · server/application.mjs"] --> Observe["observeRequest · telemetry.mjs"]
    Create --> Normalise["makeJob, updateJob and profileSchema · core.mjs"]
    Create --> Render["sourceSchema and resultSchema · core.mjs"]
    Create --> Store["list, get, put and remove · injected storage adapter"]
    Create --> Generate["generate · injected model adapter"]
    Generate --> Prompt["promptFor · core.mjs"]
```

## Deployment view

| Target       | Browser hosting and API                     | Identity and records                         | Inference                                                   |
| ------------ | ------------------------------------------- | -------------------------------------------- | ----------------------------------------------------------- |
| AWS          | CloudFront/private S3, API Gateway/Lambda   | Cognito and DynamoDB                         | Bedrock Converse                                            |
| Azure        | Static Web Apps, Flex Functions             | Entra and Blob Storage                       | Foundry prompt agent                                        |
| Combo        | Static Web Apps, Flex Functions             | Entra and Blob Storage                       | Bedrock Converse through Azure managed identity and AWS STS |
| Blazor Azure | Static Web Apps, independent Flex Functions | Separate Entra registration and Blob Storage | Bedrock Converse through Azure managed identity and AWS STS |

Combo defaults to Azure East US 2 and Bedrock source region eu-west-2. Inference profiles may route to other regions. Verify the complete data flow for the intended deployment. [Deployment guides](deployment/overview.md) · [Blazor deployment](deployment/blazor-azure.md)

## Identity and ownership

Browser sign-in uses OIDC authorization code with PKCE. Both React and Blazor keep tokens and the last interaction time in session storage. After 20 minutes of inactivity, the client clears the tokens and displayed workspace. Active sessions use refresh tokens to renew expired access tokens when an API request needs one. Session storage remains accessible to browser JavaScript, so CSP, dependency maintenance and output escaping remain necessary.

The Azure HTTP adapter verifies JWT signature, RS256 algorithm, issuer, audience, expiry, tenant, calling client and delegated `access_as_user` scope. It rejects spoofed client-principal headers. CORS restricts browser origins and does not replace authentication.

The verified owner is `tenant ID:object ID`. The Blob adapter hashes it into a prefix; callers cannot select another owner. The shared backend identity can access the account, so isolation depends on the application's ownership checks.

Combo uses a separate Entra registration for AWS federation. Its v1 app-only token is assigned to the Function's managed identity. AWS trust restricts issuer, audience and subject. Temporary STS credentials are cached in memory, refreshed five minutes before expiry, and shared across concurrent refreshes. No long-lived AWS credential is deployed.

The optional profile holds a display name and a career headline. It uses the same verified owner, stays separate from the application list, and is included in the workspace export. No public directory exposes profiles.

AWS-only uses Cognito and API Gateway JWT verification, with the verified subject as owner. Cognito supports verified-email self-registration. Entra-backed installations accept invited guests subject to tenant policy. [Onboarding](deployment/onboarding.md) Azure-only uses the same Entra and Blob adapters as combo, with a managed identity calling a version-pinned Foundry prompt agent.

The optional [account closure workflow](operations/account-closure.md) uses a separate durable ledger for activity, pending operations, and erasure tombstones. A scheduled worker enforces approved inactivity rules, revokes app access, erases records and reconciles restored data.

## Document lifecycle

1. The browser extracts plain text from TXT, Markdown, PDF or DOCX. Original binary uploads stay in the browser; scanned PDFs require unsupported OCR.
2. A tailoring request supplies the selected job, source documents and explicit consent. Private notes and other applications are excluded from the model prompt.
3. The API checks authentication, ownership, input bounds, version count and storage capacity before inference.
4. The model returns a CV, cover letter, change notes and missing keywords. A source cover letter is optional; both result documents are required.
5. The API validates the complete result and conditionally writes a new version against the original revision. Invalid output, timeouts and revision conflicts save no version.

The prompt treats supplied documents as untrusted data and forbids invented facts. Schema validation checks structure and size, not factual accuracy; users must review drafts.

Bedrock permits at most one corrective call for invalid completed output, with at least five seconds remaining in the original deadline. It does not retry refusals, truncation, provider errors or timeouts. Warnings contain safe categories, field names/codes and provider request IDs, without document text or raw parser errors. Both attempts can incur charges, including when a later write fails.

## API and storage

| Operation                      | Route                                                           |
| ------------------------------ | --------------------------------------------------------------- |
| List/create applications       | `GET /api/jobs`, `POST /api/jobs`                               |
| Edit/delete an application     | `PATCH /api/jobs/:id`, `DELETE /api/jobs/:id`                   |
| Generate a version             | `POST /api/jobs/:id/tailor`                                     |
| Read, update, remove a profile | `GET /api/profile`, `PATCH /api/profile`, `DELETE /api/profile` |
| Export the owner's records     | `GET /api/export`                                               |

Each application contains metadata, a revision, status history and document versions. Blob creates use `If-None-Match`; updates compare the revision and write with the current ETag. DynamoDB uses conditional writes. Stale updates return 409. The local filesystem store is for single-user development and does not provide the cloud adapters' concurrency guarantees.

List/export reads include complete document histories. Application-level pagination and metadata-only listing are not implemented. Active-record deletion is separate from provider recovery retention; JSON exports are unencrypted files on the user's device.

| Boundary                       | Limit                                            |
| ------------------------------ | ------------------------------------------------ |
| Request JSON                   | 90,000 bytes                                     |
| Stored application             | 350,000 bytes                                    |
| Versions                       | Eight per application, subject to the byte limit |
| Source CV / letter             | 24,000 / 12,000 characters                       |
| Job description                | 18,000 characters; at least 60 for tailoring     |
| Browser file / PDF             | 10 MB / three pages                              |
| Generated CV / letter          | 30,000 / 16,000 characters                       |
| Model output                   | 7,500 tokens on Bedrock; 7,000 on Foundry        |
| Bedrock deadline               | 24 seconds on AWS/local; 75 seconds on combo     |
| Foundry deadline               | 55 seconds                                       |
| Federation token / STS request | Ten seconds each                                 |

Bedrock and STS use one SDK attempt. Lambda has a 30-second timeout behind a 29-second API integration; Azure Functions have a two-minute timeout.

## Design choices and limits

| Choice                                          | Benefit                                                 | Trade-off                                                        |
| ----------------------------------------------- | ------------------------------------------------------- | ---------------------------------------------------------------- |
| Free static hosting and scale-to-zero Functions | Low idle cost                                           | Cold starts and hosting quotas                                   |
| Azure hosting with Bedrock federation           | Existing Azure identity/storage with the selected model | Cross-cloud latency and two permission systems                   |
| One application per blob                        | Simple persistence and conditional writes               | Complete histories are reloaded for lists and updates            |
| Synchronous inference                           | Simple request lifecycle                                | Long-running work cannot survive a lost request as a durable job |
| Shared rules with cloud adapters                | Consistent consent, validation and version behavior     | Each target still requires separate live acceptance tests        |

Azure storage uses private containers, identity-based access, Standard LRS and seven-day blob/container soft deletion; versioning is disabled. AWS uses private S3 hosting and encrypted DynamoDB with point-in-time recovery. Infrastructure deletion guards and storage locks reduce accidental removal; they do not replace backups or application authorization.

AWS emits structured logs, CloudWatch metrics and sampled Lambda X-Ray traces. Azure sends Function diagnostics to Log Analytics, with application-level trace correlation. See the [observability runbook](operations/observability.md) for coverage and retention. Per-user quotas, durable jobs, recovery drills remain [future work](future-system-design.md). Optional budget alerts do not cap spending.

See [validation status](validation.md) for completed checks and outstanding authenticated live tests. No production availability or latency objective has been established.

## Implementation references

- [Application routes](../server/application.mjs), [schemas and prompt](../server/core.mjs), [Bedrock adapter](../server/bedrock.mjs).
- [JWT verification](../infra/azure/api/auth.mjs), [Blob adapter](../infra/azure/api/store.mjs), [federated credentials](../infra/combo/api/credentials.mjs).
- [Combo resources](../infra/combo/main.tf), [AWS trust and model policy](../infra/combo/bedrock.tf), [deployment operations](deployment/overview.md).
