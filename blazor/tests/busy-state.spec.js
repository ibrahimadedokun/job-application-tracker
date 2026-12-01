import { test, expect } from "@playwright/test";

test("a form opened during an export becomes usable when the export finishes", async ({
  page,
}) => {
  let finishExport;
  const exportGate = new Promise((resolve) => {
    finishExport = resolve;
  });
  await page.route("**/config.json", (route) =>
    route.fulfill({ json: { local: true, demo: true } }),
  );
  await page.route("**/api/jobs", (route) => route.fulfill({ json: [] }));
  await page.route("**/api/export", async (route) => {
    await exportGate;
    await route.fulfill({
      json: { exportedAt: new Date().toISOString(), applications: [] },
    });
  });
  await page.goto("/");
  const exportButton = page.getByRole("button", { name: "Export my data" });
  await exportButton.click();
  await expect(exportButton).toBeDisabled();
  await page
    .getByRole("button", { name: "Add application", exact: true })
    .click();
  const save = page
    .getByRole("dialog")
    .getByRole("button", { name: "Save application" });
  await expect(save).toBeDisabled();
  const downloaded = page.waitForEvent("download");
  finishExport();
  await downloaded;
  await expect(save).toBeEnabled();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toBeHidden();
});
