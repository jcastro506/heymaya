/** A model proposes a candidate. Only its owner can accept it. */
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import schema from "../../schema";
import { internal } from "../../_generated/api";
import { modules } from "../../../tests/_modules";
import { seedCreator } from "../../../tests/lib/creatorRow";
import type { Id } from "../../_generated/dataModel";

const DAY = 86_400_000;
const produced = { skillVersion: "t", model: "t", thresholdsVersion: "t" };

async function seed(t: ReturnType<typeof convexTest>, creatorId: Id<"creators">, opts: { multiple?: number; ideaAgeDays?: number; postAgeDays?: number } = {}) {
  const now = Date.now();
  const ideaAt = now - (opts.ideaAgeDays ?? 3) * DAY;
  const ideaId = await t.run((ctx) => ctx.db.insert("ideas", { creatorId, evidenceLinks: ["https://x"], fit: "yes", fitWhy: "f", version: { hook: "the mile repeat rant" }, messageText: "do the mile repeat rant", status: "sent", produced, createdAt: ideaAt, sentAt: ideaAt, features: { format: "talking-head", topics: ["running"], tone: "deadpan", lengthBucket: "15-30", sound: "none", source: "breakout" } }));
  const postAt = now - (opts.postAgeDays ?? 1) * DAY;
  const postId = await t.run((ctx) => ctx.db.insert("ownPosts", { creatorId, platform: "tiktok", postId: `p${postAt}`, url: "https://www.tiktok.com/@a/video/1", createTime: postAt, caption: "mile repeats are a scam", contentType: "video", hashtags: [], metrics: { views: 1000, likes: 10, comments: 1, shares: 1, saves: 0 }, metricsAsOf: now, multiple: opts.multiple, source: "scrape", durationSec: 20 }));
  return { ideaId, postId };
}

describe("candidates", () => {
  it("offers unmatched, unjudged posts in the window beside ideas sent in the window", async () => {
    const t = convexTest(schema, modules);
    const creatorId = await t.run((ctx) => seedCreator(ctx, "a"));
    const { ideaId, postId } = await seed(t, creatorId);
    await seed(t, creatorId, { ideaAgeDays: 20, postAgeDays: 20 }); // outside the 14-day window
    const c = await t.query(internal.scout.matchPost.candidates, { creatorId, now: Date.now() });
    expect(c.posts.map((p) => p.id)).toEqual([postId]);
    expect(c.ideas.map((i) => i.id)).toEqual([ideaId]);
  });
});

describe("apply", () => {
  it.each(["certain", "likely", "unsure"] as const)("a %s judgment alone cannot mark work done or send a message", async confidence => {
    const t = convexTest(schema, modules);
    const creatorId = await t.run(ctx => seedCreator(ctx, "a"));
    const { ideaId, postId } = await seed(t, creatorId, { multiple: 2 });
    await t.run(ctx => ctx.db.patch(ideaId, { project: { stage: "editing", startedAt: Date.now(), changedAt: Date.now() } }));
    const args = { creatorId, ideaId, ownPostId: postId, confidence, why: "same hook" };
    expect(await t.mutation(internal.scout.matchPost.apply, args)).toEqual({ ok: true, suggested: true });
    expect((await t.mutation(internal.scout.matchPost.apply, args)).ok).toBe(false);
    const idea = await t.run(ctx => ctx.db.get(ideaId));
    expect(idea).toMatchObject({ status: "sent", suggestedPostId: postId, project: { stage: "editing" } });
    expect(idea?.matchedPostId).toBeUndefined();
    expect(idea?.postedAt).toBeUndefined();
    expect(await t.run(ctx => ctx.db.query("tasteEvents").collect())).toHaveLength(0);
    expect(await t.run(ctx => ctx.db.query("messages").collect())).toHaveLength(0);
    expect((await t.query(internal.scout.matchPost.candidates, { creatorId, now: Date.now() })).posts).toEqual([]);
  });

  it("no leaves the idea, project and preferences alone", async () => {
    const t = convexTest(schema, modules);
    const creatorId = await t.run(ctx => seedCreator(ctx, "a"));
    const { ideaId, postId } = await seed(t, creatorId);
    await t.mutation(internal.scout.matchPost.apply, { creatorId, ideaId, ownPostId: postId, confidence: "no", why: "different premise" });
    const idea = await t.run(ctx => ctx.db.get(ideaId));
    expect(idea?.suggestedPostId).toBeUndefined();
    expect(idea?.status).toBe("sent");
    expect(await t.run(ctx => ctx.db.query("tasteEvents").collect())).toHaveLength(0);
    expect((await t.run(ctx => ctx.db.get(postId)))?.matchCheckedAt).toBeTypeOf("number");
  });

  it("a post matches at most one idea, and never another creator's", async () => {
    const t = convexTest(schema, modules);
    const a = await t.run((ctx) => seedCreator(ctx, "a"));
    const b = await t.run((ctx) => seedCreator(ctx, "b", { clerkUserId: "u_b", handles: { tiktok: "tt_b" } }));
    const { ideaId, postId } = await seed(t, a);
    const other = await seed(t, b);
    expect((await t.mutation(internal.scout.matchPost.apply, { creatorId: a, ideaId: other.ideaId, ownPostId: postId, confidence: "certain", why: "" })).ok).toBe(false);
    expect((await t.mutation(internal.scout.matchPost.apply, { creatorId: a, ideaId, ownPostId: other.postId, confidence: "certain", why: "" })).ok).toBe(false);
    expect((await t.mutation(internal.scout.matchPost.apply, { creatorId: a, ideaId, ownPostId: postId, confidence: "likely", why: "" })).ok).toBe(true);
    const second = await seed(t, a, { postAgeDays: 0.5 });
    expect((await t.mutation(internal.scout.matchPost.apply, { creatorId: a, ideaId, ownPostId: second.postId, confidence: "certain", why: "" })).ok).toBe(false);
  });

  it("a later idea, passed project, paid post or missing account is ineligible", async () => {
    const t = convexTest(schema, modules);
    const creatorId = await t.run(ctx => seedCreator(ctx, "a"));
    const { ideaId, postId } = await seed(t, creatorId, { ideaAgeDays: 1, postAgeDays: 2 });
    const propose = () => t.mutation(internal.scout.matchPost.apply, { creatorId, ideaId, ownPostId: postId, confidence: "certain", why: "" });
    expect((await propose()).ok).toBe(false);
    await t.run(ctx => ctx.db.patch(ideaId, { sentAt: Date.now() - 3 * DAY, status: "passed" }));
    expect((await propose()).ok).toBe(false);
    await t.run(async ctx => {
      await ctx.db.patch(ideaId, { status: "sent" });
      await ctx.db.patch(postId, { promotedAt: Date.now() });
    });
    expect((await propose()).ok).toBe(false);
    await t.run(ctx => ctx.db.patch(postId, { promotedAt: undefined, source: "zernio" }));
    expect((await propose()).ok).toBe(false);
    expect((await t.run(ctx => ctx.db.get(postId)))?.matchCheckedAt).toBeUndefined();
  });
});
