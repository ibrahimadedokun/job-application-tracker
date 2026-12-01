import { expect, test } from "@playwright/test";

test("personalises the workspace, exports profile details and removes them", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Profile", exact: true }).click();
  await page.getByLabel("Display name").fill("Fictional Applicant");
  await page.getByLabel("Career headline").fill("Software engineer");
  await page.getByRole("button", { name: "Save profile" }).click();
  await expect(page.getByText("Profile saved", { exact: true })).toBeVisible();

  await page.reload();
  await page.getByRole("button", { name: "Profile", exact: true }).click();
  await expect(page.getByLabel("Display name")).toHaveValue(
    "Fictional Applicant",
  );
  const settings = page.getByRole("region", { name: "Profile settings" });
  const downloaded = page.waitForEvent("download");
  await settings.getByRole("button", { name: "Export my data" }).click();
  const chunks = [];
  for await (const chunk of await (await downloaded).createReadStream())
    chunks.push(chunk);
  const { profile } = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  expect(profile).toEqual({
    displayName: "Fictional Applicant",
    headline: "Software engineer",
  });

  await settings
    .getByRole("button", { name: "Remove profile details" })
    .click();
  await expect(page.getByLabel("Display name")).toHaveValue("");
});
