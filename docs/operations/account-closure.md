# Account closure and erasure

The shared API applies the same rules to React and Blazor. Closure is opt-in per deployment and uses a separate, protected ledger. Local demo deployments leave it disabled. Enabling the ledger adds a strongly consistent lookup to authenticated workspace requests.

## Closure options

| Option                   | Trigger and outcome                                                                                                                                                                                                                                                                                                                                             |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Self-service             | In **Profile**, export anything you want to keep. In **Delete account**, sign in again if prompted, return to **Profile**, type `DELETE` and submit. The API requires a signed recent authentication time for the same identity and accepts the request with HTTP 202. Active workspace access ends immediately.                                                |
| Verified support request | Verify the person and installation using the [rights request procedure](../privacy/README.md). Record the case in the restricted support system, then queue the verified owner using the operator CLI.                                                                                                                                                          |
| Inactivity               | Set a retention rule, for example six UTC calendar months followed by a 30-day grace period. Warn the user before counting the grace period. Returning to the authenticated workspace cancels a warning before closure starts. Newly enabled installations observe activity going forward. Backfill existing users only when a reliable timestamp is available. |

A legal hold pauses a queued closure or warning. Set a hold before erasure starts. The worker waits at least three minutes after blocking access, longer than the maximum configured API invocation, before starting destructive work. Keep the waiting period longer than the maximum runtime of any additional writers. The worker revokes the deployment identity, deletes applications (including saved document text) and profile details, sends a completion notification, and retains a pseudonymous tombstone. A partial failure stays queued and retries. Pending operations retain the minimum owner identifier needed to complete them.

## Configure storage and identity

1. Provision the independent ledger and protect it from replacement and accidental deletion. Use a separate DynamoDB table with string keys `pk` and `sk` in the deployment's region, or a private container named `account-ledger` in a separate Azure Storage account. Keep an independent recovery policy for the ledger. Treat hashed owner keys and operational records as personal data and restrict access.
2. In React deployment configuration, set the top-level `account_ledger` to the table name or HTTPS Blob account origin. In the independent Blazor Azure root, set the equivalent Terraform variable. API permissions on AWS are read/write on ledger items. On Azure grant the Function's assigned identity Blob data access scoped to the ledger container. Leave the API's existing permissions on workspace storage in place.
3. Run the worker with a dedicated operator identity. It needs to scan/read/write the ledger and list/delete application and profile data. AWS also needs `cognito-idp:ListUsers` and `cognito-idp:AdminDeleteUser` scoped to the selected pool and AWS CLI v2 on the runner. Azure needs an identity in the selected tenant authorised to read and delete direct Folio app-role assignments in Microsoft Graph. Review Graph permission scope and separate this identity from the public API.
4. For Entra, require assignment to the Folio enterprise app and onboard with **direct** user assignments. The worker removes assignments from this Folio service principal only. It leaves the Microsoft account, tenant membership, other applications, and group memberships in place. Group-based Folio assignments can still admit sign-in, although the ledger blocks workspace access. Verify the signed ID-token `auth_time` after fresh sign-in in staging. If the provider cannot issue proof, use verified support closure.
5. Configure a private HTTPS notifications endpoint as described below. Test it before enabling the ledger in a customer-facing environment. Install dependencies with `npm ci` and run the worker on a monitored scheduler with concurrency set to one per installation. An hourly schedule is a reasonable starting point. Alert on unsuccessful runs and rehearse fault recovery.

## Run the worker

Set runtime credentials through your runner's secret store. Do not include secrets in arguments or Git.

| Setting                                              | Meaning                                                                                                                                                                                                           |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ACCOUNT_BACKEND`                                    | `aws` or `azure` (for Azure, combo and independent Blazor Azure).                                                                                                                                                 |
| AWS settings                                         | `TABLE_NAME`, `ACCOUNT_LEDGER_TABLE`, `ACCOUNT_COGNITO_POOL_ID` and the normal AWS region and credential configuration.                                                                                           |
| Azure settings                                       | `AZURE_STORAGE_ACCOUNT_URL`, `ACCOUNT_LEDGER_URL`, `ACCOUNT_ENTRA_TENANT_ID` and `ACCOUNT_ENTRA_SERVICE_PRINCIPAL_ID` (enterprise application's object ID). `AZURE_STORAGE_CONTAINER` defaults to `applications`. |
| `ACCOUNT_OPERATIONS_URL`, `ACCOUNT_OPERATIONS_TOKEN` | Private HTTPS notification service URL and bearer secret. The API processes neither setting.                                                                                                                      |
| `ACCOUNT_INACTIVITY_MONTHS`                          | Defaults to `0` (off). Set to `6` after retention and notices are approved. Activity updates are coalesced to at most one write per day.                                                                          |
| `ACCOUNT_GRACE_DAYS`                                 | Defaults to `30`. The grace period begins after the warning is accepted.                                                                                                                                          |
| `ACCOUNT_RECOVERY_DAYS`                              | Set to your longest relevant recovery window. Defaults to `35` on AWS and `7` on Azure. Review snapshots outside the application storage.                                                                         |

From the repository root, the operator commands are:

```sh
node infra/accounts.mjs sweep
node infra/accounts.mjs request "$VERIFIED_OWNER"
node infra/accounts.mjs hold "$VERIFIED_OWNER" on
node infra/accounts.mjs hold "$VERIFIED_OWNER" off
node infra/accounts.mjs register "$VERIFIED_OWNER" 2026-01-31T12:00:00Z
node infra/accounts.mjs reconcile-restore
```

Use an audited restricted runner for operator commands. In AWS the owner is the Cognito subject. In Azure it is `tenantId:objectId`. Restrict shell history and execution logs that could record these arguments. Register applies only to users absent from the ledger and leaves known activity and tombstones intact.

## Notification service contract

Supply a private notification service connected to your approved email provider. It receives JSON POST requests with an `Idempotency-Key` of `operation:kind`. Verify the bearer token and retain a durable deduplication record. Return success only after durable acceptance. Avoid logging the payload and dispose of temporary verified contact data after delivery under the approved retention policy.

| Event                | Required action                                                                                                                                                                                                           |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `inactivity-warning` | Resolve and warn the verified recipient. Include the grace period and instructions to sign in to keep the account.                                                                                                        |
| `prepare-closure`    | Resolve and securely capture the verified recipient by operation ID before identity removal. A retry after identity removal must return the previous acknowledgement.                                                     |
| `closure-completed`  | Use the captured recipient. Confirm active erasure and include the recovery-copy expiry estimate, using the supplied UTC epoch millisecond timestamps. Handle permanent delivery failures through an operator escalation. |

The repository provides the scheduled worker and event client. The hosting schedule, notifications service, verified email source and monitored delivery are deployment integrations.

## Recovery and acceptance

Keep the site closed to reads and writes during a recovery. Restore workspace data separately from the current ledger, run `reconcile-restore` against the restored data and current ledger, then verify with a fictional erased owner before re-opening. Reconciliation removes active restored content by owner hash, including accounts that have entered erasure. Queued accounts remain blocked by the current ledger, and holds remain in force. Preserve the ledger across every supported restore window and test any eventual tombstone disposal against the backup policy.

In staging, exercise a confirmed request with each identity provider, an inactivity warning followed by a return, grace expiry, a held support request, a failed notification and retry, and restoration of a deleted fixture. Verify the app stops serving the workspace immediately, an interrupted sweep resumes, unrelated Entra access remains intact, and the backup expiry in the confirmation matches the deployed retention. See [launch gates](../validation.md).
