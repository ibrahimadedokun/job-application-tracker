export function mountBilling(panel, request) {
  let disposed = false;
  let busy = false;
  let current;
  let code = "";

  function element(parent, tag, text, className) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (className) node.className = className;
    parent.append(node);
    return node;
  }

  function button(parent, label, action, style = "secondary") {
    const node = element(parent, "button", label, style);
    node.type = "button";
    node.disabled = busy;
    node.onclick = () => run(action);
    return node;
  }

  const post = (action, body) =>
    request(`/api/billing/${action}`, "POST", body);
  const load = async () => {
    current = await request("/api/billing");
  };

  function render(error) {
    if (disposed) return;
    panel.replaceChildren();
    if (error)
      element(panel, "p", error, "error").setAttribute("role", "alert");
    if (!current) {
      if (busy)
        element(panel, "p", "Loading billing…").setAttribute("role", "status");
      else button(panel, "Retry", load);
      return;
    }
    if (!current.enabled) {
      element(panel, "p", "Billing is unavailable on this deployment.");
      element(panel, "a", "View plans and pricing").href =
        "/pricing/index.html";
      return;
    }
    if (current.checkoutEnabled)
      element(panel, "p", "Stripe test mode. Use a Stripe test card.");
    element(panel, "h2", current.plan);
    if (current.exempt) {
      element(panel, "p", "This account has no plan limit on tailoring runs.");
      return;
    }
    const expires = current.expiresAt
      ? ` · ${current.renews ? "Paid through" : "Access ends"} ${new Date(current.expiresAt).toLocaleString()}`
      : "";
    element(
      panel,
      "p",
      `${current.remaining} tailoring runs remaining${expires}`,
    );
    if (!current.checkoutEnabled) {
      element(panel, "p", "Paid upgrades are currently unavailable.");
      element(panel, "a", "View plans and pricing").href =
        "/pricing/index.html";
      return;
    }
    const actions = element(panel, "div", null, "account-actions");
    button(actions, "Refresh billing", load);
    if (current.canManage)
      button(actions, "Manage billing and cancellation", async () => {
        const { url } = await post("portal");
        if (!disposed) location.assign(url);
      });
    if (current.pending) {
      element(
        panel,
        "p",
        "A Stripe checkout is open. You can resume it or cancel it.",
      );
      button(actions, "Cancel open checkout", async () => {
        await post("cancel-checkout");
        await load();
      });
    }
    if (!current.canPurchase) return;
    const offers = element(panel, "div", null, "billing-offers");
    const money = new Intl.NumberFormat(current.locale, {
      style: "currency",
      currency: current.currency,
    });
    const units = 10 ** money.resolvedOptions().maximumFractionDigits;
    for (const plan of current.plans) {
      if (current.pendingPlan && current.pendingPlan !== plan.id) continue;
      const card = element(offers, "section");
      element(card, "h3", plan.name);
      const price = money.format(plan.priceMinor / units);
      const period = {
        week: "per week · renews weekly",
        month: "per month · renews monthly",
        pass: `once · ${plan.durationDays} days`,
      }[plan.billing];
      element(card, "p", `${price} ${period}`);
      element(
        card,
        "p",
        `${plan.tailoringRuns} tailoring runs per ${{ week: "billing week", month: "billing month", pass: "pass" }[plan.billing]}`,
      );
      button(
        card,
        current.pending ? "Resume Stripe checkout" : `Choose ${plan.name}`,
        async () => {
          const { url } = await post("checkout", { plan: plan.id });
          if (!disposed) location.assign(url);
        },
        "primary",
      );
    }
    if (current.pendingPlan) return;
    const form = element(panel, "form", null, "billing-redeem");
    const label = element(form, "label", "Partner access code");
    const input = element(label, "input");
    input.required = true;
    input.maxLength = 160;
    input.autocomplete = "off";
    input.value = code;
    input.disabled = busy;
    input.oninput = () => {
      code = input.value;
    };
    const submit = element(form, "button", "Redeem code", "secondary");
    submit.disabled = busy;
    form.onsubmit = (event) => {
      event.preventDefault();
      void run(async () => {
        await post("redeem", { code });
        code = "";
        await load();
      });
    };
  }

  async function run(action) {
    if (busy || disposed) return;
    busy = true;
    render();
    let failure;
    try {
      await action();
    } catch (error) {
      failure = error.message;
    } finally {
      busy = false;
      render(failure);
    }
  }

  void run(load);
  return () => {
    disposed = true;
    panel.replaceChildren();
  };
}
