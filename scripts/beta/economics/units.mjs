import { CHANNELS, DAYS, PACKS, PRICE_CHANGE, TOKENS } from "./inputs.mjs";

export function check(condition, message) {
  if (!condition) throw new RangeError(message);
}
export function inRange(x, min, max, label, integral = false) {
  check(Number.isFinite(x) && x >= min && x <= max && (!integral || Number.isSafeInteger(x)), "Invalid " + label);
  return x;
}
export function utc(day) {
  check(typeof day === "string" && /^20\d{2}-\d\d-\d\d$/.test(day), "Expected a UTC day YYYY-MM-DD");
  const ms = Date.parse(day + "T00:00:00.000Z");
  check(Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === day, "Invalid calendar date");
  return ms;
}
export function tokenPrice(model, input, output, audio = 0, day = "2026-12-17") {
  check(Object.hasOwn(TOKENS, model), "Unpriced model");
  inRange(input, 0, 100_000_000, "prompt tokens", true);
  inRange(output, 0, 100_000_000, "completion tokens", true);
  inRange(audio, 0, input, "audio tokens", true);
  check(input + output > 0, "Missing token usage");
  const [prompt, reply, speech = prompt] = TOKENS[model];
  check(reply > 0 || output === 0, "Unexpected completion");
  const scale = model === "gemini-3.8-flash" && utc(day) >= PRICE_CHANGE ? 2 : 1;
  return (((input - audio) * prompt + audio * speech + output * reply) * scale) / 1e6;
}

// Usage and cash have different answers with prepaid credits. No expiration
// assumed. A prepaid balance cannot erase consumed credits from the margin.
export function creditSpend(credits, pack, opening = 0) {
  inRange(credits, 0, 1e12, "expected credits");
  inRange(opening, 0, 1e12, "opening credits", true);
  check(Object.hasOwn(PACKS, pack), "Invalid credit pack");
  const p = PACKS[pack];
  // Adding 30 days of fractional demand can land a few ULP above a
  // whole number. Never buy an entire pack to cover a rounding artifact.
  const nearest = Math.round(credits);
  const consumption =
    nearest > 0 && Math.abs(credits - nearest) <= 64 * Number.EPSILON * credits ? nearest : Math.ceil(credits);
  const packs = Math.ceil(Math.max(0, consumption - opening) / p.credits);
  return {
    expectedCredits: credits,
    provisionedUnits: consumption,
    usdPerCredit: p.usd / p.credits,
    usageUsd: credits * (p.usd / p.credits),
    openingCredits: opening,
    packs,
    cashUsd: packs * p.usd,
    closingCredits: opening + packs * p.credits - consumption,
    checkVolumeQuote: consumption >= 1_000_000,
  };
}
export function connectedCost(n) {
  inRange(n, 0, 1_000_000, "connected accounts", true);
  return 6 * Math.max(0, Math.min(10, n) - 2) + 3 * Math.max(0, Math.min(100, n) - 10) + Math.max(0, n - 100);
}

// Corresponds to scripts/beta/local/qaScale.ts.template. The four handle
// namespaces are disjoint. Topic groups are a separate assumption by market.
// idle represents days the last namespace already qualifies for a 24h TTL.
export function watchCost(people, overlap, quiet, days = DAYS, checks = 4) {
  inRange(people, 1, 50_000, "watchlist people", true);
  inRange(days, 1, DAYS, "days", true);
  check(["high", "low", "none"].includes(overlap), "Invalid overlap");
  check(["steady", "recent", "active"].includes(quiet), "Invalid quiet-account case");
  check([2, 4].includes(checks), "Invalid active polling count");
  const active =
    overlap === "high"
      ? 1 + Math.min(10, people) + Math.min(25, people)
      : overlap === "low"
        ? Math.min(100, people) + 2 * people
        : 3 * people;
  const idle = overlap === "high" ? Math.min(5, people) : people;
  const singlePass = active + idle;
  const dailyDays = quiet === "active" ? 0 : quiet === "recent" ? Math.max(0, days - 21) : days;
  const idleChecks = checks * (days - dailyDays) + dailyDays;
  const calls = checks * days * active + idleChecks * idle;
  const unshared = checks * days * 3 * people + idleChecks * people;
  return {
    subscriptions: 4 * people,
    distinctHandles: singlePass,
    dailyHandlesAtEnd: dailyDays ? idle : 0,
    fastHandlesAtEnd: dailyDays ? active : singlePass,
    checks,
    dailyDays,
    calls,
    unshared,
    avoidedBySharing: unshared - calls,
    avoidedBySlowerPolling: checks * days * singlePass - calls,
  };
}
export function topicGroups(n, overlap) {
  inRange(n, 1, 50_000, "keyword participants", true);
  check(["high", "low", "none"].includes(overlap), "Invalid topic overlap");
  if (overlap === "high") return Math.min(16, 4 * n);
  if (overlap === "low") return 3 * n + Math.min(100, n);
  return 4 * n;
}

export function fees(channel, price) {
  check(Object.hasOwn(CHANNELS, channel), "Invalid payment route");
  inRange(price, 0, 10000, "monthly price");
  check((channel === "pilot") === (price === 0), "Pilot must be free and paid plans must have a positive price");
  const f = CHANNELS[channel];
  return f.flat + price * f.rate;
}
// Target is the fraction of gross billings available AFTER service costs,
// modeled reserves and payment fees. Round required sticker prices up.
export function economics(cost, payers, channel, price, target) {
  inRange(cost, 0, 1e12, "service cost");
  inRange(payers, 0, 50_000, "payers", true);
  inRange(target, 0, 1, "target margin");
  const fee = fees(channel, price);
  check((channel === "pilot") === (payers === 0), "Invalid paying population");
  const unit = price - fee;
  const grossUsd = payers * price;
  const feeUsd = payers * fee;
  const afterPaymentUsd = grossUsd - feeUsd,
    balanceUsd = afterPaymentUsd - cost;
  const { rate, flat } = CHANNELS[channel];
  const available = 1 - rate - target;
  const required = (margin) =>
    payers && 1 - rate - margin > 1e-10
      ? Math.ceil((100 * (cost / payers + flat)) / (1 - rate - margin) - 1e-8) / 100
      : null;
  return {
    payers,
    grossUsd,
    feeUsd,
    afterPaymentUsd,
    balanceUsd,
    marginOnGross: grossUsd > 0 ? balanceUsd / grossUsd : null,
    breakEvenPayers: unit > 0 ? Math.ceil(cost / unit - 1e-10) : null,
    targetPayers:
      payers && available * price - flat > 1e-10 ? Math.ceil(cost / (available * price - flat) - 1e-10) : null,
    breakEvenPrice: required(0),
    requiredPrice: required(target),
    // Negative means the target is impossible even at zero service cost.
    budgetPerPayer: payers ? available * price - flat : null,
    headroomUsd: payers ? payers * (available * price - flat) - cost : null,
    passesPlanningTarget: payers ? balanceUsd + 1e-8 >= target * grossUsd : null,
  };
}
