import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { readFile } from "node:fs/promises";
import { extname, relative, resolve } from "node:path";
import { chromium, expect } from "@playwright/test";
import { artifacts as defaultArtifacts } from "../package.mjs";
const artifacts = process.env.BLAZOR_AZURE_ARTIFACTS
  ? resolve(process.env.BLAZOR_AZURE_ARTIFACTS)
  : defaultArtifacts;

test(
  "packaged WASM starts under the generated Azure CSP and sends an API bearer token",
  { timeout: 60000 },
  async () => {
    const root = resolve(artifacts, "web");
    const config = JSON.parse(
      await readFile(resolve(root, "config.json"), "utf8"),
    );
    const hosting = JSON.parse(
      await readFile(resolve(root, "staticwebapp.config.json"), "utf8"),
    );
    const server = http.createServer(async (request, response) => {
      const pathname = new URL(request.url, "http://localhost").pathname;
      const file = resolve(
        root,
        "." + (pathname === "/" ? "/index.html" : pathname),
      );
      if (relative(root, file).startsWith("..")) {
        response.writeHead(403);
        response.end();
        return;
      }
      try {
        const headers = { ...hosting.globalHeaders };
        for (const rule of hosting.routes)
          if (
            rule.route === pathname ||
            (rule.route.endsWith("*") &&
              pathname.startsWith(rule.route.slice(0, -1)))
          )
            Object.assign(headers, rule.headers);
        headers["Content-Type"] =
          hosting.mimeTypes[extname(file)] ||
          {
            ".html": "text/html",
            ".js": "text/javascript",
            ".css": "text/css",
            ".json": "application/json",
            ".woff": "font/woff",
            ".woff2": "font/woff2",
          }[extname(file)] ||
          "application/octet-stream";
        response.writeHead(200, headers);
        response.end(await readFile(file));
      } catch {
        response.writeHead(404);
        response.end();
      }
    });
    await new Promise((ready) => server.listen(0, "127.0.0.1", ready));
    let browser;
    try {
      const origin = `http://127.0.0.1:${server.address().port}`;
      browser = await chromium.launch({
        headless: true,
        ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
          ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH }
          : {}),
      });
      const page = await browser.newPage();
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      page.on("console", (message) => {
        if (message.type() === "error") errors.push(message.text());
      });
      await page.addInitScript(
        (config) =>
          sessionStorage.setItem(
            `oidc.user:${config.authority}:${config.clientId}`,
            JSON.stringify({
              access_token: "fictional-package-token",
              token_type: "Bearer",
              scope: config.scope,
              profile: { sub: "fictional-user" },
              expires_at: Math.floor(Date.now() / 1000) + 600,
            }),
          ),
        config,
      );
      let authorization;
      await page.route(config.apiUrl + "/**", (route) => {
        authorization = route.request().headers().authorization;
        return route.fulfill({
          headers: {
            "Access-Control-Allow-Origin": origin,
            "Access-Control-Allow-Headers": "Authorization,Content-Type",
            "Access-Control-Allow-Methods": "GET,POST,PATCH,DELETE,OPTIONS",
          },
          json: [],
        });
      });
      await page.goto(origin);
      await expect(
        page.getByRole("heading", { name: "Your next chapter, organised." }),
      ).toBeVisible({ timeout: 30000 });
      assert.equal(authorization, "Bearer fictional-package-token");
      assert.deepEqual(errors, []);
    } finally {
      await browser?.close();
      server.closeAllConnections();
      await new Promise((done) => server.close(done));
    }
  },
);
