import { test } from "node:test";
import assert from "node:assert/strict";
import { accountLifecycle } from "../server/accounts.mjs";
import { createApi } from "../server/application.mjs";

function fixture() {
  let now = Date.UTC(2026, 0, 31);
  const records = new Map();
  const events = [];
  const ledger = {
    get: async (key) => records.get(key),
    put: async (key, record, revision) => {
      if (records.get(key)?.revision !== revision)
        throw Object.assign(new Error(), { status: 409 });
      records.set(key, record);
    },
    async *accounts() {
      yield* [...records.values()];
    },
  };
  const store = {
    list: async () => [],
    purge: async () => events.push("purge"),
    async reconcile(isClosed) {
      for (const key of records.keys())
        if (await isClosed(key)) events.push("restore-purge");
    },
  };
  const accounts = accountLifecycle({
    ledger,
    store,
    now: () => now,
    drainMs: 10,
  });
  const sweep = (options = {}) =>
    accounts.sweep({
      inactivityMonths: 6,
      graceDays: 30,
      recoveryDays: 7,
      revoke: async () => events.push("revoke"),
      notify: async (event) => events.push(event.kind),
      ...options,
    });
  return {
    accounts,
    store,
    events,
    sweep,
    time: (value) => {
      now = value;
    },
  };
}

test("self-service requires fresh verified sign-in and blocks access after confirmation", async () => {
  const { accounts, store } = fixture();
  const api = createApi({ accounts, store });
  const call = (method, path, body, authTime) =>
    api({ method, path, body, authTime, user: "alice" });
  const route = "/api/account/closure";
  assert.equal(
    (await call("POST", route, { confirmation: "DELETE" })).status,
    403,
  );
  const fresh = Math.floor(Date.now() / 1000);
  assert.equal((await call("POST", route, {}, fresh)).status, 400);
  assert.equal(
    (await call("POST", route, { confirmation: "DELETE" }, fresh)).status,
    202,
  );
  assert.equal((await call("GET", "/api/jobs")).status, 410);
  assert.equal((await call("GET", route)).body.pending, true);
});

test("inactivity warning starts a grace period only after successful delivery and activity cancels it", async () => {
  const { accounts, time, sweep, events } = fixture();
  await accounts.access("alice");
  time(Date.UTC(2026, 6, 31));
  await sweep();
  assert.equal((await accounts.read("alice")).phase, "warning");
  assert.equal(
    await sweep({
      notify: async () => {
        throw new Error();
      },
    }),
    1,
  );
  assert.equal((await accounts.read("alice")).warnUntil, undefined);
  await sweep();
  assert.deepEqual(events, ["inactivity-warning"]);
  await accounts.access("alice");
  assert.equal((await accounts.read("alice")).phase, "active");
  assert.equal((await accounts.read("alice")).warnUntil, undefined);
});

test("support closure survives retries, respects a hold and leaves a restore tombstone", async () => {
  const { accounts, time, sweep, events } = fixture();
  await accounts.hold("alice", true);
  await accounts.request("alice", "support");
  time(Date.UTC(2026, 1, 1));
  await sweep();
  assert.equal((await accounts.read("alice")).phase, "closing");
  await accounts.reconcileRestore();
  assert.deepEqual(events, []);
  await accounts.hold("alice", false);
  await sweep();
  assert.equal((await accounts.read("alice")).phase, "erasing");
  assert.equal(
    await sweep({
      notify: async () => {
        throw new Error();
      },
    }),
    1,
  );
  assert.equal((await accounts.read("alice")).phase, "erasing");
  await sweep();
  assert.equal((await accounts.read("alice")).phase, "closed");
  assert.equal((await accounts.read("alice")).user, undefined);
  assert.equal(await accounts.access("alice"), false);
  await accounts.reconcileRestore();
  assert.deepEqual(events, [
    "revoke",
    "purge",
    "closure-completed",
    "restore-purge",
  ]);
});

test("inactivity is opt-in and grace expiry queues closure", async () => {
  const { accounts, time, sweep } = fixture();
  await accounts.access("alice");
  time(Date.UTC(2026, 6, 31));
  await sweep({ inactivityMonths: 0 });
  assert.equal((await accounts.read("alice")).phase, "active");
  await sweep();
  await sweep();
  time(Date.UTC(2026, 7, 29));
  await sweep();
  assert.equal((await accounts.read("alice")).phase, "warning");
  time(Date.UTC(2026, 7, 30));
  await sweep();
  assert.equal((await accounts.read("alice")).phase, "closing");
  assert.equal(await accounts.access("alice"), false);
});
