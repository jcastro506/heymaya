import { describe, expect, it } from "vitest";
import { forecast } from "../../../scripts/beta/economics/model.mjs";
import { run } from "../../../scripts/beta/economics/index.mjs";
import { definedCases, CANDIDATE } from "../../../scripts/beta/economics/report.mjs";
import {
  watchCost,
  creditSpend,
  connectedCost,
  economics,
  fees,
  tokenPrice,
} from "../../../scripts/beta/economics/units.mjs";

describe("shared public reads", () => {
  // Independent construction of the three rosters in the scale fixture.
  it.each([
    ["high", 41, 4470, 4785, 4920],
    ["low", 7600, 687000, 844500, 912000],
    ["none", 10000, 975000, 1132500, 1200000],
  ] as const)("counts a unique public handle once in %s overlap", (overlap, distinct, steady, recent, active) => {
    const handles = new Set<string>();
    for (let i = 0; i < 2500; i++) {
      handles.add("one" + (overlap === "high" ? 0 : overlap === "low" ? i % 100 : i));
      handles.add("city" + (overlap === "high" ? i % 10 : i));
      handles.add("topic" + (overlap === "high" ? i % 25 : i));
      handles.add("quiet" + (overlap === "high" ? i % 5 : i));
    }
    expect(handles.size).toBe(distinct);
    const row = watchCost(2500, overlap, "steady");
    expect(row).toMatchObject({ subscriptions: 10000, distinctHandles: distinct, calls: steady, unshared: 975000 });
    expect(row.avoidedBySharing).toBe(975000 - steady);
    expect(row.avoidedBySlowerPolling).toBe(active - steady);
    expect(watchCost(2500, overlap, "recent").calls).toBe(recent);
    expect(watchCost(2500, overlap, "active").calls).toBe(active);
    const r = forecast({ people: 2500, overlap, topicOverlap: "high" });
    expect(r.work.watchReads).toBe(steady);
    expect(r.work.topics).toBe(16 * 30);
    expect(r.work.ownPages).toBe(2500 * 4 * 30);
  });
  it("accounts for both sharing and polling, never saving reads the unshared roster would already skip", () => {
    const one = watchCost(1, "high", "steady");
    expect(one).toMatchObject({ distinctHandles: 4, avoidedBySharing: 0, calls: 390 });
    expect(watchCost(2500, "high", "recent", 21).dailyDays).toBe(0);
    expect(watchCost(2500, "high", "recent", 22).dailyDays).toBe(1);
    expect(watchCost(2500, "none", "steady", 30, 2).calls).toBe(525000);
    expect(creditSpend(4470, "retail").usageUsd).toBeCloseTo(8.4036, 8);
    expect(creditSpend(975000, "bulk").usageUsd).toBeCloseTo(969.15, 8);
  });
  it("only a public hit avoids a watch, never a private draft", () => {
    const no = forecast({ profile: "typical", utilization: 1, publicReuse: 0 });
    const all = forecast({ profile: "typical", utilization: 1, publicReuse: 1 });
    expect(no.work.clips).toBeCloseTo(10000);
    expect(all.work.clips).toBeCloseTo(no.work.clips);
    expect(all.work.savedPublicWatches).toBeCloseTo(no.work.links);
    expect(no.work.watchSeconds - all.work.watchSeconds).toBeCloseTo(6000 * 35);
    expect(all.work.privateUploadGB).toBeCloseTo(no.work.privateUploadGB);
    expect(all.scrape.expectedCredits).toBeCloseTo(no.scrape.expectedCredits);
  });
});

describe("unit, cash and revenue math", () => {
  it("separates prepaid cash from consumed credits, including a partly used balance", () => {
    const r = creditSpend(25001, "retail");
    expect(r).toMatchObject({ cashUsd: 94, packs: 2, closingCredits: 24999 });
    expect(creditSpend(25001, "retail", 25000)).toMatchObject({ cashUsd: 47, packs: 1, closingCredits: 24999 });
    expect(creditSpend(25001, "retail", 25001)).toMatchObject({ cashUsd: 0, usageUsd: r.usageUsd });
    expect(creditSpend(500000, "bulk").usageUsd).toBeCloseTo(497, 9);
    expect(creditSpend(25000 * (1 + Number.EPSILON), "retail").packs).toBe(1);
    expect(creditSpend(25000.00001, "retail").packs).toBe(2);
    expect(creditSpend(1000001, "bulk")).toMatchObject({ packs: 3, checkVolumeQuote: true });
  });
  it("keeps graduated account charges beyond 2,000", () => {
    expect([0, 2, 3, 10, 20, 100, 101, 2000, 2001, 2500].map(connectedCost)).toEqual([
      0, 0, 6, 48, 78, 318, 319, 2218, 2219, 2718,
    ]);
  });
  it("uses gross billings as the denominator and rounds price thresholds up", () => {
    expect(fees("apple15", 20)).toBeCloseTo(3);
    expect(fees("apple30", 20)).toBeCloseTo(6);
    expect(fees("stripe", 20)).toBeCloseTo(1.02);
    const metrics = economics(6639.36, 1000, "apple15", 29.99, 0.6);
    expect(metrics.breakEvenPrice).toBe(7.82);
    expect(metrics.breakEvenPayers).toBe(261);
    expect(metrics.targetPayers).toBe(886);
    expect(metrics.requiredPrice).toBe(26.56);
    expect(metrics.budgetPerPayer).toBeCloseTo(7.4975);
    expect(metrics.marginOnGross).toBeCloseTo(0.85 - 6639.36 / 29990);
    expect(economics(6639.36, 1000, "apple15", 26.55, 0.6).passesPlanningTarget).toBe(false);
    expect(economics(6639.36, 1000, "apple15", 26.56, 0.6).passesPlanningTarget).toBe(true);
    expect(economics(100, 1, "apple30", 20, 0.7).requiredPrice).toBeNull();
    expect(economics(100, 1, "stripe", 0.1, 0.5).breakEvenPayers).toBeNull();
  });
  it("separates complimentary, engaged and newly acquired seats", () => {
    const r = forecast({
      people: 200,
      payerShare: 0.85,
      utilization: 0.5,
      newShare: 0.1,
      acquisition: 12,
      profile: "typical",
    });
    expect(r.finance.payers).toBe(170);
    expect(r.work.text).toBeCloseTo(6000);
    expect(r.work.ownPages).toBe(24000);
    expect(r.work.newVideos).toBeCloseTo(240);
    expect(r.finance.acquisitionUsd).toBe(240);
    expect(r.finance.afterAcquisitionUsd).toBeCloseTo(r.finance.balanceUsd - 240);
    expect(forecast({ people: 200, utilization: 0 }).serviceUsd).toBeGreaterThan(0);
    expect(forecast({ people: 200, newShare: 0 }).setupCostSubset).toBe(0);
  });
  it("models staged admission and an Apple renewal separately without manufacturing free margin", () => {
    const pilot = forecast({ channel: "pilot" });
    expect(pilot.work).toMatchObject({ arrivals: 50, peakNewAccounts: 35, creatorDays: 5 * 2 + 15 * 5 + 50 * 23 });
    expect(pilot.finance).toMatchObject({
      grossUsd: 0,
      feeUsd: 0,
      balanceUsd: -pilot.serviceUsd,
      payers: 0,
      marginOnGross: null,
      requiredPrice: null,
      breakEvenPrice: null,
      breakEvenPayers: null,
      targetPayers: null,
      passesPlanningTarget: null,
    });
    expect(pilot.scrape.packs).toBe(2);
    expect(pilot.cash.ifMembershipDue - pilot.cash.ifMembershipPaidAlready).toBeCloseTo(99);
    expect(forecast({ channel: "pilot", stagger: false }).serviceUsd).toBeGreaterThan(pilot.serviceUsd);
  });
  it("prices ordinary video metadata at one credit and reserves ten for successful media downloads", () => {
    const ordinary = forecast(CANDIDATE);
    const downloaded = forecast({ ...CANDIDATE, detailCredits: 10 });
    expect(ordinary.inputs.detailCredits).toBe(1);
    const count = ordinary.work.links + ordinary.work.posts + ordinary.work.newVideos + ordinary.work.scoutMetadataReads;
    expect(downloaded.scrape.expectedCredits - ordinary.scrape.expectedCredits).toBeCloseTo(
      9 * count * (1 + ordinary.inputs.retry),
    );
    expect(forecast({ ...CANDIDATE, scoutCandidates: 0 }).scrape.expectedCredits).toBeCloseTo(799291.5);
    expect(ordinary.scrape.expectedCredits).toBeCloseTo(799291.5 + (500 * 8 + 400 * 18 + 100 * 28) * 1.05);
  });
  it("replaces phone reserves with a complete quote and reconciles the monthly headroom", () => {
    const r = forecast(CANDIDATE);
    expect(r.lines).toBeGreaterThan(1);
    const threshold = r.finance.maxTotalPhoneSpendForTarget;
    expect(threshold).not.toBeNull();
    const quoted = forecast({ ...CANDIDATE, phoneQuote: threshold! });
    expect(quoted.overhead.reserves).toMatchObject({ lines: 0, perContact: 0 });
    expect(quoted.finance.marginOnGross).toBeCloseTo(0.6, 10);
    expect(forecast({ ...CANDIDATE, phoneQuote: threshold! + 1 }).finance.passesPlanningTarget).toBe(false);
    expect(quoted.finance.settledMargin).toBeNull();
  });
  it("keeps the scheduled price change separate from the writer sensitivity", () => {
    const dec = forecast({ start: "2026-12-01", newShare: 0, retry: 0, writerFactor: 1 });
    const split = forecast({ start: "2026-12-17", newShare: 0, retry: 0, writerFactor: 1 });
    const jan = forecast({ start: "2027-01-01", newShare: 0, retry: 0, writerFactor: 1 });
    expect(jan.overhead.variable.googleWatch).toBeCloseTo(2 * dec.overhead.variable.googleWatch);
    expect(split.overhead.variable.googleWatch).toBeCloseTo(1.5 * dec.overhead.variable.googleWatch);
    expect(jan.overhead.variable.openRouter).toBeCloseTo(dec.overhead.variable.openRouter);
    expect(forecast({ writerFactor: 2 }).overhead.variable.openRouter).toBeGreaterThan(
      jan.overhead.variable.openRouter,
    );
  });
  it("keeps requested work when background activity slows", () => {
    const full = forecast(CANDIDATE),
      lean = forecast({ ...CANDIDATE, cadence: "conserve" });
    expect(lean.work.watchReads).toBeLessThan(full.work.watchReads);
    expect(lean.work.clips).toBeCloseTo(full.work.clips);
    expect(lean.work.text).toBeCloseTo(full.work.text);
    expect(lean.work.requestedPitches).toBeCloseTo(full.work.requestedPitches);
    expect(lean.serviceUsd).toBeLessThan(full.serviceUsd);
    expect(forecast({ ...CANDIDATE, retry: 0.25 }).serviceUsd).toBeGreaterThan(full.serviceUsd);
  });
});

describe("input boundaries and disclosure", () => {
  it("rejects invalid scales, unpriced calls and false free work", () => {
    for (const options of [
      { people: 0 },
      { people: 1.5 },
      { people: 50001 },
      { people: 51, channel: "pilot" },
      { payerShare: 0 },
      { start: "2027-02-29" },
      { start: "2026-09" },
      { channel: "pilot", price: 1 },
      { price: 0 },
      { price: 19.995 },
      { zernioShare: 1.01 },
      { detailCredits: 0 },
      { utilization: NaN },
      { retry: -0.01 },
      { publicReuse: 1.1 },
      { writerFactor: 0 },
      { phoneQuote: 0 },
      { phoneQuote: 20, additionalLine: 5 },
      { profile: "toString" },
      { pack: "example" },
      { creatorId: "example" },
      { infraFactor: Infinity },
    ])
      expect(() => forecast(options)).toThrow();
    expect(() => tokenPrice("unpriced", 100, 10)).toThrow();
    expect(() => tokenPrice("gemini-3.8-flash", 0, 0)).toThrow();
    expect(() => tokenPrice("gemini-3.1-flash-lite", 50, 10, 51)).toThrow();
    expect(() => creditSpend(-1, "retail")).toThrow();
  });
  it("parses aggregate overrides and rejects unknown arguments without echoing them", () => {
    const args = ["--channel=pilot", "--stagger=false", "--people=15", "--json"];
    const output = run(args);
    expect(run(args)).toBe(output);
    expect(JSON.parse(output).inputs).toMatchObject({ people: 15, price: 0, stagger: false });
    expect(output).not.toMatch(/@|\+1202|creatorId|emailAddress|clerkUserId|apiKey|messageBody/);
    expect(() => run(["--unknown=personal"])).toThrow("Unsupported option");
    for (const bad of [
      ["--people="],
      ["--people=1e9"],
      ["--price=5", "--price=6"],
      ["--stagger=1"],
      ["--json", "--json"],
    ])
      expect(() => run(bad)).toThrow();
  });
  it("keeps totals, reserves, unknowns and all stress cases visible", () => {
    const report = definedCases();
    expect(report.budgets.length).toBeGreaterThanOrEqual(5);
    expect(report.overlap).toHaveLength(9);
    const names = report.cases.map((r) => r.name);
    expect(new Set(names).size).toBe(names.length);
    for (const name of [
      "scale 50 retail",
      "scale 200 bulk",
      "scale 1000 bulk",
      "pilot 5-15-50",
      "spike",
      "heavy",
      "tail",
      "multiple shocks",
    ])
      expect(names).toContain(name);
    for (const r of report.cases) {
      expect(r.finance.settledCostUsd).toBeNull();
      expect(r.exclusions.length).toBeGreaterThan(0);
      expect(r.overhead.fixedUsd + r.overhead.variableUsd + r.overhead.reserveUsd).toBeCloseTo(r.serviceUsd);
      expect(r.finance.balanceUsd).toBeCloseTo(r.finance.grossUsd - r.finance.feeUsd - r.serviceUsd);
      expect(r.pending.length).toBeGreaterThan(0);
      for (const v of Object.values(r.work)) expect(Number.isFinite(v) && Number(v) >= 0).toBe(true);
    }
  });
});
