# Folio for Blazor

A Blazor WebAssembly recreation of the Folio tracker. The screens, forms, application state, filtering, pagination and version selection run in C# and Razor. It preserves the Folio layout, larger text and responsive sidebar.

Local development shares the existing Node.js application API with the React app. This is a frontend port, with an ASP.NET Core host for local serving; it does not duplicate the backend in C#. JavaScript interop handles OIDC, browser file extraction and document downloads; no React code is used.

For a separate cloud installation, choose [Azure hosting with Azure Foundry](blazor-foundry.md) for an Azure-only environment, or [Azure hosting with AWS Bedrock](blazor-azure.md). Each target owns its resources, dependency lock, Terraform state and publishing scripts. Its Function package copies the canonical shared API modules from the repository root.

## Run

Prerequisites: **.NET 10 SDK**, **Node.js 22+**, and npm. On Windows the launcher selects the 64-bit .NET installation so an older 32-bit SDK on PATH does not take precedence. Set `DOTNET_EXE` for another installation.

From the repository root, install the shared backend dependencies once:

```powershell
npm ci
cd blazor
npm ci
npm run dev
```

Open **http://127.0.0.1:5080**. The launcher builds the browser interop assets, starts the shared API on port **3002**, and starts the ASP.NET Core host on port **5080**. Stop with Ctrl+C. Restart after editing source to rebuild; the launcher does not run a file watcher.

Demo mode needs no cloud credentials. Records are stored in `blazor/.local/data`, separate from the React demo. Set `DATA_DIR` to an absolute directory to use another store. Pointing it at the React app's existing data directory shares those records; no migration is performed automatically.

For local Bedrock generation, set `DEMO_AI=false`, `AWS_REGION` and `BEDROCK_MODEL_ID` before starting. The API uses the existing AWS credential chain. See the repository's `.env.example`; `.env` files are not loaded automatically. `TABLE_NAME` selects the existing DynamoDB adapter when explicitly configured. The local API uses a development identity and must stay on loopback.

Override `BLAZOR_URL` and `BLAZOR_API_PORT` to change ports. Keep the local host on loopback because its development API does not authenticate callers.

## Features

| Feature           | Blazor implementation                                                                          |
| ----------------- | ---------------------------------------------------------------------------------------------- |
| Dashboard         | Total applications, in-progress applications, interviews and offers                            |
| Applications      | Add company, role, location, link, description, notes and initial stage                        |
| Stages            | Saved, Applied, Interview, Offer, Rejected and Withdrawn; status timeline                      |
| Find applications | Case-insensitive company/role/location search; every status filter                             |
| Pagination        | 10 per page, Previous/Next, counts, reset on search/filter, clamp after deletion               |
| Details           | Update description and notes, change stage, open original job                                  |
| Document input    | Paste text or upload TXT, Markdown, PDF and DOCX; 10 MB limit                                  |
| Tailoring         | Explicit consent, deterministic demo or configured cloud AI, review messaging                  |
| Versions          | Original and tailored documents, change explanations, missing evidence, version selector       |
| Documents library | Open a specific saved version from its opportunity                                             |
| Downloads         | Tailored CV and cover letter as DOCX; complete JSON export                                     |
| Delete            | Confirmation before removing the application and all saved versions                            |
| Authentication    | Cognito/Entra authorization code with PKCE, bearer API calls, expiry and sign-out              |
| Accessibility     | Labelled forms, validation, keyboard focus trap and restoration, Escape to close, live results |
| Responsive UI     | Desktop and mobile layouts, scrollable table, usable pagination                                |

The shared backend retains at most eight versions per application and enforces record size limits. PDF text extraction accepts up to three pages. Scanned PDFs need OCR, which is not provided. Source formatting is not preserved. Generated drafts require human review; nothing is sent to employers.

## Build and verify

Run inside `blazor`, with the development instance stopped. Run build, test and publish sequentially because they share generated assets:

```powershell
npm run build
npx playwright install chromium
npm test
npm run test:unit
npm run publish
npm run test:published
```

`build` compiles the interop assets and both .NET projects in Release. `test` starts its own servers and uses an isolated data directory. Stop an existing Blazor development instance first. Browser tests cover profiles, tracking, search, stages, tailoring, PDF/DOCX upload, downloads, export, deletion, mobile layout, pagination and authentication simulations.

The Playwright suite lives in `blazor/tests/js`. The xUnit suite in
`blazor/tests/unit` exercises C# workspace logic, models and the development
API proxy. Run `npm run test:unit` from `blazor` to generate TRX results and
Cobertura coverage under `.local/unit-results`. GitHub uploads both reports
and requires every discovered C# unit test to pass before deployment.

`publish` writes the ASP.NET Core host and static client to `.local/publish`. `test:published` repeats the browser suite against those optimized artifacts, with a local demo API and the Development environment for its proxy. Run the published host with a .NET 10 runtime. **The development API proxy is enabled only in Development.** A production deployment must supply a non-local `config.json` and the existing authenticated API; publishing does not deploy cloud resources or activate the local demo API in production.

## Existing cloud APIs

The browser fetches `/config.json` without caching, matching the React client. Use the config generated for your existing AWS, Azure or combo deployment, with the Blazor origin registered as a redirect and logout URI. The config is public and must contain no secrets. For example:

```json
{
  "local": false,
  "demo": false,
  "provider": "azure",
  "apiUrl": "https://your-api.example",
  "authority": "https://login.microsoftonline.com/YOUR-TENANT/v2.0",
  "clientId": "YOUR-CLIENT-ID",
  "scope": "openid profile email api://YOUR-CLIENT-ID/access_as_user"
}
```

For Cognito, use the existing authority/client/scope and `logoutUrl` values. API authorization remains enforced by the existing backend. Cross-origin APIs must allow the Blazor origin in CORS. Same-origin hosting can leave `apiUrl` empty and route `/api/*` to the authenticated backend.

The published client's `wwwroot` can also be served as static assets. Adapt the static-host build/artifact path to this output and supply its runtime config; the root deployment CLI still builds and publishes the React frontend. Blazor needs WebAssembly MIME support and its framework files served intact. A restrictive CSP must allow WebAssembly execution (`'wasm-unsafe-eval'`) and the required identity/API origins. The original React CSP cannot be copied unchanged. See [Microsoft's Blazor hosting guidance](https://learn.microsoft.com/aspnet/core/blazor/host-and-deploy/webassembly/?view=aspnetcore-10.0).

## Directory map

| Path                           | Purpose                                                                |
| ------------------------------ | ---------------------------------------------------------------------- |
| `Client/Components/`           | Application table, add form, detail/tailoring/version drawer and icons |
| `Client/Models/`               | Typed API records and validated form model                             |
| `Client/Services/Workspace.cs` | C# state, pagination, API operations, session expiry and notifications |
| `Client/wwwroot/app.css`       | Folio styling and mobile layout                                        |
| `Browser/`                     | OIDC, file extraction, DOCX downloads and focus management             |
| `Host/`                        | ASP.NET Core static host and loopback development API proxy            |
| `scripts/`                     | Local launcher, shared API adapter and .NET selection                  |
| `tests/`                       | Playwright workflow, pagination and authentication checks              |

The document adapters in `Browser/` were ported from the existing tracker. The local launcher uses `../server/`. The independent cloud API is versioned in `infra/azure/api/`; changes to the original backend are not automatically copied into that deployment.
