import { accountLifecycle } from "../../../server/accounts.mjs";
import { app } from "@azure/functions";
import { createApi } from "../../../server/application.mjs";
import { createAzureStore } from "./store.mjs";
import { createFoundryGenerator } from "./agent.mjs";
import { createAzureHttpHandler } from "./http.mjs";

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
    api: createApi({
      store,
      accounts,
      generate: createFoundryGenerator(),
    }),
  }),
});
