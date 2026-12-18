import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import schema from "../../convex/schema";
import { modules } from "../_modules";
import { seedCreator } from "../lib/creatorRow";
import type { Id } from "../../convex/_generated/dataModel";
import type { MutationCtx } from "../../convex/_generated/server";
import { clearTikTokEvidence } from "../../convex/taste/separation";

const NOW = Date.UTC(2026, 10, 1, 12);
const DAY = 86_400_000;

async function link(ctx: MutationCtx, creatorId: Id<"creators">, n: number) {
  const postId = await ctx.db.insert("ownPosts", {
    creatorId, platform: "tiktok", postId: String(n), url: "https://www.tiktok.com/@tt_alex/video/" + n,
    source: "scrape", contentType: "video", createTime: NOW - 4 * DAY, metricsAsOf: NOW,
    caption: "run with me", hashtags: [], metrics: { views: 2100, likes: 5, shares: 2, comments: 1 }, multiple: 2,
  });
  const ideaId = await ctx.db.insert("ideas", {
    creatorId, evidenceLinks: [], version: { hook: "race morning" }, messageText: "race morning", fit: "yes", fitWhy: "running",
    produced: { skillVersion: "t", model: "m", thresholdsVersion: "t" }, status: "posted", createdAt: NOW - 6 * DAY,
    savedAt: NOW - 5 * DAY, project: { stage: "ready", startedAt: NOW - 5 * DAY, changedAt: NOW - 4 * DAY },
    matchConfidence: "certain", matchedPostId: postId, postedAt: NOW - 4 * DAY, outcomeLearnedAt: NOW, outcomeMultiple: 2,
  });
  const features = ["topic:run" + n];
  await ctx.db.insert("tasteEvents", { creatorId, ideaId, kind: "save", weight: 1, features, at: NOW - 5 * DAY });
  await ctx.db.insert("tasteEvents", { creatorId, ideaId, kind: "outcome_win", weight: 3, features, at: NOW });
  return { postId, ideaId };
}

describe("a creator changes which TikToks Maya can learn from", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(NOW); });
  afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); });

  it("deleting one post retracts only that outcome, including legacy mixed scores", async () => {
    const t = convexTest(schema, modules);
    const { alex, one, two, other } = await t.run(async ctx => {
      const alex = await seedCreator(ctx, "alex", {
        dossier: { persona: { summary: "race morning wins" } }, dossierPrevious: { old: "old race" },
        affinities: [{ key: "topic:run1", kind: "topic", n: 2, score: 4 }],
      });
      const one = await link(ctx, alex, 1);
      const two = await link(ctx, alex, 2);
      const other = await link(ctx, await seedCreator(ctx, "sam"), 1);
      await clearTikTokEvidence(ctx, alex, [one.postId, one.postId]);
      return { alex, one, two, other };
    });
    await t.run(async ctx => {
      const c = (await ctx.db.get(alex))!;
      expect(c.memoryEpoch).toBe(1);
      expect(c.dossierPrevious).toBeUndefined();
      expect(c.dossier).toEqual({ version: 1, mode: "full" });
      expect(c.affinities.map(a => [a.key, a.score])).toEqual([["topic:run1", 1], ["topic:run2", 1]]);
      expect(c.performanceAffinities?.map(a => a.key)).toEqual(["topic:run2"]);
      const kept = (await ctx.db.get(one.ideaId))!;
      expect(kept).toMatchObject({ status: "posted", project: { stage: "ready" }, savedAt: NOW - 5 * DAY });
      expect(kept.matchedPostId).toBeUndefined();
      expect(kept.outcomeLearnedAt).toBeUndefined();
      expect(kept.outcomeMultiple).toBeUndefined();
      for (const row of [two, other]) {
        expect(await ctx.db.get(row.ideaId)).toMatchObject({ matchedPostId: row.postId, outcomeMultiple: 2 });
      }
    });
  });

  it("disconnecting withdraws all imported outcomes without a model job and preserves creator decisions", async () => {
    const t = convexTest(schema, modules);
    await t.run(async ctx => {
      const alex = await seedCreator(ctx, "alex", { dossier: { persona: { summary: "race morning" } }, memoryEpoch: 2 });
      for (const n of [1, 2, 3, 4]) await link(ctx, alex, n);
      await ctx.db.insert("tasteEvents", { creatorId: alex, kind: "outcome_win", weight: 4, features: ["topic:orphaned"], at: NOW });
      await clearTikTokEvidence(ctx, alex);
      const c = (await ctx.db.get(alex))!;
      expect(c.memoryEpoch).toBe(3);
      expect(c.performanceAffinities).toEqual([]);
      expect(c.affinities).toHaveLength(4);
      const ideas = await ctx.db.query("ideas").collect();
      expect(ideas).toHaveLength(4);
      expect(ideas.every(i => i.status === "posted" && i.savedAt && i.project && !i.outcomeLearnedAt && !i.matchedPostId)).toBe(true);
      expect((await ctx.db.query("tasteEvents").collect()).map(e => e.kind)).toEqual(["save", "save", "save", "save"]);
      expect(await ctx.db.system.query("_scheduled_functions").collect()).toEqual([]);
    });
  });
});
