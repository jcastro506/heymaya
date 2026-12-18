import { describe, expect, it } from "vitest";
import { TAVILY_USD_PER_CALL } from "../../../convex/agent/web";
import { REGISTRY } from "../../../convex/agent/registry";
import { budgetFor } from "../../../convex/core/llm";
import { shotRequest } from "../../../convex/onboarding/subjectPlan";
import { TOPICS } from "../../../convex/partnerships/programs";
import { PLAN } from "../../../scripts/beta/economics/inputs.mjs";
import { forecast } from "../../../scripts/beta/economics/model.mjs";
import { CANDIDATE } from "../../../scripts/beta/economics/report.mjs";
import { tokenPrice } from "../../../scripts/beta/economics/units.mjs";

describe("shared public examples", () => {
  it("counts the combined daily slots before separate 15-minute metadata and 24-hour observation hits", () => {
    const run = { ...CANDIDATE, profile: "typical", scoutCandidates: 2, utilization: 0.5 };
    const cold = forecast(run);
    // Groups of three creators opening the same post at minutes 0, 5 and
    // 20. Two metadata reads, one verified watch, three occupied slots.
    const shared = forecast({ ...run, scoutMetadataReuse: 1 / 3, scoutObservationReuse: 2 / 3 });
    const none = forecast({ ...run, scoutCandidates: 0 });
    expect(shared.work.scoutCandidates).toBeCloseTo(500 * 18 * 2);
    expect(shared.work.scoutCandidates).toEqual(cold.work.scoutCandidates);
    expect(shared.work.scoutMetadataReads).toBeCloseTo(12000);
    expect(shared.work.scoutWatches).toBeCloseTo(6000);
    expect(shared.work.savedScoutWatches).toBeCloseTo(12000);
    expect(shared.work.scoutWatchUsd).toBeCloseTo(cold.work.scoutWatchUsd / 3, 8);
    expect(shared.overhead.variable.googleWatch - none.overhead.variable.googleWatch).toBeCloseTo(shared.work.scoutWatchUsd, 8);
    expect(shared.scrape.expectedCredits - none.scrape.expectedCredits).toBeCloseTo(12000 * 1.05);
    expect(shared.work.watchAttempts - none.work.watchAttempts).toBeCloseTo(6000 * 1.05);
    for (const key of ["watchReads", "topics", "clips", "parts", "writerCalls", "privateUploadGB", "embedTokens"] as const)
      expect(shared.work[key]).toEqual(none.work[key]);
    const warm = forecast({ ...run, scoutObservationReuse: 1 });
    expect(warm.work.scoutWatches).toBe(0);
    expect(warm.scrape.expectedCredits).toBeCloseTo(cold.scrape.expectedCredits);
    expect(forecast({ ...run, utilization: 0 }).work.scoutCandidates).toBe(0);
    for (const invalid of [{ scoutCandidates: 2.01 }, { scoutMetadataReuse: -0.1 }, { scoutObservationReuse: 1.01 }])
      expect(() => forecast(invalid)).toThrow();
  });
});

describe("private draft sensitivity", () => {
  it("bills three extra visual frames per short second, preserving audio, uploads, output and attempts", () => {
    const run = { ...CANDIDATE, profile: "typical", shortShare: 0.5, shortSeconds: 12, retry: 0.25 };
    const base = forecast({ ...run, finishFps: 1 });
    const motion = forecast({ ...run, finishFps: 4 });
    expect(motion.work.clips).toBeCloseTo(10000);
    expect(motion.work.shortClips).toBeCloseTo(5000);
    const extra = 5000 * 12 * 3;
    expect(motion.work.extraDraftFrames).toBeCloseTo(extra);
    const frameUsd = extra * 258 * (1.5 + 0.25 * 0.25) / 1e6;
    expect(motion.work.extraFramesUsd).toBeCloseTo(frameUsd, 8);
    expect(motion.serviceUsd - base.serviceUsd).toBeCloseTo(frameUsd, 8);
    for (const k of ["watchSeconds", "attemptedSeconds", "watchAttempts", "privateUploadGB", "writerCalls"] as const)
      expect(motion.work[k]).toBe(base.work[k]);
    expect(motion.work.attemptedSeconds).toBeCloseTo(motion.work.watchSeconds * 1.25);
    expect(forecast({ ...run, shortShare: 0 }).work.extraFramesUsd).toBe(0);
    expect(forecast({ ...run, publicReuse: 1 }).work.extraFramesUsd).toBeCloseTo(frameUsd, 8);
  });
  it("counts a longer completion once per draft attempt regardless of frame rate", () => {
    const base = forecast({ ...CANDIDATE, retry: 0, finishOutput: 850 });
    const full = forecast({ ...CANDIDATE, retry: 0, finishOutput: 3200 });
    expect(full.serviceUsd - base.serviceUsd).toBeCloseTo(base.work.clips * (3200 - 850) * 7.5 / 1e6, 8);
  });
});

describe("optional first shots and Deals", () => {
  it("matches the wrapper reasoning limits, then adds a single requested call only once", () => {
    const offered = shotRequest({ subject: "scarf", camera: "hands", minutes: 5 });
    expect(PLAN.firstShot.maxOutput).toBe(budgetFor(REGISTRY.writer.primary, offered.maxTokens));
    expect(PLAN.opportunity.maxOutput).toBe(budgetFor(REGISTRY.classifier.primary, 260));
    const run = { ...CANDIDATE, newShare: 0.25, retry: 1, firstShotOutput: 3460 };
    const off = forecast({ ...run, firstShotAttempts: 0 });
    const on = forecast({ ...run, firstShotAttempts: 1 });
    const expected = 250 * tokenPrice("google/gemini-3.7-flash", 1200, 3460) * 2;
    expect(on.work.firstShotCalls).toBeCloseTo(250);
    expect(on.work.writerCalls - off.work.writerCalls).toBeCloseTo(250);
    expect(on.setupCostSubset - off.setupCostSubset).toBeCloseTo(expected, 8);
    expect(on.overhead.variable.openRouter - off.overhead.variable.openRouter).toBeCloseTo(expected, 8);
    expect(on.work.openRouterExtra).toBe(off.work.openRouterExtra);
    expect(forecast({ ...run, newShare: 0 }).work.firstShotCalls).toBe(0);
  });

  it("charges only eligible choices, preserving an offline fallback and separately gated weekly checks", () => {
    const run = { ...CANDIDATE, profile: "light", extraManualChecks: 90, weeklyShare: 0, choiceOutput: 3260, retry: 1 };
    const on = forecast({ ...run, choiceShare: 1 });
    const off = forecast({ ...run, choiceShare: 0 });
    expect(on.work.choices).toBeCloseTo(90_000);
    const expected = 90_000 * (2500 * 0.042 + 3260 * 0.184) / 1e6;
    expect(on.work.choiceUsd).toBeCloseTo(expected, 9);
    expect(on.overhead.variable.openRouter - off.overhead.variable.openRouter).toBeCloseTo(expected, 8);
    expect(on.work.openRouterExtra).toBe(off.work.openRouterExtra);
    expect(on.overhead.variable.tavily).toBe(off.overhead.variable.tavily);
    expect(forecast({ ...run, utilization: 0 }).work.choices).toBe(0);
    const weekly = forecast({ ...run, utilization: 0, weeklyShare: 1, choiceShare: 0.5 });
    expect(weekly.work.weeklyChecks).toBeCloseTo(1000 * 30 / 7);
    expect(weekly.work.choices).toBeCloseTo(weekly.work.weeklyChecks / 2);
  });

  it("shares exact public topic credits across a 50,000-person deployment without retries or duplicate free credits", () => {
    expect(PLAN.topicCount).toBe(Object.keys(TOPICS).length);
    expect(PLAN.tavily).toBe(TAVILY_USD_PER_CALL);
    for (const people of [1000, 50_000]) {
      const run = { people, profile: "tail", retry: 1 };
      const off = forecast(run);
      const on = forecast({ ...run, topicCount: 8 });
      expect(off.work.sharedTopicCredits).toBe(0);
      expect(on.work.sharedTopicCredits).toBe(240);
      expect(on.overhead.variable.tavily - off.overhead.variable.tavily).toBeCloseTo(1.92, 8);
      expect(on.work.choices).toEqual(off.work.choices);
      expect(on.scrape.expectedCredits).toEqual(off.scrape.expectedCredits);
    }
    const run = { people: 100, topicCount: 8, weeklyShare: 1, profile: "typical", retry: 0 };
    expect(forecast({ ...run, tavilyIncluded: 500 }).overhead.variable.tavily).toBeCloseTo((400 + 240 - 500) * PLAN.tavily);
    expect(forecast({ ...run, utilization: 0, weeklyShare: 0 }).work.sharedTopicCredits).toBe(0);
    expect(forecast({ ...run, people: 1 }).work.sharedTopicCredits).toBeLessThan(9);
  });

  it("rejects overstatement of known route ceilings and invalid parameter values", () => {
    for (const options of [
      { finishFps: 5 }, { finishFps: 1.5 }, { shortSeconds: 16 }, { shortShare: -1 },
      { finishOutput: 3201 }, { firstShotOutput: 3461 }, { firstShotAttempts: -1 },
      { choiceOutput: 3261 }, { choiceShare: 1.1 }, { weeklyShare: 5 }, { topicCount: 9 },
      { topicCount: 1.5 }, { classifierFactor: Infinity }, { extraManualChecks: 91 },
    ]) expect(() => forecast(options)).toThrow();
  });
});
