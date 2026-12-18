import { describe, it, expect } from "vitest";
import { convexTest } from "convex-test";
import schema from "../../../convex/schema";
import { internal } from "../../../convex/_generated/api";
import { modules } from "../../_modules";
import { seedCreator } from "../../lib/creatorRow";
import { CREDITS_BY_PATH } from "../../../convex/integrations/scrapeCreators/platforms/cross";
import { priceUsd } from "../../../convex/integrations/gemini/client";
import { stripeFeeUsd, zernioMonthlyUsd } from "../../../convex/config/costs";
import { unpriced } from "../../../convex/core/costs";
import { budgetExhausted } from "../../../convex/core/budgets";
import { TIERS } from "../../../convex/billing/tiers";
import { THRESHOLDS } from "../../../convex/config/thresholds";
import { DEFAULTS, PLAN } from "../../../scripts/beta/economics/inputs.mjs";
import { connectedCost, creditSpend, fees, tokenPrice } from "../../../scripts/beta/economics/units.mjs";

describe("forecast compared with production unit math", () => {
  it("uses the actual Gemini rate boundary and counts audio and thought tokens", () => {
    for (const date of ["2026-12-31", "2027-01-01"]) {
      for (const model of ["gemini-3.1-flash-lite", "gemini-3.8-flash"]) {
        expect(tokenPrice(model, 739, 298, 120, date)).toBeCloseTo(
          priceUsd(model, 739, 298, 120, Date.parse(date))!,
          12,
        );
      }
    }
    // Measured counters from the public clip probe in CACHE.md.
    expect(tokenPrice("gemini-3.8-flash", 739, 298)).toBeCloseTo(0.00167175, 12);
    expect(tokenPrice("gemini-3.8-flash", 739, 298, 0, "2027-01-01")).toBeCloseTo(0.0033435, 12);
    expect(tokenPrice("gemini-3.1-flash-lite", 1000, 500, 250)).toBeCloseTo(0.0010625, 12);
  });

  it("checks published tiers against the application's tables where applicable", () => {
    for (const n of [0, 1, 2, 3, 10, 11, 50, 100, 101, 500, 1999, 2000, 2001, 2500, 10000])
      expect(connectedCost(n)).toBe(zernioMonthlyUsd(n));
    expect(connectedCost(2500) - connectedCost(2000)).toBe(500);
    for (const amount of [9.99, 19, 19.99, 24.99, 29.99])
      expect(fees("stripe", amount)).toBeCloseTo(stripeFeeUsd(amount), 10);
    for (const endpoint of ["/v3/tiktok/profile/videos", "/v1/tiktok/search/keyword", "/v1/tiktok/video/comments"])
      expect(CREDITS_BY_PATH[endpoint]).toBe(1);
    expect(DEFAULTS.detailCredits).toBe(1);
    expect(CREDITS_BY_PATH["/v2/tiktok/video"]).toBe(DEFAULTS.detailCredits);
    expect(creditSpend(1, "retail").usageUsd).toBeCloseTo(0.00188, 10);
    expect(creditSpend(10, "retail").usageUsd).toBeCloseTo(0.0188, 10);
    expect(PLAN.framesPerWeek).toBe(THRESHOLDS.framesPerWeek);
    expect(PLAN.researchPerMonth).toBe(TIERS.partner.partnerships.researchPerMonth);
    expect(PLAN.draftsPerMonth).toBe(TIERS.partner.partnerships.draftsPerMonth);
  });

  it("keeps the scout admission checks distinct from any guarantee about creator spend", () => {
    const limit = PLAN.scoutLimits;
    expect(limit).toEqual({
      credits: THRESHOLDS.dailyCreditCap,
      watches: THRESHOLDS.dailyWatchCap,
      usd: THRESHOLDS.dailyUsdCap,
    });
    const opening = { watches: 0, onboardingWatches: PLAN.onboardingWatchLimit, spentUsd: 0.2, marginalCredits: 0 };
    expect(budgetExhausted(opening)).toBeNull();
    expect(budgetExhausted({ ...opening, spentUsd: limit.usd })).toBeTruthy();
    expect(budgetExhausted({ ...opening, watches: limit.watches })).toBeTruthy();
    expect(budgetExhausted({ ...opening, marginalCredits: limit.credits })).toBeTruthy();
  });
});

it("replays a development task through the real expense ledger and preserves a missing charge", async () => {
  const t = convexTest({ schema, modules, transactionLimits: true });
  const now = Date.UTC(2026, 11, 17, 15);
  const creatorId = await t.run((ctx) =>
    seedCreator(ctx, "economics", {
      email: "fixture@example.invalid",
      beta: { slot: 1, joinedAt: now, adultConfirmedAt: now },
    }),
  );
  const log = internal.core.costs.record;
  // Individual amounts from the second eight-second draft probe in PROGRESS.md.
  // Replayed locally, never loaded from a deployment or treated as allowances.
  await t.mutation(log, {
    creatorId,
    now,
    vendor: "gemini",
    resource: "fixture",
    purpose: "watch_draft",
    costSource: "endpoint_table",
    costUsd: 0.0022695,
    mediaSeconds: 8,
    succeeded: true,
  });
  for (const [purpose, costUsd] of [
    ["edit_guide", 0.004245],
    ["critic", 0.0003931875],
  ] as const)
    await t.mutation(log, {
      creatorId,
      now,
      vendor: "openrouter",
      resource: "fixture",
      purpose,
      costUsd,
      costSource: "vendor_reported",
      succeeded: true,
    });
  const rows = () => t.run((ctx) => ctx.db.query("costEvents").collect());
  const delivered = await rows();
  expect(delivered).toHaveLength(3);
  const known = delivered.reduce((total, r) => total + r.costUsd, 0);
  expect(known).toBeCloseTo(0.0069076875, 12);
  expect(delivered.every((r) => r.cohort === "pilot" && !unpriced(r))).toBe(true);
  const item = {
    now,
    vendor: "scrapecreators" as const,
    resource: "account.posts",
    purpose: "shared",
    unit: "credits" as const,
    units: 1,
  };
  await t.mutation(log, {
    ...item,
    costSource: "endpoint_table",
    costUsd: creditSpend(1, "retail").usageUsd,
    succeeded: true,
  });
  await t.mutation(log, { ...item, creatorId, costSource: "vendor_reported", units: 0, costUsd: 0, succeeded: true });
  await t.mutation(log, { ...item, creatorId, succeeded: false, failureKind: "timeout" });
  const all = await rows();
  expect(all.filter(unpriced)).toHaveLength(1);
  expect(all.filter((r) => !unpriced(r) && r.costUsd === 0)).toHaveLength(1);
  expect(all.filter((r) => r.cohort === "shared")).toMatchObject([{ units: 1, costSource: "endpoint_table" }]);
  expect(all.filter((r) => !unpriced(r)).reduce((total, r) => total + r.costUsd, 0)).toBeCloseTo(known + 0.00188, 12);
  expect(
    all.filter((r) => r.cohort === "pilot" && !unpriced(r)).reduce((total, r) => total + r.costUsd, 0),
  ).toBeCloseTo(known, 12);
  // Do not allocate the shared page to this creator's personal budget again.
  const budget = await t.query(internal.core.budgets.today, { creatorId, now });
  expect(budget?.spentUsd).toBeCloseTo(known, 5);
});
