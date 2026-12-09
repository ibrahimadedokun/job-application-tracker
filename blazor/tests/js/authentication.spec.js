import { test, expect } from "@playwright/test";
import { checkSessionRenewal } from "../../../tests/session-renewal.js";

const tenant = "11111111-1111-4111-8111-111111111111";
const clientId = "22222222-2222-4222-8222-222222222222";
const authority = `https://login.microsoftonline.com/${tenant}/v2.0`;
const scope = `openid profile email api://${clientId}/access_as_user`;
const tokenEndpoint = `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`;

async function identityRoutes(page) {
  await page.route("**/config.json", (route) =>
    route.fulfill({
      json: {
        local: false,
        provider: "azure",
        apiUrl: "",
        authority,
        clientId,
        scope,
      },
    }),
  );
  await page.route("https://login.microsoftonline.com/**", (route) => {
    if (route.request().url().includes("/.well-known/openid-configuration")) {
      return route.fulfill({
        headers: { "access-control-allow-origin": "*" },
        json: {
          issuer: authority,
          authorization_endpoint: `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/authorize`,
          token_endpoint: tokenEndpoint,
          end_session_endpoint: `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/logout`,
          jwks_uri: `https://login.microsoftonline.com/${tenant}/discovery/v2.0/keys`,
        },
      });
    }
    return route.fulfill({
      contentType: "text/html",
      body: "Mock Microsoft sign-in/sign-out",
    });
  });
}

test("Entra sign-in requests the delegated API scope and PKCE", async ({
  page,
}) => {
  await identityRoutes(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Sign in securely" }).click();
  await expect(page).toHaveURL(/login\.microsoftonline\.com\/.*\/authorize\?/);
  const parameters = new URL(page.url()).searchParams;
  expect(parameters.get("scope")).toBe(`${scope} offline_access`);
  expect(parameters.get("code_challenge_method")).toBe("S256");
  expect(parameters.get("code_challenge")).toBeTruthy();
  expect(parameters.get("redirect_uri")).toBe("http://127.0.0.1:5080/");
});

test("Entra sessions renew while active and expire 20 minutes after the last interaction", async ({
  page,
}) => {
  await identityRoutes(page);
  await checkSessionRenewal(page, expect, {
    authority,
    clientId,
    scope,
    tokenEndpoint,
  });
});

test("signed-in sessions send bearer tokens and use Entra sign-out", async ({
  page,
}) => {
  await identityRoutes(page);
  let authorization;
  await page.route("**/api/jobs", (route) => {
    authorization = route.request().headers().authorization;
    return route.fulfill({ json: [] });
  });
  await page.addInitScript(
    ({ authority, clientId, scope }) =>
      sessionStorage.setItem(
        `oidc.user:${authority}:${clientId}`,
        JSON.stringify({
          access_token: "fictional-azure-access-token",
          token_type: "Bearer",
          scope,
          profile: { sub: "fictional-user" },
          expires_at: Math.floor(Date.now() / 1000) + 300,
        }),
      ),
    { authority, clientId, scope },
  );
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Your next chapter, organised." }),
  ).toBeVisible();
  expect(authorization).toBe("Bearer fictional-azure-access-token");
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/login\.microsoftonline\.com\/.*\/logout\?/);
  expect(new URL(page.url()).searchParams.get("post_logout_redirect_uri")).toBe(
    "http://127.0.0.1:5080/",
  );
});

test("public sign-up uses the external tenant and preserves directory sign-in", async ({
  page,
}) => {
  await identityRoutes(page);
  const host = "https://folio-customers.ciamlogin.com";
  const externalTenant = "33333333-3333-4333-8333-333333333333";
  const externalClient = "44444444-4444-4444-8444-444444444444";
  const externalAuthority = `${host}/${externalTenant}/v2.0`;
  const externalScope = `openid profile email api://${externalClient}/access_as_user`;
  await page.route("**/config.json", (route) =>
    route.fulfill({
      json: {
        local: false,
        provider: "azure",
        apiUrl: "",
        authority,
        clientId,
        scope,
        externalIdentity: {
          authority: externalAuthority,
          clientId: externalClient,
          scope: externalScope,
        },
      },
    }),
  );
  await page.route(`${host}/**`, (route) => {
    if (route.request().url().includes("/.well-known/openid-configuration"))
      return route.fulfill({
        headers: { "access-control-allow-origin": "*" },
        json: {
          issuer: externalAuthority,
          authorization_endpoint: `${host}/${externalTenant}/oauth2/v2.0/authorize`,
        },
      });
    return route.fulfill({ body: "Mock public sign-up" });
  });
  await page.goto("/");
  await page
    .getByRole("button", { name: "Sign in or create an account" })
    .click();
  await expect(page).toHaveURL(
    /folio-customers\.ciamlogin\.com\/.*\/authorize\?/,
  );
  const parameters = new URL(page.url()).searchParams;
  expect(parameters.get("client_id")).toBe(externalClient);
  expect(parameters.get("scope")).toBe(`${externalScope} offline_access`);
  expect(parameters.get("code_challenge_method")).toBe("S256");

  await page.goto("/");
  await page
    .getByRole("button", { name: "Sign in with an existing directory account" })
    .click();
  await expect(page).toHaveURL(/login\.microsoftonline\.com\/.*\/authorize\?/);
  expect(new URL(page.url()).searchParams.get("client_id")).toBe(clientId);
});
