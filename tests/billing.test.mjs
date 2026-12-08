import test from "node:test";
import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  billingFromEnvironment,
  createBilling,
  createStripeClient,
} from "../server/billing.mjs";
import { createApi } from "../server/application.mjs";
import { demoGenerate } from "../server/demo.mjs";
import { createAzureHttpHandler } from "../blazor/infra/azure/api/http.mjs";

const catalog = JSON.parse(
  readFileSync(new URL("../public/pricing/plans.json", import.meta.url)),
);
const secret = "whsec_test";
const day = 86400;
const digest = (code) => createHash("sha256").update(code).digest("hex");

function fixture() {
  let time = 1770000000;
  const data = new Map();
  const sessions = new Map();
  const subscriptions = new Map();
  const intents = new Map();
  const calls = [];
  const store = {
    get: async (owner, id) => structuredClone(data.get(`${owner}/${id}`)),
    put: async (owner, record, expected) => {
      const key = `${owner}/${record.id}`;
      if (data.get(key)?.revision !== expected)
        throw Object.assign(new Error(), { status: 409 });
      data.set(key, structuredClone(record));
    },
    list: async (owner) =>
      [...data.entries()]
        .filter(([key]) => key.startsWith(`${owner}/`))
        .map(([, record]) => structuredClone(record)),
  };
  const stripe = async (path, fields, token) => {
    calls.push({ path, fields, token });
    if (path === "checkout/sessions") {
      let existing = [...sessions.values()].find(
        (s) => s.metadata.order === token,
      );
      if (existing) return existing;
      const id = `cs_test_${sessions.size + 1}`;
      existing = {
        id,
        mode: fields.mode,
        status: "open",
        payment_status: "unpaid",
        metadata: {
          owner: fields["metadata[owner]"],
          order: fields["metadata[order]"],
        },
        amount_total: fields["line_items[0][price_data][unit_amount]"],
        currency: fields["line_items[0][price_data][currency]"],
        url: `https://checkout.stripe.com/${id}`,
      };
      sessions.set(id, existing);
      return existing;
    }
    if (path === "billing_portal/sessions")
      return { url: "https://billing.stripe.com/session/test" };
    const [resource, remainder] = path.split("/");
    const id = remainder.split("?")[0];
    if (resource === "checkout") {
      const session = sessions.get(path.split("/")[2]);
      if (path.endsWith("/expire")) session.status = "expired";
      return structuredClone(session);
    }
    if (resource === "subscriptions")
      return structuredClone(subscriptions.get(id));
    if (resource === "payment_intents") return structuredClone(intents.get(id));
    assert.fail(path);
  };
  const config = {
    store,
    origin: "https://folio.example",
    catalog,
    stripe,
    secret,
    portalConfiguration: "bpc_fixture",
    partnerCodes: {
      [digest("partner-fixture")]: { durationDays: 14, tailoringRuns: 10 },
    },
    now: () => time,
  };
  const billing = createBilling(config);
  const route = (suffix = "", plan, user = "alice") =>
    billing.route({
      path: `/api/billing${suffix}`,
      method: suffix ? "POST" : "GET",
      body: plan,
      user,
    });
  function signed(type, object, livemode = false) {
    const raw = Buffer.from(
      JSON.stringify({ type, livemode, data: { object } }),
    );
    const signature = `t=${time},v1=${createHmac("sha256", secret).update(`${time}.`).update(raw).digest("hex")}`;
    return { raw, signature };
  }
  async function webhook(type, object) {
    const { raw, signature } = signed(type, object);
    await billing.webhook(raw, signature);
  }
  function payPass(session) {
    Object.assign(session, {
      status: "complete",
      payment_status: "paid",
      payment_intent: "pi_test_1",
      customer: "cus_test_1",
    });
    intents.set("pi_test_1", {
      status: "succeeded",
      latest_charge: { created: time },
    });
  }
  function invoice(sub, id, end, status = "paid") {
    sub.current_period_end = end;
    sub.latest_invoice = {
      id,
      subscription: sub.id,
      status,
      period_end: end,
      lines: {
        data: [
          { subscription_item: "si_one", period: { end }, proration: false },
        ],
      },
    };
  }
  function startSubscription(session, days = 7) {
    const sub = {
      id: "sub_test_1",
      status: "active",
      metadata: { owner: session.metadata.owner },
      items: { data: [{ id: "si_one" }] },
    };
    invoice(sub, "in_initial", time + days * day);
    subscriptions.set(sub.id, sub);
    Object.assign(session, {
      status: "complete",
      payment_status: "paid",
      subscription: sub.id,
      customer: "cus_test_1",
    });
    return sub;
  }
  return {
    billing,
    store,
    config,
    route,
    webhook,
    signed,
    sessions,
    calls,
    payPass,
    startSubscription,
    invoice,
    advance: (seconds) => {
      time += seconds;
    },
    time: () => time,
  };
}

test("free allowance is account scoped and atomically reserved across workers", async () => {
  const { billing, config, route } = fixture();
  const otherWorker = createBilling(config);
  const attempts = await Promise.allSettled([
    billing.reserve("alice"),
    otherWorker.reserve("alice"),
    billing.reserve("alice"),
  ]);
  assert.equal(
    attempts.filter(({ status }) => status === "fulfilled").length,
    2,
  );
  assert.equal(
    attempts.find(({ status }) => status === "rejected").reason.status,
    402,
  );
  assert.equal((await route()).remaining, 0);
  await attempts.find(({ status }) => status === "fulfilled").value();
  assert.equal((await route()).remaining, 1);
  assert.equal((await route("", null, "bob")).remaining, 2);
});

test("checkout deduplicates orders and grants a pass once, starting at payment", async () => {
  const f = fixture();
  const results = await Promise.all([
    f.route("/checkout", { plan: "pass-7" }),
    f.route("/checkout", { plan: "pass-7" }),
  ]);
  assert.equal(results[0].url, results[1].url);
  assert.equal(f.sessions.size, 1);
  assert.equal(
    f.calls[0].fields["line_items[0][price_data][unit_amount]"],
    600,
  );
  assert.equal(f.calls[0].fields.mode, "payment");
  await assert.rejects(f.route("/checkout", { plan: "plus" }), { status: 409 });
  const session = f.sessions.values().next().value;
  assert.equal((await f.route()).plan, "Free");
  f.payPass(session);
  const paidAt = f.time();
  f.advance(100);
  await f.webhook("checkout.session.completed", session);
  assert.equal((await f.route()).plan, "7-day pass");
  assert.equal(
    Date.parse((await f.route()).expiresAt) / 1000,
    paidAt + 7 * day,
  );
  await f.billing.reserve("alice");
  await f.webhook("checkout.session.completed", session);
  assert.equal((await f.route()).remaining, 7);
  f.advance(7 * day - 100);
  assert.equal((await f.route()).plan, "Free");
});

test("open checkout can be canceled before choosing another offer", async () => {
  const f = fixture();
  await f.route("/checkout", { plan: "pass-7" });
  await f.route("/cancel-checkout");
  assert.equal((await f.route()).pending, false);
  await f.route("/checkout", { plan: "pass-90" });
  assert.equal(
    f.calls.find(
      ({ fields }) =>
        fields?.["line_items[0][price_data][unit_amount]"] === 2900,
    ).fields.mode,
    "payment",
  );
});

test("only a paid renewal resets the subscription allowance", async () => {
  const f = fixture();
  await f.route("/checkout", { plan: "weekly" });
  assert.equal(
    f.calls[0].fields["line_items[0][price_data][recurring][interval]"],
    "week",
  );
  const session = f.sessions.values().next().value;
  const sub = f.startSubscription(session);
  await f.webhook("invoice.paid", sub.latest_invoice);
  await f.webhook("checkout.session.completed", session);
  await f.billing.reserve("alice");
  assert.equal((await f.route()).remaining, 7);
  const nextEnd = f.time() + 14 * day;
  f.invoice(sub, "in_renewal", nextEnd, "open");
  sub.status = "past_due";
  await f.webhook("customer.subscription.updated", sub);
  assert.equal((await f.route()).remaining, 7);
  f.advance(7 * day);
  assert.equal((await f.route()).plan, "Free");
  assert.equal((await f.route()).canPurchase, false);
  sub.latest_invoice.status = "paid";
  sub.status = "active";
  await f.webhook("invoice.paid", sub.latest_invoice);
  assert.equal((await f.route()).remaining, 8);
  await f.billing.reserve("alice");
  await f.webhook("invoice.paid", sub.latest_invoice);
  assert.equal((await f.route()).remaining, 7);
  assert.equal(
    (await f.route("/portal")).url,
    "https://billing.stripe.com/session/test",
  );
  assert.equal(f.calls.at(-1).fields.customer, "cus_test_1");
  await assert.rejects(f.billing.beforeClosure("alice"), { status: 409 });
  sub.status = "canceled";
  await f.webhook("customer.subscription.deleted", sub);
  assert.equal((await f.route()).remaining, 7);
  f.advance(7 * day);
  assert.equal((await f.route()).canPurchase, true);
});

test("partner codes grant a configurable term once and belong to one account", async () => {
  const f = fixture();
  const code = { code: "partner-fixture" };
  assert.equal((await f.route("/redeem", code)).remaining, 10);
  await f.billing.reserve("alice");
  assert.equal((await f.route("/redeem", code)).remaining, 9);
  await assert.rejects(f.route("/redeem", code, "bob"), { status: 400 });
  f.advance(14 * day);
  assert.equal((await f.route("/redeem", code)).plan, "Free");
});

test("the HTTP entry point requires authenticated billing and raw signed test webhooks", async () => {
  const f = fixture();
  const api = createApi({ store: f.store, billing: f.billing });
  const path = "/api/billing/webhook";
  assert.equal(
    (await api({ method: "GET", path: "/api/billing" })).status,
    401,
  );
  const valid = f.signed("unhandled", {});
  assert.equal((await api({ method: "POST", path, ...valid })).status, 200);
  const live = f.signed("unhandled", {}, true);
  assert.equal((await api({ method: "POST", path, ...live })).status, 400);
  assert.equal(
    (
      await api({
        method: "POST",
        path,
        ...valid,
        raw: Buffer.concat([valid.raw, Buffer.from(" ")]),
      })
    ).status,
    400,
  );
  f.advance(301);
  assert.equal((await api({ method: "POST", path, ...valid })).status, 400);
  assert.throws(() => createStripeClient("sk_live_fixture"));
});

test("the normal tailoring route charges only a saved result and keeps tracker access", async () => {
  const f = fixture();
  const user = "alice";
  let fail = true;
  const api = createApi({
    store: f.store,
    billing: f.billing,
    generate: (...args) => (fail ? null : demoGenerate(...args)),
  });
  const job = await api({
    method: "POST",
    path: "/api/jobs",
    user,
    body: {
      company: "Example",
      role: "Designer",
      status: "Saved",
      description:
        "Lead research and make practical improvements to the applications workflow with a small cross-functional team.",
    },
  });
  assert.equal(job.status, 201);
  const tailor = () =>
    api({
      method: "POST",
      path: `/api/jobs/${job.body.id}/tailor`,
      user,
      body: {
        cv: "This CV describes relevant fictional design and user research experience.",
        consent: true,
      },
    });
  assert.equal((await tailor()).status, 502);
  assert.equal((await f.route()).remaining, 2);
  fail = false;
  assert.equal((await tailor()).status, 201);
  assert.equal((await tailor()).status, 201);
  assert.equal((await tailor()).status, 402);
  assert.equal(
    (await api({ method: "GET", path: "/api/export", user })).body
      .applications[0].versions.length,
    2,
  );
});

test("Azure forwards the exact webhook bytes without a workspace token", async () => {
  const f = fixture();
  const api = createApi({ store: f.store, billing: f.billing });
  const handler = createAzureHttpHandler({
    api,
    authenticate: () =>
      assert.fail("Webhook requires only Stripe authentication"),
  });
  const { raw, signature } = f.signed("unhandled", {});
  const url = "https://folio-test.example/api/billing/webhook";
  const request = (body) =>
    new Request(url, {
      method: "POST",
      headers: { "stripe-signature": signature },
      body,
    });
  assert.equal((await handler(request(raw))).status, 200);
  assert.equal(
    (await handler(request(Buffer.concat([raw, Buffer.from("\r\n")])))).status,
    400,
  );
});

test("the Stripe client pins the API version and sends the order idempotency key", async () => {
  const stripe = createStripeClient("sk_test_fixture", async (url, options) => {
    assert.equal(url, "https://api.stripe.com/v1/checkout/sessions");
    assert.equal(options.method, "POST");
    assert.equal(options.headers["stripe-version"], "2025-02-24.acacia");
    assert.equal(options.headers["idempotency-key"], "one-order");
    assert.equal(
      options.body.get("line_items[0][price_data][unit_amount]"),
      "1500",
    );
    return Response.json({ id: "cs_test_fixture", livemode: false });
  });
  assert.equal(
    (
      await stripe(
        "checkout/sessions",
        { "line_items[0][price_data][unit_amount]": 1500 },
        "one-order",
      )
    ).id,
    "cs_test_fixture",
  );
});

test("Foundry enforces Free before checkout and exempts exactly one workforce identity", async () => {
  const { store } = fixture();
  const workforce = "11111111-1111-4111-8111-111111111111";
  const external = "22222222-2222-4222-8222-222222222222";
  const owner = "33333333-3333-4333-8333-333333333333";
  const colleague = "44444444-4444-4444-8444-444444444444";
  const billing = billingFromEnvironment(
    store,
    {
      ENTRA_TENANT_ID: workforce,
      ENTRA_BILLING_EXEMPT_OBJECT_ID: owner,
      STRIPE_SECRET_KEY: "sk_test_staged",
    },
    { enforceFreeTier: true },
  );
  const api = createApi({ store, billing });
  const info = async (user) =>
    (await api({ user, method: "GET", path: "/api/billing" })).body;
  const exempt = `${workforce}:${owner}`;
  const fromHash = billingFromEnvironment(
    store,
    {
      ENTRA_BILLING_EXEMPT_ACCOUNT_HASH: digest(exempt),
    },
    { enforceFreeTier: true },
  );
  const sameObjectInOtherTenant = `${external}:${owner}`;

  assert.equal((await info(exempt)).exempt, true);
  const hashedStatus = (user) =>
    fromHash.route({ method: "GET", path: "/api/billing", user });
  assert.equal((await hashedStatus(exempt)).exempt, true);
  assert.equal((await hashedStatus(sameObjectInOtherTenant)).plan, "Free");
  for (let i = 0; i < 3; i++)
    assert.equal(await billing.reserve(exempt), undefined);
  for (const user of [sameObjectInOtherTenant, `${workforce}:${colleague}`]) {
    const status = await info(user);
    assert.equal(status.plan, "Free");
    assert.equal(status.remaining, 2);
    assert.equal(status.checkoutEnabled, false);
    assert.equal(status.canPurchase, false);
    await billing.reserve(user);
    await billing.reserve(user);
    await assert.rejects(billing.reserve(user), { status: 402 });
    assert.equal((await info(user)).remaining, 0);
    assert.equal(
      (
        await api({
          user,
          method: "POST",
          path: "/api/billing/checkout",
          body: { plan: "plus" },
        })
      ).status,
      503,
    );
  }
  assert.equal(
    (await api({ method: "POST", path: "/api/billing/webhook" })).status,
    404,
  );
});
