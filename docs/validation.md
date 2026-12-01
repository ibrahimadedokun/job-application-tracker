# Validation and public launch gates

Local checks exercise application logic, browser workflows and deployment artifacts. The new release requires staging acceptance on the actual target, with its production-like identity and privacy settings.

## Repository checks

| Check                                           | Command                                                                                      | Coverage                                                                                                                                                                |
| ----------------------------------------------- | -------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Shared API, React build and root infrastructure | `npm run check`                                                                              | Cross-user application and profile isolation, export, consent, conditional writes, shared telemetry, three Terraform roots with mock providers, and deployment packages |
| React browser                                   | `npm run test:e2e`                                                                           | Application tracking, file extraction, draft generation, downloads, pagination, session expiry and profile save/export/removal                                          |
| Blazor browser                                  | Run `npm test` in `blazor`                                                                   | Equivalent workflows on the development host                                                                                                                            |
| Blazor published host                           | Run `npm run publish` then `npm run test:published` in `blazor`                              | Equivalent workflows on the published .NET host and WASM client                                                                                                         |
| Blazor Azure                                    | Run `npm run azure:check` in `blazor`                                                        | Locked Terraform providers and mock plans, test JWTs and federation, and stubbed publisher behavior                                                                     |
| Blazor Azure artifact                           | Run `npm run azure:package -- --outputs PATH` then `node infra/azure/verify.mjs` in `blazor` | Self-contained Function package, shared profile route, WASM assets and static hosting policy                                                                            |
| Style and dependency audit                      | `npm run format:check` and `npm audit --omit=dev --audit-level=high`                         | Repository formatting and known dependency advisories                                                                                                                   |

The 1 December 2026 run passed 37 shared tests, six React browser tests, eight Blazor browser tests on the development host, and eight on the published host. Mocked Terraform validation and package checks passed for AWS, Azure, combo and Blazor Azure. The standalone Blazor Azure package passed with fictional runtime configuration.

Browser tests use fictional data and demo generation. CI runs the React validation and published Blazor browser checks on pull requests and pushes to `main`.

## Earlier live observations

The 17–19 November 2026 combo verification exercised frontend configuration, anonymous API rejection and configured-origin CORS. Claude Haiku 4.5 returned valid fictional drafts from operator credentials. Those runs preceded the profile and observability changes. The deployed Function's own inference credentials, full authenticated workflows and the other deployment targets were outside the recorded live scope.

## Remaining acceptance checks

Before allowing public visitors or real documents, record an owner, evidence and a decision for each item.

| Gate                                            | Evidence needed                                                                                                                                                                                                                         |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Select the launch target and identity flow      | Staging and production are distinct. Cognito signup/recovery or Entra guest invitation works end to end. Verify email delivery, consent, sign-out, expiry, MFA policy and account recovery.                                             |
| Verify two-user isolation and rights controls   | Test profiles, application CRUD, export and deletion with two fictional accounts. Query a known foreign record and confirm no data is exposed. Rehearse verified closure, identity revocation, audit and recovery-copy expiry.          |
| Exercise live generation and denial paths       | Run a consented fictional request through the deployed runtime identity. Confirm invalid output, stale revisions and provider failures save no version. Verify regions, model quotas and the behavior of retries.                       |
| Set the service limits                          | Decide eligibility, acceptable-use rules, per-user and shared generation limits, support and escalation. Test abuse prevention, cost alerts and an operational way to pause generation or signup. Budget alerts are notifications.      |
| Verify logs, metrics, traces and alert delivery | Confirm real signals arrive in the configured cloud sink and correlate the request with storage and model operations. Confirm no confidential content is present and alerts reach an operator.                                          |
| Approve and publish the legal information       | Name the controller and support contact, record lawful bases and processor/transfer decisions, agree retention and incident response, and publish the operator notice. Check that both clients show it before sign-in and from Profile. |
| Check accessibility and recovery                | Test keyboard-only and screen-reader navigation, zoom, contrast and mobile use. Run a controlled backup restore and verify previously erased data stays inaccessible.                                                                   |
| Verify release and rollback                     | Use a production-like preview with fictional data. Verify the database changes, credential bindings, config URL, dependencies and rollback steps. Record the operator authorized to make the site public.                               |

Start with the [deployment guide](deployment/overview.md), [onboarding](deployment/onboarding.md), [privacy controls](privacy/README.md) and [observability runbook](operations/observability.md). For target-specific tests, see the [combo smoke procedure](deployment/combo.md#verification-and-troubleshooting) or [Blazor Azure verification](deployment/blazor-azure.md#live-verification).
