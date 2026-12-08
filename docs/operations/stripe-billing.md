# Stripe test billing

Billing is available in the local React and Blazor workspaces and in the two
Blazor Azure Functions packages. The React cloud deployment targets continue
to provide the public pricing page and currently have billing disabled.
Use a dedicated test environment and fictional account and document data.

## Connect a Stripe sandbox

1. In the Stripe sandbox, enable cards and the wallet options you want in
   Checkout. Apple Pay and Google Pay appear when Stripe and the customer's
   device or browser support them. Use Stripe's test card `4242 4242 4242 4242`
   with a future expiry and any valid-format security code.
2. Create a test customer portal configuration. Enable payment method
   updates, invoice history and subscription cancellation at the end of the
   paid billing period. Disable plan switching and pausing to match Folio's
   entitlement rules. Save the portal configuration ID beginning with `bpc_`.
3. Register a Stripe test webhook at the Function API origin followed by
   `/api/billing/webhook`. Select API version `2025-02-24.acacia` and subscribe
   to `checkout.session.completed`, `checkout.session.expired`,
   `invoice.paid`, `customer.subscription.updated` and
   `customer.subscription.deleted`. For local testing, forward these events
   with the Stripe CLI to `http://127.0.0.1:3001/api/billing/webhook` for React
   or port `3002` for Blazor. Use the signing secret printed by that listener.
4. Set the following Azure Function application settings on the test deployment,
   or export them in the local shell running the dev server. Store secrets
   through the deployment's secret configuration. An infrastructure apply
   can reconcile its managed application settings, so verify these settings
   after an apply. The code deployment does not create Stripe resources.

| Setting                       | Value                                                                                                                                                                    |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `STRIPE_SECRET_KEY`           | Sandbox secret key beginning with `sk_test_`, or a restricted `rk_test_` key with the required Checkout Session, Payment Intent, Subscription and Customer Portal access |
| `STRIPE_WEBHOOK_SECRET`       | Signing secret beginning with `whsec_`                                                                                                                                   |
| `STRIPE_PORTAL_CONFIGURATION` | Sandbox customer portal configuration ID                                                                                                                                 |
| `FOLIO_BILLING_ORIGIN`        | Folio browser origin used for Stripe returns. Use HTTPS on Azure, or the exact loopback origin used by the browser locally.                                              |
| `FOLIO_PARTNER_CODES`         | Optional JSON object mapping SHA-256 digests of single-use codes to `{"durationDays":90,"tailoringRuns":60}`                                                             |

The Blazor Foundry API enforces plan limits before Stripe is configured. The
Billing screen shows the account's plan and remaining allowance. Stripe checkout
and partner redemption are available after all four Stripe settings are present.
The server rejects live Stripe keys and live webhook events.

Set `ENTRA_BILLING_EXEMPT_OBJECT_ID` in the Foundry Function's application
settings to exempt a single workforce account from plan limits. Use the
user's Object ID from the workforce directory. For GitHub Actions deployments,
set the repository variable `FOLIO_BILLING_EXEMPT_OBJECT_ID` to pass the value
to the Function. An installation can also set
`release.billing_exempt_account_hash` in its release metadata to the SHA-256
hex digest of the lowercase `<workforce-tenant-id>:<object-id>` string, without
a trailing newline. The Function matches the verified tenant and object IDs,
so other workforce and External ID users remain subject to plan limits.

Free allowances begin with usage recorded by the billing service. Previously
saved drafts remain accessible and do not consume the new allowance.

## Configure plans and partner access

The server and public pricing page use
[the same plan catalog](../../public/pricing/plans.json). Change `priceMinor`
in currency minor units (1500 means £15.00), `tailoringRuns`, or
`durationDays` for passes and republish. Update a pass name alongside its
duration. Keep the plan IDs stable. The implementation creates Checkout
prices from the catalog and keeps the purchased terms for existing
subscriptions and open checkouts. A changed Free allowance applies
to existing free accounts against their total free-run usage.

For partner access, agree terms and invoice independently. Generate an
unguessable code, for example with `openssl rand -hex 24`, then compute the
SHA-256 digest of the code without a trailing newline. Put only the digest and
agreed term in `FOLIO_PARTNER_CODES`. Give each participant a different code.
The first account to claim a code owns it. Repeated submissions cannot
extend the term or reset the allowance. Removing a code from configuration
prevents new redemptions and preserves terms already granted.

Stripe stores payment information. Folio stores a pseudonymous account key,
Stripe customer and order identifiers, and usage counters in the private data
store to reconcile purchases. The account billing page shows the current
allowance and links to Stripe for invoices. Billing records and partner claims
are separate from workspace erasure. Set retention and refund procedures
before taking live payments. Refunding or disputing a test charge does not by
itself revoke that term.

## Verify on the test deployment

- Buy a pass, return to Billing, and verify the allowance, expiry and retained
  drafts. Cancel an open checkout and choose a different offer.
- Buy a weekly or monthly plan, verify the initial allowance, and use the
  customer portal to cancel renewal. The paid term remains usable.
- Exercise a successful renewal and a failed renewal using Stripe's test
  tooling. Only the paid term extends access and resets that plan's allowance.
- Confirm exhausted accounts can still track jobs and export documents.
  A confirmed generation failure releases its reserved run. An interrupted
  worker can leave a run reserved if it cannot determine the final outcome.
- Redeem a partner code, retry it, and verify a second account cannot use it.
- Confirm webhook deliveries succeed and replay a single event. The allowance
  must stay unchanged. Check cancellation and the card and wallet methods in
  the actual hosted checkout before expanding the test.
