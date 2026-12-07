import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";
import mammoth from "mammoth";

test("older tailored documents render escaped line breaks as paragraphs in preview and DOCX", async ({
  page,
}) => {
  const cv = String.raw`Alex Example\r\n\r\nExperience\nBuilt accessible JavaScript applications.`;
  const coverLetter = String.raw`Dear hiring team,\n\nI build accessible applications.\nKind regards, Alex.`;
  const original = String.raw`An original CV retaining literal \n notation and factual experience.`;
  await page.route("**/api/jobs", async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    await route.fulfill({
      json: [
        {
          id: "11111111-1111-4111-8111-111111111111",
          company: "Line Break Fixture",
          role: "Engineer",
          status: "Applied",
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          versions: [
            {
              id: "22222222-2222-4222-8222-222222222222",
              createdAt: new Date().toISOString(),
              cv,
              coverLetter,
              changes: [],
              missingKeywords: [],
              source: { cv: original, coverLetter: "" },
            },
          ],
        },
      ],
    });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Documents", exact: true }).click();
  await page
    .locator(".document-card")
    .filter({ hasText: "Line Break Fixture" })
    .click();
  const dialog = page.getByRole("dialog");
  const documents = dialog.locator(".document-preview pre");
  await expect(documents).toHaveCount(2);
  expect(await documents.nth(0).textContent()).toBe(
    "Alex Example\n\nExperience\nBuilt accessible JavaScript applications.",
  );
  expect(await documents.nth(1).textContent()).toBe(
    "Dear hiring team,\n\nI build accessible applications.\nKind regards, Alex.",
  );
  for (let index = 0; index < 2; index++) {
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      dialog.getByRole("button", { name: "Download DOCX" }).nth(index).click(),
    ]);
    const extracted = await mammoth.extractRawText({
      buffer: await readFile(await download.path()),
    });
    expect(extracted.value).not.toContain(String.raw`\n`);
    expect(extracted.value).not.toContain(String.raw`\r`);
    expect(extracted.value).toContain(
      index === 0 ? "Experience\n\nBuilt accessible" : "Dear hiring team,\n\n",
    );
  }
  await dialog.getByText("Original documents", { exact: true }).click();
  expect(await dialog.locator("details pre").first().textContent()).toBe(
    original,
  );
});

test("saved versions keep their originals and open from the documents library", async ({
  page,
  request,
}) => {
  const response = await request.post("/api/jobs", {
    data: {
      company: "Version Test Company",
      role: "Platform Engineer",
      status: "Applied",
      description:
        "Build reliable JavaScript services and accessible interfaces with collaborative engineers. Bring research, testing and delivery experience to the team.",
    },
  });
  expect(response.ok()).toBe(true);
  const job = await response.json();
  const originals = [
    "First original CV. Alex built accessible JavaScript interfaces with a multidisciplinary team.",
    "Second original CV. Alex improved the reliability of platform services through careful testing.",
  ];
  try {
    for (const cv of originals) {
      const tailored = await request.post(`/api/jobs/${job.id}/tailor`, {
        data: { cv, coverLetter: "", consent: true },
      });
      expect(tailored.ok()).toBe(true);
    }
    await page.goto("/");
    await page.getByRole("button", { name: "Documents", exact: true }).click();
    const cards = page
      .locator(".document-card")
      .filter({ hasText: "Version Test Company" });
    await expect(cards).toHaveCount(2);
    await cards.filter({ hasText: "Version 1" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByLabel("Saved version")).toHaveValue("0");
    await dialog.getByText("Original documents", { exact: true }).click();
    await expect(dialog.locator("details pre").first()).toHaveText(
      originals[0],
    );
    await dialog.getByLabel("Saved version").selectOption("1");
    await expect(dialog.locator("details pre").first()).toHaveText(
      originals[1],
    );
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      dialog.getByRole("button", { name: "Download DOCX" }).first().click(),
    ]);
    const extracted = await mammoth.extractRawText({
      buffer: await readFile(await download.path()),
    });
    expect(extracted.value).toContain(originals[1]);
    expect(extracted.value).toContain(
      "Platform Engineer at Version Test Company",
    );

    await dialog
      .getByRole("button", { name: "Tailor documents", exact: true })
      .click();
    await expect(dialog.getByRole("checkbox")).not.toBeChecked();
    await expect(
      dialog.getByRole("button", { name: "Create demo preview" }),
    ).toBeDisabled();
    await dialog.getByRole("button", { name: "Details", exact: true }).click();
    await dialog
      .getByLabel("Private notes")
      .fill("Follow up with the hiring team next week.");
    await dialog.getByRole("button", { name: "Save details" }).click();
    await expect(page.locator(".toast")).toContainText("Application saved");
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await page.reload();
    await page
      .getByRole("button", { name: "Platform Engineer", exact: true })
      .click();
    await expect(dialog.getByLabel("Private notes")).toHaveValue(
      "Follow up with the hiring team next week.",
    );
    await expect(dialog.locator(".timeline")).toContainText("Applied");
  } finally {
    await request.delete(`/api/jobs/${job.id}`);
  }
});
