const periods = {
  free: () => "Included once per account",
  pass: ({ durationDays }) => `Valid for ${durationDays} days · no renewal`,
  week: () => "Renews weekly",
  month: () => "Renews monthly",
  partner: () =>
    "Prepaid access for careers teams, coaches and outplacement firms",
};

const allowancePeriods = {
  free: " per account",
  pass: " per pass",
  week: " per billing week",
  month: " per billing month",
  partner: " per participant",
};

function append(parent, tag, content, className) {
  const element = document.createElement(tag);
  element.textContent = content;
  if (className) element.className = className;
  parent.append(element);
  return element;
}

function renderPlans({ locale, currency, plans, partnerContactUrl }) {
  const money = new Intl.NumberFormat(locale, { style: "currency", currency });
  const minorUnit = 10 ** money.resolvedOptions().maximumFractionDigits;
  const number = new Intl.NumberFormat(locale);
  const cards = document.createDocumentFragment();

  for (const plan of plans) {
    const card = document.createElement("section");
    append(card, "h2", plan.name);
    const price =
      plan.priceMinor === null
        ? "Custom pricing"
        : money.format(plan.priceMinor / minorUnit);
    const interval =
      { week: " / week", month: " / month", pass: " once" }[plan.billing] ?? "";
    append(
      card,
      "p",
      price + (plan.priceMinor === null ? "" : interval),
      "price",
    );
    append(card, "p", periods[plan.billing](plan));
    const count = plan.tailoringRuns;
    const allowance =
      count === null
        ? "Tailoring allowance agreed with your organisation"
        : `${number.format(count)} tailoring ${count === 1 ? "run" : "runs"}${allowancePeriods[plan.billing]}`;
    append(card, "p", allowance);
    if (plan.billing === "partner" && partnerContactUrl) {
      const url = new URL(partnerContactUrl);
      if (["https:", "mailto:"].includes(url.protocol)) {
        append(card, "a", "Enquire about partner access").href = url.href;
      }
    }
    cards.append(card);
  }

  document.querySelector("#plans").replaceChildren(cards);
}

const status = document.querySelector("#status");
try {
  const response = await fetch(new URL("./plans.json", import.meta.url));
  if (!response.ok) throw new Error("Pricing catalog unavailable");
  renderPlans(await response.json());
  status.hidden = true;
} catch {
  status.textContent =
    "Plans are temporarily unavailable. Please try again later.";
}
