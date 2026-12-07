import { createStore } from "./store.mjs";
import { createApi as createApplication } from "./application.mjs";
import { createBedrockGenerator } from "./bedrock.mjs";
import { billingFromEnvironment } from "./billing.mjs";
import { accountLifecycle } from "./accounts.mjs";
export function createApi({
  store = createStore(),
  generate = createBedrockGenerator(),
} = {}) {
  return createApplication({
    store,
    generate,
    billing: billingFromEnvironment(store),
  });
}
const store = createStore();
const ledgerTable = process.env.ACCOUNT_LEDGER_TABLE;
if (ledgerTable && ledgerTable === process.env.TABLE_NAME)
  throw new Error("Use a separate account ledger table.");
const api = createApplication({
  store,
  generate: createBedrockGenerator(),
  accounts:
    ledgerTable &&
    accountLifecycle({ store, ledger: createStore({ table: ledgerTable }) }),
});
export async function handler(event) {
  let body;
  try {
    body = JSON.parse(
      event.isBase64Encoded
        ? Buffer.from(event.body || "", "base64").toString()
        : event.body || "null",
    );
  } catch {
    return {
      statusCode: 400,
      headers: {
        "content-type": "application/json",
        "cache-control": "no-store",
      },
      body: JSON.stringify({ error: "Invalid JSON request." }),
    };
  }
  const result = await api({
    method: event.requestContext.http.method,
    path: event.rawPath,
    body,
    requestId: event.requestContext.requestId,
    authTime: event.requestContext.authorizer?.jwt?.claims?.auth_time,
    user: event.requestContext.authorizer?.jwt?.claims?.sub,
  });
  return {
    statusCode: result.status,
    headers: {
      "content-type": "application/json",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
    body: result.status === 204 ? "" : JSON.stringify(result.body),
  };
}
