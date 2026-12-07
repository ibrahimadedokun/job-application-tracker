# Onboard people to Folio

Each deployed installation issues or accepts its own identities. A first sign-in opens an empty workspace. People can set a display name and optional career headline in **Profile**. They can use Folio without filling in either field. There is no public profile directory.

## AWS with React and Cognito

1. Provision a staging deployment using the [AWS guide](aws.md). Verify that the Cognito domain and allowed callback/logout origins match the final HTTPS site. Use a separate production installation with its own state and account configuration.
2. Configure a branded sending domain and verified email delivery suitable for the expected traffic. Check spam placement, verification codes, password recovery, and MFA. The Cognito pool enables verified-email self-registration and supports authenticator-app MFA.
3. Publish the operator's notice and set `privacy_url` in the deployment configuration. Link people to the Folio site. Choose **Sign in or create an account**, then **Sign up** on the Cognito page. The identity provider handles credentials.
4. Register two testers with different email addresses. Create a profile and an application as each user. Confirm that signing in as the other user shows only their own data and that a direct API request for a known foreign application ID receives 404.
5. Review and test signup-abuse controls, MFA expectations, account recovery, per-user model usage limits, and a response for spikes in inference traffic. Current API Gateway throttles and optional budget alerts are shared. They cannot enforce a budget per user.

## Azure, combo and Blazor with Microsoft Entra

These templates trust one tenant. For an invitation-based launch, invite each person as a B2B guest in that tenant, then have them redeem the invitation using the account you invited. Assign the enterprise application when assignment is required by tenant policy. Review Conditional Access, external collaboration policy, consent requirements for `access_as_user`, guest lifecycle, recovery and access reviews. Users open Folio and choose **Sign in securely** using the invited account.

Run the same two-user isolation tests as for AWS, plus wrong-tenant, wrong-audience, expired-token and missing-scope checks. For Blazor, make sure the Entra app and Function endpoint belong to the same installation. Blazor can also be pointed at a compatible existing API through its host, with the API configured to permit that origin.

Open registration for arbitrary visitors on an Azure-backed deployment requires a separately designed consumer identity flow, token validation, account recovery and an owner-migration strategy. Changing the issuer or owner identifier can strand existing records. Treat self-registration on Cognito and managed invitations on Entra as separate launch paths.

## Rollout

Start with two fictional users, then run a small pilot. Check that the public privacy notice is visible before sign-in and on the Profile screen, that signed-in users can access support, and that identity and application records can be located for a verified rights request. Complete the [launch gates](../validation.md) before widening access.
