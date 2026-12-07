export async function checkSessionRenewal(
  page,
  expect,
  { authority, clientId, scope, tokenEndpoint },
) {
  await page.clock.install();
  const userKey = `oidc.user:${authority}:${clientId}`;
  await page.addInitScript(
    ({ userKey, scope }) => {
      if (sessionStorage.getItem("session-seeded")) return;
      sessionStorage.setItem("session-seeded", "true");
      sessionStorage.setItem(
        userKey,
        JSON.stringify({
          access_token: "original-access-token",
          refresh_token: "original-refresh-token",
          token_type: "Bearer",
          scope,
          profile: { sub: "fictional-user" },
          expires_at: Math.floor(Date.now() / 1000) + 3600,
        }),
      );
    },
    { userKey, scope },
  );
  const grants = [];
  await page.route(tokenEndpoint, (route) => {
    grants.push(new URLSearchParams(route.request().postData()));
    return route.fulfill({
      headers: { "access-control-allow-origin": "*" },
      json: {
        access_token: "renewed-access-token",
        refresh_token: "renewed-refresh-token",
        token_type: "Bearer",
        expires_in: 3600,
      },
    });
  });
  await page.route("**/api/jobs", (route) => route.fulfill({ json: [] }));
  await page.route("**/api/profile", (route) => route.fulfill({ json: null }));
  await page.route("**/api/export", (route) => route.fulfill({ json: {} }));
  await page.goto("/");
  const signOut = page.getByRole("button", { name: "Sign out" });
  await expect(signOut).toBeVisible();
  for (let i = 0; i < 4; i++) {
    await page.clock.fastForward("16:00");
    await expect(signOut).toBeVisible();
    await page.keyboard.press("Shift");
  }
  const exportRequest = page.waitForRequest((request) =>
    request.url().endsWith("/api/export"),
  );
  await page.getByRole("button", { name: "Export my data" }).click();
  expect((await exportRequest).headers().authorization).toBe(
    "Bearer renewed-access-token",
  );
  expect(grants).toHaveLength(1);
  expect(grants[0].get("grant_type")).toBe("refresh_token");
  expect(grants[0].get("refresh_token")).toBe("original-refresh-token");

  await page.clock.fastForward("19:00");
  await page.reload();
  await expect(signOut).toBeVisible();
  await page.clock.fastForward("01:00");
  await expect(
    page.getByRole("button", { name: "Sign in securely" }),
  ).toBeEnabled();
  expect(
    await page.evaluate((key) => sessionStorage.getItem(key), userKey),
  ).toBeNull();
  expect(grants).toHaveLength(1);
}
