# Onboard people to Folio

Each deployed installation issues or accepts its own identities. A first sign-in opens an empty workspace. People can set a display name and optional career headline in **Profile**. They can use Folio without filling in either field. There is no public profile directory.

## AWS with React and Cognito

1. Provision a staging deployment using the [AWS guide](aws.md). Verify that the Cognito domain and allowed callback/logout origins match the final HTTPS site. Use a separate production installation with its own state and account configuration.
2. Configure a branded sending domain and verified email delivery suitable for the expected traffic. Check spam placement, verification codes, password recovery, and MFA. The Cognito pool enables verified-email self-registration and supports authenticator-app MFA.
3. Publish the operator's notice and set `privacy_url` in the deployment configuration. Link people to the Folio site. Choose **Sign in or create an account**, then **Sign up** on the Cognito page. The identity provider handles credentials.
4. Register two testers with different email addresses. Create a profile and an application as each user. Confirm that signing in as the other user shows only their own data and that a direct API request for a known foreign application ID receives 404.
5. Review and test signup-abuse controls, MFA expectations, account recovery, per-user model usage limits, and a response for spikes in inference traffic. Current API Gateway throttles and optional budget alerts are shared. They cannot enforce a budget per user.

## Azure, combo and Blazor with Microsoft Entra

By default these templates trust one tenant. For an invitation-based launch, invite each person as a B2B guest in that tenant, then have them redeem the invitation using the account you invited. Assign the enterprise application when assignment is required by tenant policy. Review Conditional Access, external collaboration policy, consent requirements for `access_as_user`, guest lifecycle, recovery and access reviews. Users open Folio and choose **Sign in securely** using the invited account.

Run the same two-user isolation tests as for AWS, plus wrong-tenant, wrong-audience, expired-token and missing-scope checks. For Blazor, make sure the Entra app and Function endpoint belong to the same installation. Blazor can also be pointed at a compatible existing API through its host, with the API configured to permit that origin.

Blazor Foundry can also accept [public sign-up through a separate Entra External ID tenant](#public-sign-up-for-blazor-foundry). The two identity routes use separate workspace IDs and can run side by side.

## Rollout

Start with two fictional users, then run a small pilot. Check that the public privacy notice is visible before sign-in and on the Profile screen, that signed-in users can access support, and that identity and application records can be located for a verified rights request. Complete the [launch gates](../validation.md) before widening access.

## Public sign-up for Blazor Foundry

Use an [Entra External ID external tenant](https://learn.microsoft.com/en-us/entra/external-id/customers/overview-customers-ciam)
for public OAuth/OpenID Connect sign-up. Add Google for users with a Google
account and email one-time passcode as a fallback. Folio uses the Microsoft-hosted
sign-up flow and authorization code with PKCE.

1. Create or select an **external** tenant in the Microsoft Entra admin center.
   In that tenant, create a Folio app registration. Register the exact deployed
   Folio origin followed by `/` as a **Single-page application** redirect URI.
   Keep the OAuth implicit grant boxes clear.
2. In **Expose an API**, use `api://<external-app-client-id>` and expose a delegated
   `access_as_user` scope. Set `api.requestedAccessTokenVersion` to `2` in the
   application manifest. Configure API permission and consent for the SPA to use
   that scope in the external tenant. Folio uses the same application ID for the
   SPA, access token audience and authorized client.
3. Create a [sign-up and sign-in user flow](https://learn.microsoft.com/en-us/entra/external-id/customers/how-to-user-flow-sign-up-sign-in-customers)
   with **Email one-time passcode** and associate the Folio application with it.
   To add [Google federation](https://learn.microsoft.com/en-us/entra/external-id/customers/how-to-google-federation-customers),
   use Entra's Google callback URL in the Google OAuth client, save the Google
   client credentials in the Entra admin center, and select Google in the
   user flow. Complete Google's consent screen and publishing steps for the
   intended audience. No Google client secret belongs in Folio.
4. Set the `external_identity` object in the existing Foundry Terraform variables
   to the external tenant's `<tenant-name>.ciamlogin.com` host, directory tenant ID
   and application client ID. Review the plan in the existing state and apply.
   Update the release metadata with the resulting `deployment` output, including
   `runtime_config.externalIdentity`, and publish the paired web and API builds.
   Use matching settings in both artifacts.
5. In a private browser window, use **Sign in or create an account** with a fresh
   Google account and with a different email using a code. Verify both can create
   an application but cannot see each other's records. Confirm an existing user
   can still select **Sign in with an existing directory account** and see their
   existing records. Also verify sign-out and sign-in again.

Folio keys workspaces by the verified tenant ID and object ID. An existing user
who signs up through the external tenant gets a separate workspace even if they
use the same email. Use the existing directory button for access to an existing
workspace. Before public onboarding, publish the privacy notice for this
installation and verify your chosen external-tenant account closure process.
