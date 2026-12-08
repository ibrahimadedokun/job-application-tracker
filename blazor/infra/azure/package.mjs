import { spawn } from "node:child_process";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { basename, dirname, isAbsolute, relative, resolve } from "node:path";
import { dotnet } from "../../scripts/dotnet.mjs";

export const blazorRoot = fileURLToPath(new URL("../../", import.meta.url));
export const sharedApiSources = new Map(
  [
    "accounts.mjs",
    "application.mjs",
    "bedrock.mjs",
    "billing.mjs",
    "foundry.mjs",
    "core.mjs",
    "telemetry.mjs",
  ].map((file) => [file, resolve(blazorRoot, "../server", file)]),
);
export const artifacts = resolve(blazorRoot, ".local/azure");
const here = dirname(fileURLToPath(import.meta.url));

export function hostingConfiguration(config) {
  const origin = new URL(config.apiUrl);
  if (
    origin.protocol !== "https:" ||
    origin.origin !== config.apiUrl ||
    !origin.hostname.endsWith(".azurewebsites.net")
  )
    throw new Error(
      "Expected the HTTPS origin of this deployment's Function App.",
    );
  let externalOrigins = "";
  if (config.externalIdentity) {
    const authority = new URL(config.externalIdentity.authority);
    const tenant = authority.pathname.split("/")[1];
    externalOrigins =
      " " +
      [...new Set([authority.origin, `https://${tenant}.ciamlogin.com`])].join(
        " ",
      );
  }
  return {
    navigationFallback: {
      rewrite: "/index.html",
      exclude: ["/_framework/*", "/interop/*", "/config.json", "/api/*"],
    },
    mimeTypes: {
      ".wasm": "application/wasm",
      ".mjs": "text/javascript",
      ".dat": "application/octet-stream",
      ".dll": "application/octet-stream",
      ".pdb": "application/octet-stream",
    },
    routes: [
      { route: "/config.json", headers: { "Cache-Control": "no-store" } },
      { route: "/index.html", headers: { "Cache-Control": "no-store" } },
      { route: "/_framework/*", headers: { "Cache-Control": "no-cache" } },
      { route: "/interop/*", headers: { "Cache-Control": "no-cache" } },
    ],
    globalHeaders: {
      "Content-Security-Policy": `default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'self' ${origin.origin} https://login.microsoftonline.com${externalOrigins}; frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self' https://login.microsoftonline.com${externalOrigins}`,
      "Cache-Control": "no-cache",
      "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "no-referrer",
    },
  };
}

export function runtimeConfiguration(deployment) {
  const aiProvider = {
    "blazor-azure-bedrock": "bedrock",
    "blazor-azure-foundry": "foundry",
  }[deployment.cloud];
  if (!aiProvider)
    throw new Error("Use outputs from a Blazor Azure Terraform installation.");
  const source = deployment.runtime_config;
  const guid =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (
    source?.local !== false ||
    source.provider !== "azure" ||
    source.aiProvider !== aiProvider ||
    !guid.test(source.clientId) ||
    !/^https:\/\/login\.microsoftonline\.com\/[0-9a-f-]{36}\/v2\.0$/i.test(
      source.authority,
    ) ||
    source.scope !==
      `openid profile email api://${source.clientId}/access_as_user`
  )
    throw new Error("Invalid Blazor Entra/AI runtime configuration.");
  if (source.privacyUrl && new URL(source.privacyUrl).protocol !== "https:")
    throw new Error("The privacy notice must use HTTPS.");
  const external = source.externalIdentity;
  if (
    external &&
    (aiProvider !== "foundry" ||
      !/^https:\/\/[a-z0-9][a-z0-9-]*\.ciamlogin\.com\/[a-f0-9-]{36}\/v2\.0$/i.test(
        external.authority,
      ) ||
      !guid.test(new URL(external.authority).pathname.split("/")[1]) ||
      new URL(external.authority).pathname ===
        new URL(source.authority).pathname ||
      !guid.test(external.clientId) ||
      external.scope !==
        `openid profile email api://${external.clientId}/access_as_user`)
  )
    throw new Error("Invalid Blazor External ID runtime configuration.");
  // Write only public, expected fields, even if an input file has other values.
  const config = {
    local: false,
    demo: false,
    provider: "azure",
    aiProvider,
    apiUrl: source.apiUrl,
    authority: source.authority,
    clientId: source.clientId,
    scope: source.scope,
    ...(source.privacyUrl && { privacyUrl: source.privacyUrl }),
    ...(external && {
      externalIdentity: {
        authority: external.authority,
        clientId: external.clientId,
        scope: external.scope,
      },
    }),
  };
  hostingConfiguration(config);
  return config;
}

function run(command, args, cwd = blazorRoot) {
  return new Promise((success, failure) => {
    const child = spawn(command, args, {
      cwd,
      stdio: "inherit",
      windowsHide: true,
    });
    child.on("error", failure);
    child.on("exit", (code) =>
      code === 0
        ? success()
        : failure(new Error(`${basename(command)} failed (${code}).`)),
    );
  });
}

export async function preparePackage(
  deployment,
  { skipBuild = false, output = artifacts } = {},
) {
  const config = runtimeConfiguration(deployment);
  const artifacts = resolve(output);
  const withinLocal = relative(resolve(blazorRoot, ".local"), artifacts);
  if (!withinLocal || isAbsolute(withinLocal) || withinLocal.startsWith(".."))
    throw new Error("Artifacts must be inside blazor/.local.");
  const client = resolve(artifacts, "client");
  if (!skipBuild) {
    await run(process.execPath, ["node_modules/vite/bin/vite.js", "build"]);
    await run(dotnet, [
      "publish",
      "Client/Folio.Blazor.csproj",
      "-c",
      "Release",
      "-o",
      client,
    ]);
  }
  for (const name of ["web", "api"]) {
    const destination = resolve(artifacts, name);
    const within = relative(artifacts, destination);
    if (
      isAbsolute(within) ||
      within.startsWith("..") ||
      dirname(destination) !== artifacts
    )
      throw new Error(
        "Refusing to clear a path outside the Blazor artifact directory.",
      );
    await rm(destination, { recursive: true, force: true });
  }
  await mkdir(artifacts, { recursive: true });
  await cp(resolve(client, "wwwroot"), resolve(artifacts, "web"), {
    recursive: true,
  });
  await cp(resolve(here, "api"), resolve(artifacts, "api"), {
    recursive: true,
    filter: (source) => !["node_modules", "tests"].includes(basename(source)),
  });
  if (config.aiProvider === "foundry") {
    for (const file of [
      "credentials.mjs",
      "package.json",
      "package-lock.json",
      "index.mjs",
    ])
      await rm(resolve(artifacts, "api", file));
    await cp(resolve(here, "../azure-foundry/api"), resolve(artifacts, "api"), {
      recursive: true,
      filter: (source) => !["node_modules", "tests"].includes(basename(source)),
    });
  }
  // Package the canonical application logic into the standalone Function.
  const shared = resolve(artifacts, "api/shared");
  await mkdir(shared, { recursive: true });
  for (const [file, source] of sharedApiSources) {
    if (config.aiProvider === "foundry" && file === "bedrock.mjs") continue;
    if (config.aiProvider === "bedrock" && file === "foundry.mjs") continue;
    await cp(source, resolve(shared, file));
  }
  await cp(
    resolve(blazorRoot, "../public/pricing/plans.json"),
    resolve(shared, "plans.json"),
  );
  await writeFile(
    resolve(artifacts, "web/config.json"),
    JSON.stringify(config, null, 2),
  );
  await writeFile(
    resolve(artifacts, "web/staticwebapp.config.json"),
    JSON.stringify(hostingConfiguration(config), null, 2),
  );
  const installArguments = [
    "ci",
    "--omit=dev",
    "--ignore-scripts",
    "--no-audit",
    "--no-fund",
  ];
  if (process.platform === "win32") {
    const npmCli =
      process.env.npm_execpath ||
      resolve(dirname(process.execPath), "node_modules/npm/bin/npm-cli.js");
    await run(
      process.execPath,
      [npmCli, ...installArguments],
      resolve(artifacts, "api"),
    );
  } else {
    await run("npm", installArguments, resolve(artifacts, "api"));
  }
  console.log(
    `Blazor static assets and standalone ${config.aiProvider} API prepared in ${artifacts}.`,
  );
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const flag = process.argv.indexOf("--outputs");
  if (flag < 0 || !process.argv[flag + 1])
    throw new Error(
      "Usage: node infra/azure/package.mjs --outputs PATH [--skip-build]",
    );
  const deployment = JSON.parse(
    await readFile(resolve(process.argv[flag + 1]), "utf8"),
  );
  await preparePackage(deployment, {
    skipBuild: process.argv.includes("--skip-build"),
  });
}
