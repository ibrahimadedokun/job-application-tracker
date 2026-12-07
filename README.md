# Folio — job application tracker

A private workspace for tracking job applications, tailoring CVs and cover letters, and reviewing document versions. React and Blazor WebAssembly provide the browser UIs. A shared Node.js API provides the application rules and cloud adapters.

![Folio dashboard](docs/dashboard.png)

## Features

- Personalise your private profile and export or remove its details.
- Track applications through Saved, Applied, Interview, Offer, Rejected and Withdrawn, with a status history.
- Search applications and keep job descriptions, links and private notes.
- Paste documents or extract text from TXT, Markdown, PDF and DOCX files in the browser.
- Generate CV and cover-letter drafts with explicit consent; retain originals and up to eight versions per application, within the storage limit.
- Download generated DOCX files, export records as JSON and delete applications from active storage.

AI drafts require human review. Uploaded formatting is not retained; scanned PDFs need OCR, which is not implemented. Deletion from active storage does not immediately erase retained recovery copies.

## Plans and pricing

Open `/pricing/index.html` from either client to preview Free, Plus, Weekly, the
7-day and 90-day passes, and Partner access. The catalog is shared by both builds.

Edit [plans.json](public/pricing/plans.json) and republish to change prices,
tailoring allowances, or pass durations. Set `priceMinor` in the currency’s
smallest unit (1500 means £15.00), `tailoringRuns` as a count, and
`durationDays` for passes. Update the pass name alongside its duration.
Partner access uses custom pricing and allowances when those fields are
`null`. Set `partnerContactUrl` to an HTTPS enquiry page or a `mailto:` address
to show the enquiry link.

The preview does not take payments, change account access, or enforce the listed
allowances. Checkout, partner access codes and server-side usage limits are
separate launch work.

## Run locally

Install Node.js 22+ and npm. Run these in separate terminals:

```sh
npm ci
npm run dev
```

```sh
npm run dev:web
```

Open the Vite URL. Local mode uses a fixed development identity, files in `.local/data`, and deterministic demo generation. Use fictional data and keep the servers on loopback. No cloud credentials are required for the demo.

For live local Bedrock generation, set `DEMO_AI=false`, `AWS_REGION` and `BEDROCK_MODEL_ID`, and use the AWS SDK credential chain. Model access and inference charges apply. See [.env.example](.env.example); environment files are not loaded automatically.

## Deployment options

The React targets use Terraform and the same deployment runner. Each target has separate state, identities and records; selecting another target does not migrate data.

| Target  | Hosting and records                                              | Identity | AI                   | Guide                                   |
| ------- | ---------------------------------------------------------------- | -------- | -------------------- | --------------------------------------- |
| `combo` | Azure Free Static Web Apps, Flex Functions, private Blob Storage | Entra    | AWS Bedrock          | [Azure + AWS](docs/deployment/combo.md) |
| `aws`   | CloudFront/S3, Lambda, DynamoDB                                  | Cognito  | AWS Bedrock          | [AWS](docs/deployment/aws.md)           |
| `azure` | Azure Free Static Web Apps, Flex Functions, private Blob Storage | Entra    | Foundry prompt agent | [Azure](docs/deployment/azure.md)       |

The default combo configuration uses Azure **East US 2** and **Claude Haiku 4.5** through Bedrock's EU inference profile from **eu-west-2**. See [validation status](docs/validation.md) for completed checks and outstanding live acceptance tests.

Start with the [deployment guide](docs/deployment/overview.md). Do not overwrite an existing `deployment.json` or apply a new installation over existing resources.

For Blazor, use the separate [fully Azure-hosted Foundry deployment](docs/deployment/blazor-foundry.md), or the [Azure + Bedrock deployment](docs/deployment/blazor-azure.md). These have their own Terraform roots and publication commands under `blazor/infra`.

The combo example is [infra/environments/combo.dev.example.json](infra/environments/combo.dev.example.json). If your existing combo installation's local configuration or state is missing, use the [code publication recovery procedure](docs/deployment/overview.md#missing-configuration-on-an-existing-combo-installation) to deploy updates to its current Azure resources.

## Documentation

Start with the [documentation index](docs/README.md) for the [user guide](docs/user-guide.md), [C4 architecture](docs/architecture.md), [Blazor setup](docs/deployment/blazor.md), [operations](docs/operations/observability.md) and [privacy guidance](docs/privacy/README.md).

## Development checks

```sh
npm test                  # application, adapters and deployment configuration
npm run build             # production frontend
npm run infra:check       # all Terraform targets with mock providers; package checks
npm run check             # tests, frontend build and infrastructure/package checks
npx playwright install chromium
npm run test:e2e          # isolated browser workflow and authentication simulations
npm run format:check
```

Browser tests use fictional data and demo AI. Stop development servers on ports 3001 and 5173 before running them. CI also runs the production dependency audit; local mock tests do not deploy resources or prove account-specific cloud access.

## Repository map

| Directory | Purpose                                                                         |
| --------- | ------------------------------------------------------------------------------- |
| `src/`    | UI, browser authentication, document extraction and DOCX output                 |
| `server/` | Shared validation, application routes, Bedrock generator and AWS/local adapters |
| `infra/`  | Deployment runner, configuration, three Terraform targets and publishing        |
| `tests/`  | Application, security, document and browser tests                               |
| `blazor/` | Blazor WebAssembly client, local host and Azure deployment                      |
| `docs/`   | Architecture, user guides, operations, privacy and deployment                   |
