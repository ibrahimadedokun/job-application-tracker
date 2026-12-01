import { createIdentityRevoker } from "./account-identity.mjs";
import { accountLifecycle } from "../server/accounts.mjs";
import { createStore } from "../server/store.mjs";
import { createAzureStore } from "./azure/api/store.mjs";

const [command, user, setting] = process.argv.slice(2);
const env = process.env;
function required(name) {
  if (!env[name]) throw new Error(`Set ${name}.`);
  return env[name];
}
function number(name, fallback, minimum) {
  const value = Number(env[name] ?? fallback);
  if (!Number.isSafeInteger(value) || value < minimum)
    throw new Error(`Invalid ${name}.`);
  return value;
}

function connect() {
  if (env.ACCOUNT_BACKEND === "aws") {
    const table = required("TABLE_NAME");
    const ledger = required("ACCOUNT_LEDGER_TABLE");
    if (ledger === table) throw new Error("Use a separate ledger table.");
    return {
      store: createStore({ table }),
      ledger: createStore({ table: ledger }),
      recoveryDays: number("ACCOUNT_RECOVERY_DAYS", 35, 0),
    };
  }
  if (env.ACCOUNT_BACKEND === "azure") {
    const accountUrl = new URL(required("AZURE_STORAGE_ACCOUNT_URL")).origin;
    const ledgerUrl = new URL(required("ACCOUNT_LEDGER_URL")).origin;
    if (accountUrl === ledgerUrl)
      throw new Error("Use a separate ledger account.");
    return {
      store: createAzureStore({ accountUrl }),
      ledger: createAzureStore({
        accountUrl: ledgerUrl,
        containerName: "account-ledger",
      }),
      recoveryDays: number("ACCOUNT_RECOVERY_DAYS", 7, 0),
    };
  }
  throw new Error("Set ACCOUNT_BACKEND to aws or azure.");
}

async function main() {
  const { store, ledger, recoveryDays } = connect();
  const accounts = accountLifecycle({ store, ledger });
  if (command === "sweep" && !user) {
    const url = new URL(required("ACCOUNT_OPERATIONS_URL"));
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    )
      throw new Error(
        "Use a private HTTPS operations endpoint without credentials in the URL.",
      );
    const token = required("ACCOUNT_OPERATIONS_TOKEN");
    const deliver = async (event) => {
      const response = await fetch(url, {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(30000),
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
          "idempotency-key": `${event.operation}:${event.kind}`,
        },
        body: JSON.stringify(event),
      });
      if (!response.ok)
        throw new Error("Account operations endpoint rejected the event.");
    };
    const revokeIdentity = createIdentityRevoker(env);
    const failures = await accounts.sweep({
      notify: deliver,
      revoke: async (event) => {
        await deliver({ ...event, kind: "prepare-closure" });
        await revokeIdentity(event.user);
      },
      inactivityMonths: number("ACCOUNT_INACTIVITY_MONTHS", 0, 0),
      graceDays: number("ACCOUNT_GRACE_DAYS", 30, 1),
      recoveryDays,
    });
    console.log(`Account sweep finished with ${failures} failed record(s).`);
    if (failures) process.exitCode = 1;
  } else if (command === "reconcile-restore" && !user) {
    await accounts.reconcileRestore();
    console.log("Restored workspace content reconciled.");
  } else if (user && /^(?:[0-9a-f-]{36}:)?[0-9a-f-]{36}$/i.test(user)) {
    if (command === "register" && setting)
      await accounts.register(user, Date.parse(setting));
    else if (command === "request" && !setting)
      await accounts.request(user, "support");
    else if (command === "hold" && ["on", "off"].includes(setting))
      await accounts.hold(user, setting === "on");
    else
      throw new Error(
        "Expected register OWNER TIMESTAMP, request OWNER or hold OWNER on|off.",
      );
    console.log("Account instruction recorded.");
  } else {
    throw new Error(
      "Expected sweep, reconcile-restore, register OWNER TIMESTAMP, request OWNER, or hold OWNER on|off.",
    );
  }
}
try {
  await main();
} catch {
  console.error(
    "Account operation failed. Check the configured command, storage access and operations endpoint.",
  );
  process.exitCode = 1;
}
