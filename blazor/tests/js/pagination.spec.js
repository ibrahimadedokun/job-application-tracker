import { test, expect } from "@playwright/test";

test("applications paginate, filter, search and recover after deletion", async ({
  page,
}) => {
  let jobs = Array.from({ length: 21 }, (_, index) => ({
    id: `pagination-${index}`,
    company: `Company ${index + 1}`,
    role: `Role ${index + 1}`,
    location: "London",
    status: index % 2 ? "Saved" : "Applied",
    updatedAt: new Date(Date.UTC(2026, 0, 31 - index)).toISOString(),
    description: "",
    notes: "",
    history: [],
    versions: [],
  }));
  await page.route("**/config.json", (route) =>
    route.fulfill({ json: { local: true, demo: true } }),
  );
  await page.route("**/api/jobs", (route) => route.fulfill({ json: jobs }));
  await page.route("**/api/jobs/pagination-*", async (route) => {
    const id = route.request().url().split("/").pop();
    if (route.request().method() === "PATCH") {
      jobs = jobs.map((job) =>
        job.id === id ? { ...job, ...route.request().postDataJSON() } : job,
      );
      return route.fulfill({ json: jobs.find((job) => job.id === id) });
    }
    expect(route.request().method()).toBe("DELETE");
    jobs = jobs.filter((job) => job.id !== id);
    await route.fulfill({ status: 204 });
  });
  await page.goto("/");
  const rows = page.locator("tbody tr");
  const pagination = page.getByRole("navigation", {
    name: "Application pagination",
  });
  const next = pagination.getByRole("button", { name: "Next", exact: true });
  const previous = pagination.getByRole("button", {
    name: "Previous",
    exact: true,
  });
  await expect(rows).toHaveCount(10);
  await expect(previous).toBeDisabled();
  await expect(page.locator(".table-footer").getByRole("status")).toHaveText(
    "Showing 1–10 of 21 applications",
  );
  await next.click();
  await expect(rows.first()).toContainText("Role 11");
  await next.click();
  await expect(rows).toHaveCount(1);
  await expect(next).toBeDisabled();

  await page.getByRole("button", { name: "Applied", exact: true }).click();
  await expect(page.locator(".table-footer").getByRole("status")).toHaveText(
    "Showing 1–10 of 11 applications",
  );
  await expect(previous).toBeDisabled();
  await next.click();
  await page.getByRole("button", { name: "Role 21", exact: true }).click();
  await page
    .getByRole("dialog")
    .getByLabel("Application stage")
    .selectOption("Saved");
  await expect(
    page.getByRole("dialog").getByLabel("Application stage"),
  ).toHaveValue("Saved");
  await expect(
    page.getByText("Application saved", { exact: true }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(page.locator(".table-footer").getByRole("status")).toHaveText(
    "Showing 1–10 of 10 applications",
  );
  await expect(next).toBeDisabled();
  await page
    .getByRole("textbox", { name: "Search applications" })
    .fill("Company 1");
  await expect(rows).toHaveCount(6);
  await expect(pagination).toContainText("Page 1 of 1");
  await page
    .getByRole("textbox", { name: "Search applications" })
    .fill("no matches");
  await expect(rows).toHaveCount(0);
  await expect(page.locator(".table-footer").getByRole("status")).toHaveText(
    "Showing 0–0 of 0 applications",
  );
  await expect(next).toBeDisabled();

  await page.getByRole("textbox", { name: "Search applications" }).fill("");
  await page
    .getByRole("button", { name: "All applications", exact: true })
    .click();
  await next.click();
  await next.click();
  await page.getByRole("button", { name: "Role 21", exact: true }).click();
  await page
    .getByRole("button", { name: "Delete application & documents" })
    .click();
  await page.getByRole("button", { name: "Confirm deletion" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(rows).toHaveCount(10);
  await expect(pagination).toContainText("Page 2 of 2");
  await expect(page.locator(".table-footer").getByRole("status")).toHaveText(
    "Showing 11–20 of 20 applications",
  );

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(previous).toBeVisible();
  await previous.click();
  await expect(pagination).toContainText("Page 1 of 2");
  await expect(next).toBeEnabled();
  expect(
    await page
      .locator("html")
      .evaluate((element) => element.scrollWidth <= innerWidth),
  ).toBe(true);
  await expect(page.locator(".row-title").first()).toHaveCSS(
    "font-size",
    "13px",
  );
});
