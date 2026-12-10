import { test, expect } from "@playwright/test";

const role = "Lead" + "Accessibility".repeat(10);
const company = "Example".repeat(14);
const identity = {
  authority:
    "https://login.microsoftonline.com/11111111-1111-4111-8111-111111111111/v2.0",
  clientId: "22222222-2222-4222-8222-222222222222",
  scope:
    "openid profile email api://22222222-2222-4222-8222-222222222222/access_as_user",
};
const viewports = [
  { width: 320, height: 568 },
  { width: 390, height: 844 },
  { width: 430, height: 932 },
  { width: 844, height: 390 },
];

for (const viewport of viewports) {
  test(`workspace and dialogs fit ${viewport.width} × ${viewport.height}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await page.route("**/config.json", (route) =>
      route.fulfill({ json: { ...identity, local: false, provider: "azure" } }),
    );
    await page.addInitScript(({ authority, clientId, scope }) => {
      sessionStorage.setItem(
        `oidc.user:${authority}:${clientId}`,
        JSON.stringify({
          access_token: "mobile-layout-fixture",
          token_type: "Bearer",
          scope,
          profile: { sub: "mobile-fixture" },
          expires_at: Math.floor(Date.now() / 1000) + 3600,
        }),
      );
    }, identity);
    const now = new Date().toISOString();
    await page.route("**/api/jobs", (route) =>
      route.fulfill({
        json: [
          {
            id: "mobile-fixture",
            company,
            role,
            location: "Remote international team",
            status: "Interview",
            createdAt: now,
            updatedAt: now,
            versions: [
              { id: "version", createdAt: now, cv: "LongText".repeat(45) },
            ],
          },
        ],
      }),
    );
    await page.route("**/api/billing", (route) =>
      route.fulfill({
        json: {
          enabled: true,
          checkoutEnabled: true,
          canPurchase: true,
          plan: "Free",
          remaining: 2,
          locale: "en-GB",
          currency: "GBP",
          plans: [
            {
              id: "plus",
              name: "Plus",
              billing: "month",
              priceMinor: 1500,
              tailoringRuns: 30,
            },
          ],
        },
      }),
    );
    await page.goto("/");
    await expect(
      page.getByRole("button", { name: role, exact: true }),
    ).toBeVisible();
    await expectNoPageOverflow(page);
    const signOut = page.getByRole("button", { name: "Sign out" });
    await expect(signOut).toBeInViewport();
    const breadcrumb = await page
      .locator(".topbar > div")
      .first()
      .boundingBox();
    const signOutBox = await signOut.boundingBox();
    expect(breadcrumb.x + breadcrumb.width).toBeLessThanOrEqual(signOutBox.x);

    await page
      .getByRole("button", { name: "Add application", exact: true })
      .click();
    const dialog = page.getByRole("dialog");
    await expectNoDialogOverflow(dialog, viewport);
    await dialog
      .getByRole("button", { name: "Save application" })
      .scrollIntoViewIfNeeded();
    await expect(
      dialog.getByRole("button", { name: "Save application" }),
    ).toBeInViewport();
    await page.keyboard.press("Escape");

    await page.getByRole("button", { name: role, exact: true }).click();
    await expectNoDialogOverflow(dialog, viewport);
    await dialog
      .getByRole("button", { name: "Tailor documents", exact: true })
      .click();
    await expect(dialog.getByLabel("Upload CV")).toBeVisible();
    await expectNoDialogOverflow(dialog, viewport);
    await dialog
      .getByRole("button", { name: "Versions (1)", exact: true })
      .click();
    await expect(dialog.locator(".document-preview").first()).toBeVisible();
    await expectNoDialogOverflow(dialog, viewport);
    await page.keyboard.press("Escape");

    await page.getByRole("button", { name: "Documents", exact: true }).click();
    await expect(page.locator(".document-card")).toBeVisible();
    await expectNoPageOverflow(page);
    await page.getByRole("button", { name: "Billing", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Choose Plus" }),
    ).toBeVisible();
    await expectNoPageOverflow(page);
  });
}

async function expectNoPageOverflow(page) {
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth <=
        document.documentElement.clientWidth,
    ),
  ).toBe(true);
}

async function expectNoDialogOverflow(dialog, viewport) {
  await expect(dialog).toBeVisible();
  const { x, y, width, height } = await dialog.boundingBox();
  expect(x).toBeGreaterThanOrEqual(0);
  expect(y).toBeGreaterThanOrEqual(0);
  expect(x + width).toBeLessThanOrEqual(viewport.width + 1);
  expect(y + height).toBeLessThanOrEqual(viewport.height + 1);
  expect(
    await dialog.evaluate(
      (element) => element.scrollWidth <= element.clientWidth + 1,
    ),
  ).toBe(true);
}
