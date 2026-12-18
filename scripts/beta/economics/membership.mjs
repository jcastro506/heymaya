#!/usr/bin/env node
/** Offline four-supplier contribution model. No live prices, charges or creator data. */
import { pathToFileURL } from "node:url";
import { parse } from "./index.mjs";
import { forecast } from "./model.mjs";
import { check, inRange } from "./units.mjs";

const PLAN = {
  price: 19.99, people: 1000, payerShare: 1, zernioShare: 0.2,
  profile: "mixed", start: "2027-01-01", writerFactor: 2, pack: "bulk",
  target: 0.60,
};
const OPTIONS = new Set([
  ...Object.keys(PLAN), "phoneQuote", "contactReserve", "additionalLine",
  "peakFactor", "openingCredits", "newShare", "overlap", "retry", "detailCredits",
  "scoutMetadataReuse", "scoutObservationReuse", "publicReuse",
]);

// Round minimum prices up to a chargeable cent. Keep fractional costs until display.
const minimum = value => Math.ceil(value * 100 - 1e-8) / 100;

function supplierCosts({ variable, fixed, reserves }, sharedTest = false) {
  return {
    models: variable.openRouter + variable.googleWatch + variable.googleEmbedding,
    zernio: variable.zernio,
    scrapeCreators: variable.scrape,
    linq: sharedTest ? 0 : fixed.phone + reserves.perContact + reserves.lines,
  };
}

// A personal developer test has no revenue. Never subsidize paid members with
// the free line or multiply shared lines to project a business rollout.
export function sharedTest(contacts) {
  inRange(contacts, 1, 20, "shared test contacts (1–20)", true);
  const r = forecast({
    channel: "pilot", people: contacts, stagger: false, pack: "retail",
    start: PLAN.start, profile: PLAN.profile, writerFactor: PLAN.writerFactor, zernioShare: PLAN.zernioShare,
  });
  const costs = supplierCosts(r.overhead, true);
  const cost = costs.models + costs.zernio + costs.scrapeCreators + costs.linq;
  return {
    mode: "shared-test", contacts, start: r.inputs.start, connected: r.connected,
    costs, cost, revenue: 0, margin: null, costWithPackPurchases: cost - costs.scrapeCreators + r.scrape.cashUsd,
  };
}

export function membership(options = {}) {
  check(options && typeof options === "object" && !Array.isArray(options), "Expected assumptions");
  for (const key of Object.keys(options)) check(OPTIONS.has(key), "Unsupported membership assumption");
  const r = forecast({ ...PLAN, ...options });
  const { price, people, target, profile, pack, writerFactor, phoneQuote, start } = r.inputs;
  check(target < 1, "Target must be less than 100%");

  // Share workload assumptions with the older full-service forecast, never
  // its subtotal, fee model, router funding charge or operating reserves.
  const { fixed, variable, reserves } = r.overhead;
  const costs = supplierCosts(r.overhead);
  const cost = costs.models + costs.zernio + costs.scrapeCreators + costs.linq;
  const payers = r.finance.payers;
  const revenue = price * payers;
  const left = revenue - cost;
  const headroom = revenue * (1 - target) - cost;
  return {
    start, price, people, payers, profile, writerFactor, pack, target,
    connected: r.connected, checkCustomTerms: r.connected > 2000,
    models: { routed: variable.openRouter, video: variable.googleWatch, embeddings: variable.googleEmbedding },
    linq: {
      quoted: phoneQuote !== null, estimatedLines: r.lines, peakDailyParts: r.work.peakParts,
      monthlyParts: Math.round(r.work.parts), baseOrQuote: fixed.phone,
      contacts: reserves.perContact, additionalLines: reserves.lines,
    },
    scrape: r.scrape,
    costs, cost, revenue, left, margin: left / revenue, costPerMember: cost / payers,
    breakEvenPrice: minimum(cost / payers),
    breakEvenPayers: Math.ceil(cost / price - 1e-8),
    targetPrice: minimum(cost / payers / (1 - target)),
    headroom,
    // A negative allowance means even free messaging misses the target.
    maxLinqForTarget: headroom + costs.linq,
    costWithPackPurchases: cost - costs.scrapeCreators + r.scrape.cashUsd,
  };
}

export function runMembership(args) {
  if (args.length === 1 && args[0] === "--help")
    return [
      "node scripts/beta/economics/membership.mjs [--json] [--name=value ...]",
      "Four suppliers only. USD per 30 days. Shares are fractions. See docs/beta/MEMBERSHIP.md.",
      "For an isolated developer test only, run --shared-test=2 [--json] without other overrides.",
      "Use --phoneQuote for a complete monthly Linq quote, replacing base, line and contact allowances.",
      "Options include " + [...OPTIONS].join(", "),
      JSON.stringify(PLAN, null, 2),
    ].join("\n");
  const money = n => n.toLocaleString("en-US", { style: "currency", currency: "USD" });
  const shared = args.find(arg => arg.startsWith("--shared-test="));
  if (shared) {
    check(/^--shared-test=[1-9][0-9]?$/.test(shared) && (args.length === 1 ||
      (args.length === 2 && args.includes("--json"))), "Run --shared-test=1 through 20 alone or with --json");
    const r = sharedTest(Number(shared.split("=")[1]));
    if (args.includes("--json")) return JSON.stringify(r, null, 2);
    return [
      "Free shared line · " + r.contacts + " test contacts · 30 days from " + r.start,
      "Models " + money(r.costs.models) + " · Zernio " + money(r.costs.zernio) +
        " · ScrapeCreators " + money(r.costs.scrapeCreators) + " · Linq $0.00",
      "Estimated use " + money(r.cost) + " · with pack purchases " + money(r.costWithPackPurchases),
      "Personal testing only · inbound first · no revenue",
    ].join("\n");
  }
  const { options, json } = parse(args);
  const r = membership(options);
  if (json) return JSON.stringify(r, null, 2);
  return [
    "Estimated 30 days from " + r.start + " · " + r.profile + " · four suppliers only",
    r.payers + " paying of " + r.people + " active × " + money(r.price) + " = " + money(r.revenue),
    "Models " + money(r.costs.models) + " · Zernio " + money(r.costs.zernio) + " (" + r.connected + " connected)",
    "ScrapeCreators " + money(r.costs.scrapeCreators) + " consumed · " + money(r.scrape.cashUsd) + " in pack purchases",
    "Linq " + money(r.costs.linq) + (r.linq.quoted ? " quoted" : " estimated") +
      " · projected lines " + r.linq.estimatedLines + " · peak daily parts " + r.linq.peakDailyParts,
    "Total " + money(r.cost) + " · " + money(r.costPerMember) + " per payer · break-even " + money(r.breakEvenPrice),
    "Remaining " + money(r.left) + " (" + (100 * r.margin).toFixed(2) + "%) before all other costs",
    "For " + Number((100 * r.target).toFixed(4)) + "% remaining, charge at least " + money(r.targetPrice) +
      (r.maxLinqForTarget < 0 ? " · current price misses target even with free messaging"
        : " · Linq ceiling at current price " + money(Math.floor(r.maxLinqForTarget * 100 + 1e-8) / 100)),
    ...(r.checkCustomTerms ? ["Using self-service Zernio rates. Check any custom agreement."] : []),
    ...(r.scrape.checkVolumeQuote ? ["Check ScrapeCreators volume pricing before buying credits."] : []),
  ].join("\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.stdout.write(runMembership(process.argv.slice(2)) + "\n");
  } catch (error) {
    console.error(error instanceof RangeError ? error.message : "Membership forecast failed");
    process.exitCode = 1;
  }
}
