import { app } from "@azure/functions";
import { accountLifecycle } from "./shared/accounts.mjs";
import { billingFromEnvironment } from "./shared/billing.mjs";
import { createApi } from "./shared/application.mjs";
import { createFoundryGenerator } from "./shared/foundry.mjs";
import { createWorkspaceAuthenticate } from "./auth.mjs";
import { createAzureHttpHandler } from "./http.mjs";
import { createAzureStore } from "./store.mjs";

const store = createAzureStore();
const ledgerUrl = process.env.ACCOUNT_LEDGER_URL;
if (ledgerUrl && ledgerUrl === process.env.AZURE_STORAGE_ACCOUNT_URL)
  throw new Error("Use a separate account ledger storage account.");
const accounts =
  ledgerUrl &&
  accountLifecycle({
    store,
    ledger: createAzureStore({
      accountUrl: ledgerUrl,
      containerName: "account-ledger",
    }),
  });
app.setup({ enableHttpStream: true });
app.http("folio", {
  route: "{*path}",
  methods: ["GET", "POST", "PATCH", "DELETE"],
  authLevel: "anonymous",
  handler: createAzureHttpHandler({
    authenticate: createWorkspaceAuthenticate({
      external: {
        host: process.env.ENTRA_EXTERNAL_HOST,
        tenantId: process.env.ENTRA_EXTERNAL_TENANT_ID,
        clientId: process.env.ENTRA_EXTERNAL_CLIENT_ID,
      },
    }),
    api: createApi({
      store,
      accounts,
      billing: billingFromEnvironment(store, process.env, {
        enforceFreeTier: true,
      }),
      generate: createFoundryGenerator(),
    }),
  }),
});
