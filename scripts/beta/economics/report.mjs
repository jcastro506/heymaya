import { CHANNELS, DAYS, PLAN } from "./inputs.mjs";
import { forecast } from "./model.mjs";
import { creditSpend, economics, watchCost } from "./units.mjs";

export const CANDIDATE = { people: 1000, price: 29.99, channel: "apple15", pack: "bulk" };
export const PRICES = [9.99, 14.99, 19, 19.99, 24.99, 29.99, 34.99];
export function priceGrid(target = 0.6) {
  return PRICES.map((price) => {
    const result = { price };
    for (const channel of Object.keys(CHANNELS)) {
      if (channel === "pilot") continue;
      result[channel] = economics(0, 1, channel, price, target).budgetPerPayer;
    }
    return result;
  });
}

export function overlapGrid() {
  const cases = [];
  for (const overlap of ["high", "low", "none"])
    for (const quiet of ["steady", "recent", "active"]) {
      const row = watchCost(2500, overlap, quiet);
      cases.push({
        overlap,
        quiet,
        ...row,
        retail: creditSpend(row.calls, "retail"),
        bulk: creditSpend(row.calls, "bulk"),
      });
    }
  return cases;
}

export function definedCases() {
  const cases = [];
  const add = (name, options) => cases.push({ name, ...forecast(options) });
  add("pilot 5", { channel: "pilot", people: 5, stagger: false });
  add("pilot 15", { channel: "pilot", people: 15, stagger: false });
  add("pilot 5-15-50", { channel: "pilot" });
  add("pilot 50 at once", { channel: "pilot", stagger: false });
  add("pilot 50 heavy", { channel: "pilot", stagger: false, profile: "heavy" });
  add("pilot adverse", {
    channel: "pilot",
    stagger: false,
    profile: "tail",
    retry: 0.25,
    peakFactor: 4,
    infraFactor: 2,
    contactReserve: 2,
  });
  for (const people of [50, 200, 1000, 2500]) {
    for (const pack of ["retail", "bulk"]) add("scale " + people + " " + pack, { ...CANDIDATE, people, pack });
  }
  for (const profile of ["light", "typical", "heavy", "spike", "tail"]) add(profile, { ...CANDIDATE, profile });
  for (const channel of ["apple30", "apple15", "stripe"])
    for (const price of [19.99, 24.99, 29.99]) {
      add(channel + " " + price, { ...CANDIDATE, channel, price });
    }
  const variations = {
    "new launch": { newShare: 1 },
    "no new members": { newShare: 0 },
    "15% comped": { payerShare: 0.85 },
    "50% engaged": { utilization: 0.5 },
    "all connected": { zernioShare: 1 },
    "no connections": { zernioShare: 0 },
    "download every video": { detailCredits: 10 },
    "writer promotion": { writerFactor: 1 },
    "December rates": { writerFactor: 1, start: "2026-12-01" },
    "no billed retries": { retry: 0 },
    "25% extra bills": { retry: 0.25 },
    "half links reusable": { publicReuse: 0.5 },
    "no scout examples": { scoutCandidates: 0 },
    "two fresh scout examples": { scoutCandidates: 2 },
    "two shared scout examples": { scoutCandidates: 2, scoutMetadataReuse: 0.25, scoutObservationReuse: 0.75 },
    "finish at 1 fps": { finishFps: 1 },
    "finish maximum output": { shortShare: 1, shortSeconds: 15, finishOutput: 3200 },
    "Deals shared topics": { topicCount: 8 },
    "Deals high frequency": { profile: "light", choiceShare: 1, weeklyShare: 0, extraManualChecks: 90,
      choiceOutput: 3260, topicCount: 8 },
    "all new custom shots": { newShare: 1, firstShotAttempts: 1, firstShotOutput: 3460 },
    "small model routing x6": { classifierFactor: 6 },
    "scale 50000 with topics": { people: 50_000, topicCount: 8, channel: "apple30" },
    "tail 50000 with topics": { people: 50_000, topicCount: 8, channel: "apple30", profile: "tail" },
    "upper sharing": { overlap: "high", topicOverlap: "high" },
    "all distinct active": { overlap: "none", quiet: "active" },
    "slower background": { cadence: "conserve" },
    "slower tail": { cadence: "conserve", profile: "tail" },
    "acquisition $12": { acquisition: 12 },
    "larger hosting": { infraFactor: 3 },
    "contact reserve $2": { contactReserve: 2 },
    "multiple shocks": {
      profile: "tail",
      pack: "retail",
      channel: "apple30",
      overlap: "none",
      quiet: "active",
      newShare: 0.5,
      zernioShare: 0.75,
      peakFactor: 4,
      retry: 0.25,
      infraFactor: 3,
      contactReserve: 2,
      acquisition: 12,
    },
  };
  for (const [name, change] of Object.entries(variations)) add(name, { ...CANDIDATE, ...change });
  return { revision: 2, cases, overlap: overlapGrid(), budgets: priceGrid() };
}

const fmt = (n, d = 2) =>
  n === null ? "—" : n.toLocaleString("en-US", { maximumFractionDigits: d, minimumFractionDigits: d });
const pct = (n) => (n === null ? "—" : fmt(100 * n, 1) + "%");
function table(headers, rows) {
  const sizes = headers.map((h, i) => Math.max(h.length, ...rows.map((row) => row[i].length)));
  return [headers, ...rows]
    .map((row) => row.map((value, i) => (i ? value.padStart(sizes[i]) : value.padEnd(sizes[i]))).join("  "))
    .join("\n");
}
function costs(rows) {
  return table(
    ["Scenario", "Service", "Cash*", "Per seat", "Net**", "Margin", "Break even", "Target price"],
    rows.map((r) => [
      r.name,
      fmt(r.serviceUsd),
      fmt(r.cash.ifMembershipPaidAlready),
      fmt(r.servicePerSeat),
      fmt(r.finance.afterAcquisitionUsd),
      pct(r.finance.marginOnGross),
      fmt(r.finance.breakEvenPrice),
      fmt(r.finance.requiredPrice),
    ]),
  );
}
export function renderReport(report) {
  return [
    "Maya · one membership · " + DAYS + " days · USD · scenario estimates only",
    "The pilot is free. Other cases use a conditional 15% Apple rate and $29.99 unless labeled.",
    "Variations start from 1,000 seats, mixed use and bulk credits. Target is 60% of gross billings.",
    "Service includes reserves. *Cash includes credit purchases and acquisition, assuming Apple enrollment paid.",
    "**Net is after acquisition. Margin and price thresholds exclude acquisition. An em dash means no applicable result.",
    "Linq contact pricing, provider invoices and support cost remain unverified. See docs/beta/ECONOMICS.md.",
    "",
    costs(report.cases),
    "",
    "Watchlist only · 2,500 people, 10,000 subscriptions · before retries",
    table(
      ["Overlap", "Quiet", "Handles", "Calls", "Avoided", "Retail", "Bulk"],
      report.overlap.map((r) => [
        r.overlap,
        r.quiet,
        fmt(r.distinctHandles, 0),
        fmt(r.calls, 0),
        fmt(r.avoidedBySharing, 0),
        fmt(r.retail.usageUsd),
        fmt(r.bulk.usageUsd),
      ]),
    ),
    "",
    "Maximum service spend per payer for the target margin",
    table(
      ["Sticker", "Apple 30%", "Apple 15%", "Stripe"],
      report.budgets.map((row) => [fmt(row.price), fmt(row.apple30, 4), fmt(row.apple15, 4), fmt(row.stripe, 5)]),
    ),
  ].join("\n");
}
export function renderSingle(r) {
  return [
    "Maya · scenario estimate · " + r.inputs.people + " people · " + r.inputs.channel + " · USD",
    r.inputs.channel === "pilot"
      ? "The pilot is free. Price and margin do not apply."
      : "Target " +
        pct(r.inputs.target) +
        " of gross billings before acquisition, with " +
        fmt(PLAN.phoneBusiness) +
        " as the default phone plan.",
    costs([{ name: "Custom", ...r }]),
    "*Cash assumes the Apple membership has already been paid. **Net includes acquisition.",
    "Variable " +
      fmt(r.overhead.variableUsd) +
      ", fixed " +
      fmt(r.overhead.fixedUsd) +
      ", reserves " +
      fmt(r.overhead.reserveUsd),
    "Included model spend for custom first shots $" + fmt(r.work.firstShotUsd, 4) +
      ", opportunity choices $" + fmt(r.work.choiceUsd, 4) +
      ", extra draft frames $" + fmt(r.work.extraFramesUsd, 4) + ".",
    "Shared Deals searches " + fmt(r.work.sharedTopicCredits) +
      " basic credits across the deployment, before allowances.",
    "Scout examples " + fmt(r.work.scoutCandidates) + " including hits, " +
      fmt(r.work.scoutMetadataReads) + " fresh lookups and " + fmt(r.work.scoutWatches) + " fresh watches.",
    "Credits " +
      fmt(r.scrape.expectedCredits) +
      ", " +
      fmt(r.scrape.packs, 0) +
      " packs, " +
      fmt(r.scrape.cashUsd) +
      " upfront.",
    ...r.pending,
    ...r.exclusions,
  ].join("\n");
}
