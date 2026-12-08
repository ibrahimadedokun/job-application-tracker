import {
  createHash,
  createHmac,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import { readFileSync } from "node:fs";

const day = 86400;
const hash = (value) => createHash("sha256").update(value).digest("hex");
const accountKey = (user) => `billing:${hash(user)}`;
const billingError = (status, message) =>
  Object.assign(new Error(message), { status });
const conflict = (error) =>
  error.status === 409 || error.name === "ConditionalCheckFailedException";
const recurring = (plan) => ["week", "month"].includes(plan.billing);
const stripeId = (value) => (typeof value === "string" ? value : value?.id);

export function createStripeClient(key, fetcher = fetch) {
  if (!/^(sk|rk)_test_/.test(key))
    throw new Error("A Stripe test-mode secret key is required.");
  return async (path, fields, idempotencyKey) => {
    const unavailable = () =>
      billingError(502, "Stripe could not complete this request. Try again.");
    const response = await fetcher(`https://api.stripe.com/v1/${path}`, {
      method: fields ? "POST" : "GET",
      headers: {
        authorization: `Bearer ${key}`,
        "stripe-version": "2025-02-24.acacia",
        ...(fields && { "content-type": "application/x-www-form-urlencoded" }),
        ...(idempotencyKey && { "idempotency-key": idempotencyKey }),
      },
      body: fields && new URLSearchParams(fields),
      signal: AbortSignal.timeout(10000),
    }).catch(() => {
      throw unavailable();
    });
    if (!response.ok) throw unavailable();
    const data = await response.json();
    if (data.livemode === true)
      throw billingError(502, "Stripe returned a live-mode object.");
    return data;
  };
}

export function verifyWebhook(raw, signature, secret, now) {
  const entries = (signature || "").split(",");
  const timestamp = Number(
    entries.find((entry) => entry.startsWith("t="))?.slice(2),
  );
  if (!Number.isInteger(timestamp) || Math.abs(now - timestamp) > 300)
    throw billingError(400, "Invalid Stripe signature.");
  const digest = createHmac("sha256", secret)
    .update(`${timestamp}.`)
    .update(raw)
    .digest();
  if (
    !entries.some(
      (entry) =>
        /^v1=[a-f0-9]{64}$/i.test(entry) &&
        timingSafeEqual(digest, Buffer.from(entry.slice(3), "hex")),
    )
  )
    throw billingError(400, "Invalid Stripe signature.");
  const event = JSON.parse(raw.toString("utf8"));
  if (event.livemode !== false)
    throw billingError(400, "Only Stripe test events are accepted.");
  return event;
}

export function billingFromEnvironment(
  store,
  env = process.env,
  { enforceFreeTier = false } = {},
) {
  // Plan limits work while Stripe settings are still being staged.
  let stripe;
  let origin;
  if (
    env.STRIPE_SECRET_KEY &&
    env.STRIPE_WEBHOOK_SECRET &&
    env.FOLIO_BILLING_ORIGIN &&
    env.STRIPE_PORTAL_CONFIGURATION
  ) {
    if (!env.STRIPE_WEBHOOK_SECRET?.startsWith("whsec_"))
      throw new Error("STRIPE_WEBHOOK_SECRET is required.");
    origin = new URL(env.FOLIO_BILLING_ORIGIN);
    const loopback = ["localhost", "127.0.0.1"].includes(origin.hostname);
    if (
      origin.href !== origin.origin + "/" ||
      !(
        origin.protocol === "https:" ||
        (loopback && origin.protocol === "http:")
      )
    )
      throw new Error(
        "FOLIO_BILLING_ORIGIN must be an HTTPS origin or a loopback HTTP origin.",
      );
    if (!env.STRIPE_PORTAL_CONFIGURATION?.startsWith("bpc_"))
      throw new Error("STRIPE_PORTAL_CONFIGURATION is required.");
    stripe = createStripeClient(env.STRIPE_SECRET_KEY);
  }
  if (!enforceFreeTier && !stripe) return;
  const exemptObjectId = env.ENTRA_BILLING_EXEMPT_OBJECT_ID;
  const uuid =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (
    exemptObjectId &&
    (!uuid.test(exemptObjectId) || !uuid.test(env.ENTRA_TENANT_ID || ""))
  )
    throw new Error(
      "Billing exemption requires a valid workforce Entra tenant and object ID.",
    );
  const exemptAccountHash = exemptObjectId
    ? hash(`${env.ENTRA_TENANT_ID}:${exemptObjectId}`.toLowerCase())
    : env.ENTRA_BILLING_EXEMPT_ACCOUNT_HASH;
  if (exemptAccountHash && !/^[0-9a-f]{64}$/.test(exemptAccountHash))
    throw new Error("Billing exemption requires a SHA-256 account hash.");
  let catalog;
  try {
    catalog = readFileSync(new URL("./plans.json", import.meta.url), "utf8");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    catalog = readFileSync(
      new URL("../public/pricing/plans.json", import.meta.url),
      "utf8",
    );
  }
  return createBilling({
    store,
    origin: origin?.origin,
    catalog: JSON.parse(catalog),
    stripe,
    exemptAccountHash,
    secret: env.STRIPE_WEBHOOK_SECRET,
    portalConfiguration: env.STRIPE_PORTAL_CONFIGURATION,
    partnerCodes: JSON.parse(env.FOLIO_PARTNER_CODES || "{}"),
  });
}

export function createBilling({
  store,
  origin,
  catalog,
  stripe,
  secret,
  portalConfiguration,
  partnerCodes = {},
  exemptAccountHash,
  now = () => Math.floor(Date.now() / 1000),
}) {
  const free = catalog.plans.find((plan) => plan.billing === "free");
  const sellable = new Map(
    catalog.plans
      .filter((plan) => ["week", "month", "pass"].includes(plan.billing))
      .map((plan) => [plan.id, plan]),
  );
  const validCount = (value) => Number.isSafeInteger(value) && value >= 0;
  if (
    !free ||
    !validCount(free.tailoringRuns) ||
    [...sellable.values()].some(
      (plan) =>
        !plan.id ||
        !plan.name ||
        !validCount(plan.priceMinor) ||
        plan.priceMinor === 0 ||
        !validCount(plan.tailoringRuns) ||
        (plan.billing === "pass" &&
          (!validCount(plan.durationDays) || plan.durationDays === 0)),
    )
  )
    throw new Error(
      "The billing catalog contains an invalid price or allowance.",
    );
  const checkoutEnabled = Boolean(stripe);
  const returnUrl = checkoutEnabled ? `${origin}/?billing=1` : undefined;
  const isExempt = (user) =>
    Boolean(
      exemptAccountHash && hash(user.toLowerCase()) === exemptAccountHash,
    );
  const recordId = "account";
  const empty = { id: recordId, freeUsed: 0 };
  const localWrites = new Map();

  async function change(key, update) {
    // File storage is single-process. The cloud stores also compare revisions.
    const previous = localWrites.get(key) || Promise.resolve();
    const task = previous
      .catch(() => {})
      .then(async () => {
        for (let attempt = 0; attempt < 6; attempt++) {
          const current = await store.get(key, recordId);
          const next = update(current || empty);
          if (!next) return current || empty;
          try {
            await store.put(
              key,
              { ...next, revision: randomUUID() },
              current?.revision,
            );
            return next;
          } catch (error) {
            if (!conflict(error)) throw error;
          }
        }
        throw billingError(
          409,
          "Billing changed in another session. Try again.",
        );
      });
    localWrites.set(key, task);
    try {
      return await task;
    } finally {
      if (localWrites.get(key) === task) localWrites.delete(key);
    }
  }

  const active = (state) => (state.term?.end > now() ? state.term : null);
  const grant = (state, term) =>
    state.term?.end >= term.end ? state.term : { ...term, used: 0 };

  async function syncSubscription(key, subscriptionId, paidInvoice) {
    const snapshot = await store.get(key, recordId);
    if (snapshot?.subscription?.id !== subscriptionId) return snapshot;
    const subscription = await stripe(
      `subscriptions/${subscriptionId}?expand[]=latest_invoice`,
    );
    const latest = subscription.latest_invoice;
    const invoice = latest?.status === "paid" ? latest : paidInvoice;
    const item = subscription.items?.data?.[0];
    return change(key, (state) => {
      if (state.subscription?.id !== subscription.id) return;
      const status =
        state.subscription.status === "canceled"
          ? "canceled"
          : subscription.status;
      const next = {
        ...state,
        subscription: { ...state.subscription, status },
      };
      if (
        invoice?.status === "paid" &&
        stripeId(invoice.subscription) === subscription.id &&
        item
      ) {
        // Only credit the purchased line. A failed renewal cannot extend a term.
        const line = invoice.lines?.data?.find(
          (line) =>
            stripeId(line.subscription_item) === item.id && !line.proration,
        );
        if (
          line?.period?.end &&
          line.period.end <= subscription.current_period_end
        ) {
          next.term = grant(state, {
            id: invoice.id,
            plan: state.subscription.plan,
            end: line.period.end,
          });
        }
      }
      if (
        status === state.subscription.status &&
        (!next.term || next.term === state.term)
      )
        return;
      return next;
    });
  }

  async function syncCheckout(key, state) {
    const pending = state.pending;
    if (!pending?.session) return state;
    const session = await stripe(`checkout/sessions/${pending.session}`);
    if (
      session.metadata?.owner !== key ||
      session.metadata?.order !== pending.order
    )
      throw billingError(
        502,
        "Stripe checkout could not be matched to this account.",
      );
    if (session.status === "expired")
      return change(key, (current) =>
        current.pending?.order === pending.order
          ? { ...current, pending: null }
          : null,
      );
    if (session.status !== "complete" || session.payment_status !== "paid")
      return state;
    const subscriptionId = stripeId(session.subscription);
    if (
      recurring(pending.plan) !== Boolean(subscriptionId) ||
      session.currency !== pending.plan.currency ||
      session.amount_total !== pending.plan.priceMinor
    )
      throw billingError(
        502,
        "Stripe checkout did not match the selected plan.",
      );
    let paidAt;
    if (!subscriptionId) {
      const intent = await stripe(
        `payment_intents/${stripeId(session.payment_intent)}?expand[]=latest_charge`,
      );
      if (intent.status !== "succeeded" || !intent.latest_charge?.created)
        return state;
      paidAt = intent.latest_charge.created;
    }
    const updated = await change(key, (current) => {
      if (current.pending?.order !== pending.order) return;
      return {
        ...current,
        pending: null,
        customer: stripeId(session.customer),
        ...(subscriptionId
          ? {
              subscription: {
                id: subscriptionId,
                plan: pending.plan,
                status: "active",
              },
            }
          : {
              term: grant(current, {
                id: session.id,
                plan: pending.plan,
                end: paidAt + pending.plan.durationDays * day,
              }),
            }),
      };
    });
    return subscriptionId ? syncSubscription(key, subscriptionId) : updated;
  }

  const renewable = (state) =>
    state.subscription &&
    !["canceled", "incomplete_expired"].includes(state.subscription.status);
  async function refresh(key) {
    const state = (await store.get(key, recordId)) || empty;
    if (checkoutEnabled && state.pending?.session)
      return syncCheckout(key, state);
    if (state.pending && state.pending.end <= now())
      return change(key, (current) =>
        current.pending?.order === state.pending.order &&
        !current.pending.session
          ? { ...current, pending: null }
          : null,
      );
    if (checkoutEnabled && renewable(state))
      return syncSubscription(key, state.subscription.id);
    return state;
  }

  const offer = (state) => {
    const term = active(state);
    return term
      ? {
          plan: term.plan.name,
          renews: Boolean(renewable(state)),
          remaining: Math.max(0, term.plan.tailoringRuns - term.used),
          expiresAt: new Date(term.end * 1000).toISOString(),
        }
      : {
          plan: free.name,
          remaining: Math.max(0, free.tailoringRuns - state.freeUsed),
          expiresAt: null,
        };
  };

  async function checkout(key, planId) {
    const plan = sellable.get(planId);
    if (!plan) throw billingError(400, "Choose an available paid plan.");
    await refresh(key);
    const state = await change(key, (current) => {
      if (active(current) || renewable(current))
        throw billingError(409, "Your account already has a paid plan.");
      if (current.pending?.session || current.pending?.end > now()) return;
      return {
        ...current,
        pending: {
          order: randomUUID(),
          end: now() + 3600,
          plan: { ...plan, currency: catalog.currency.toLowerCase() },
        },
      };
    });
    const pending = state.pending;
    if (pending.plan.id !== planId)
      throw billingError(409, "Finish or cancel your existing checkout first.");
    const purchase = pending.plan;
    const subscription = recurring(purchase);
    const fields = {
      mode: subscription ? "subscription" : "payment",
      success_url: returnUrl,
      cancel_url: returnUrl,
      expires_at: pending.end,
      "payment_method_types[0]": "card",
      "metadata[owner]": key,
      "metadata[order]": pending.order,
      "line_items[0][quantity]": 1,
      "line_items[0][price_data][currency]": purchase.currency,
      "line_items[0][price_data][unit_amount]": purchase.priceMinor,
      "line_items[0][price_data][product_data][name]": `Folio ${purchase.name}`,
      ...(subscription
        ? {
            "line_items[0][price_data][recurring][interval]": purchase.billing,
            "subscription_data[metadata][owner]": key,
          }
        : { customer_creation: "always" }),
    };
    if (state.customer) {
      fields.customer = state.customer;
      delete fields.customer_creation;
    }
    if (pending.session) {
      const session = await stripe(`checkout/sessions/${pending.session}`);
      if (session.status !== "open")
        throw billingError(
          409,
          "This checkout is no longer open. Refresh billing.",
        );
      return { url: session.url };
    }
    const session = await stripe("checkout/sessions", fields, pending.order);
    await change(key, (current) =>
      current.pending?.order === pending.order && !current.pending.session
        ? { ...current, pending: { ...pending, session: session.id } }
        : null,
    );
    return { url: session.url };
  }

  async function redeem(key, code) {
    if (typeof code !== "string" || code.length > 160)
      throw billingError(400, "Enter a valid partner code.");
    const digest = hash(code.trim());
    const plan = Object.hasOwn(partnerCodes, digest) && partnerCodes[digest];
    if (
      !plan ||
      !Number.isSafeInteger(plan.durationDays) ||
      plan.durationDays < 1 ||
      !Number.isSafeInteger(plan.tailoringRuns) ||
      plan.tailoringRuns < 1
    )
      throw billingError(400, "This partner code is unavailable.");
    await refresh(key);
    const state = (await store.get(key, recordId)) || empty;
    if (state.redeemed?.includes(digest)) return offer(state);
    if (active(state) || renewable(state) || state.pending)
      throw billingError(409, "Finish your existing plan or checkout first.");
    await change(`partner:${digest}`, (claim) => {
      if (claim.owner && claim.owner !== key)
        throw billingError(400, "This partner code is unavailable.");
      if (claim.owner) return;
      return { ...claim, owner: key };
    });
    const updated = await change(key, (current) => {
      if (current.redeemed?.includes(digest)) return;
      if (active(current) || renewable(current) || current.pending)
        throw billingError(409, "Finish your existing plan or checkout first.");
      return {
        ...current,
        redeemed: [...(current.redeemed || []), digest],
        term: {
          id: digest,
          plan: { ...plan, name: "Partner access" },
          end: now() + plan.durationDays * day,
          used: 0,
        },
      };
    });
    return offer(updated);
  }

  return {
    async route({ method, path, body, user }) {
      const key = accountKey(user);
      const exempt = isExempt(user);
      if (path === "/api/billing" && method === "GET") {
        if (exempt)
          return {
            enabled: true,
            exempt: true,
            plan: "Directory access",
            checkoutEnabled: false,
          };
        const state = await refresh(key);
        return {
          enabled: true,
          checkoutEnabled,
          locale: catalog.locale,
          currency: catalog.currency,
          plans: [...sellable.values()],
          ...offer(state),
          canManage: Boolean(
            checkoutEnabled && state.customer && portalConfiguration,
          ),
          pending: Boolean(checkoutEnabled && state.pending?.session),
          pendingPlan: state.pending?.plan.id || null,
          canPurchase: checkoutEnabled && !active(state) && !renewable(state),
        };
      }
      if (exempt)
        throw billingError(
          409,
          "Directory access doesn't require a paid plan.",
        );
      if (!checkoutEnabled)
        throw billingError(503, "Paid plans are currently unavailable.");
      if (path === "/api/billing/checkout" && method === "POST")
        return checkout(key, body?.plan);
      if (path === "/api/billing/portal" && method === "POST") {
        const state = await store.get(key, recordId);
        if (!state?.customer || !portalConfiguration)
          throw billingError(409, "The customer portal is unavailable.");
        const portal = await stripe("billing_portal/sessions", {
          customer: state.customer,
          configuration: portalConfiguration,
          return_url: returnUrl,
        });
        return { url: portal.url };
      }
      if (path === "/api/billing/cancel-checkout" && method === "POST") {
        const state = await refresh(key);
        if (state.pending?.session) {
          await stripe(`checkout/sessions/${state.pending.session}/expire`, {});
          await syncCheckout(key, state);
        }
        return { canceled: true };
      }
      if (path === "/api/billing/redeem" && method === "POST")
        return redeem(key, body?.code);
      throw billingError(404, "Billing action not found.");
    },
    async beforeClosure(user) {
      if (isExempt(user)) return;
      const state = await refresh(accountKey(user));
      if (renewable(state) || state.pending)
        throw billingError(
          409,
          "End your renewing plan or open checkout in Billing before closing your account.",
        );
    },
    async reserve(user) {
      if (isExempt(user)) return;
      const key = accountKey(user);
      const current = await store.get(key, recordId);
      if (
        current &&
        !active(current) &&
        (current.pending?.session || renewable(current))
      )
        await refresh(key);
      let termId;
      await change(key, (state) => {
        const term = active(state);
        if (offer(state).remaining < 1)
          throw billingError(
            402,
            checkoutEnabled
              ? "You have used all your tailoring runs. Open Billing to view your plan."
              : "You have used all your tailoring runs. You can still track applications and export saved documents.",
          );
        termId = term?.id;
        return term
          ? { ...state, term: { ...term, used: term.used + 1 } }
          : { ...state, freeUsed: state.freeUsed + 1 };
      });
      return () =>
        change(key, (state) => {
          if (!termId)
            return { ...state, freeUsed: Math.max(0, state.freeUsed - 1) };
          if (state.term?.id === termId)
            return {
              ...state,
              term: { ...state.term, used: Math.max(0, state.term.used - 1) },
            };
        });
    },
    async webhook(raw, signature) {
      if (!checkoutEnabled) throw billingError(404, "Not found.");
      const event = verifyWebhook(raw, signature, secret, now());
      const object = event.data?.object;
      if (
        ["checkout.session.completed", "checkout.session.expired"].includes(
          event.type,
        )
      ) {
        const key = object?.metadata?.owner;
        if (!/^billing:[a-f0-9]{64}$/.test(key || "")) return;
        const state = await store.get(key, recordId);
        if (state?.pending?.order !== object.metadata.order) return;
        // Stripe can deliver before the checkout response is stored.
        const bound = await change(key, (current) =>
          current.pending?.order === object.metadata.order &&
          !current.pending.session
            ? {
                ...current,
                pending: { ...current.pending, session: object.id },
              }
            : null,
        );
        if (bound.pending?.session === object.id) {
          await syncCheckout(key, bound);
          return;
        }
      }
      if (
        [
          "customer.subscription.updated",
          "customer.subscription.deleted",
          "invoice.paid",
        ].includes(event.type)
      ) {
        const id =
          event.type === "invoice.paid"
            ? stripeId(object?.subscription)
            : object?.id;
        if (!id) return;
        const subscription =
          event.type === "invoice.paid"
            ? await stripe(`subscriptions/${id}`)
            : object;
        const key = subscription.metadata?.owner;
        if (/^billing:[a-f0-9]{64}$/.test(key || ""))
          await syncSubscription(
            key,
            id,
            event.type === "invoice.paid" ? object : undefined,
          );
      }
    },
  };
}
