/**
 * Sprint 4c: she talks differently at six months than at week two, and the prompt does not
 * grow while she does. Both halves matter — a relationship that costs a bigger prompt every
 * month is a relationship with a ceiling.
 */
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import schema from "../../schema";
import { internal } from "../../_generated/api";
import { modules } from "../../../tests/_modules";
import { seedCreator } from "../../../tests/lib/creatorRow";
import { HISTORY, historySection, impliedSaid, patternLines, pickMilestone, standingLine, type Standing } from "../history";

const base = (over: Partial<Standing> = {}): Standing => ({ postsRead: 40, daysTogether: 120, ideasSent: 60, postedFromHer: 9, confidence: "solid", ...over });

describe("how well she knows them", () => {
  it("week one hedges and says so; month four does not", () => {
    const early = standingLine(base({ postsRead: 4, daysTogether: 3, ideasSent: 2, postedFromHer: 0, confidence: "new" }));
    expect(early).toMatch(/just started/);
    expect(early).toMatch(/barely seen/);
    expect(early).not.toMatch(/without hedging/);
    const late = standingLine(base());
    expect(late).toMatch(/months/);
    expect(late).toMatch(/without hedging/);
    expect(late).toMatch(/posted 9 of your ideas/);
  });

  it("never draws attention to them not posting her ideas", () => {
    expect(standingLine(base({ postedFromHer: 0, ideasSent: 20 }))).toMatch(/do not mention that/);
  });

  it("a pattern needs three wins before it is worth saying", () => {
    expect(patternLines([{ key: "format:list", wins: 2, medianMultiple: 3 }])).toHaveLength(0);
    const said = patternLines([{ key: "format:list", wins: 3, medianMultiple: 2.4 }]);
    expect(said[0]).toMatch(/3 of their posts/);
    expect(said[0]).toMatch(/2.4×/);
    expect(HISTORY.minPatternWins).toBe(3);
  });

  it("the section stays a fixed handful of lines however long they stay", () => {
    const many = Array.from({ length: 40 }, (_, i) => ({ key: `format:f${i}`, wins: 9, medianMultiple: 2 }));
    const long = historySection({ standing: base({ daysTogether: 900, ideasSent: 4000 }), patterns: many });
    expect(long.split("\n").length).toBeLessThanOrEqual(7);
    expect(long.length).toBeLessThan(900);
  });
});

describe("milestones", () => {
  const inp = { topViews: 0, ideasSent: 0, monthsTogether: 0, said: [] as string[] };
  it("says the biggest earned one, and each only once ever", () => {
    const m = pickMilestone({ ...inp, topViews: 1_200_000 })!;
    expect(m.key).toBe("views:1000000");
    expect(m.line).toMatch(/million/);
    // markSaid writes the smaller ones too (impliedSaid), so after a million, nothing smaller follows.
    expect(pickMilestone({ ...inp, topViews: 1_200_000, said: impliedSaid("views:1000000") })).toBeNull();
  });

  it("names the post, and says it's the biggest since they started, not ever", () => {
    const m = pickMilestone({ ...inp, topViews: 120_000, topCaption: "the 5am alarm" })!;
    expect(m.line).toBe('"the 5am alarm" crossed 100k. your biggest since we started.');
  });

  it("a million said means 100k never comes after it; followers likewise; other milestones untouched", () => {
    expect(impliedSaid("views:1000000").sort()).toEqual(["views:100000", "views:1000000"]);
    expect(impliedSaid("followers:100000").sort()).toEqual(["followers:1000", "followers:10000", "followers:100000"]);
    expect(impliedSaid("months:6")).toEqual(["months:6"]);
    expect(pickMilestone({ topViews: 1_200_000, ideasSent: 0, monthsTogether: 0, said: impliedSaid("views:1000000") })).toBeNull();
  });

  it("nothing earned means nothing said", () => {
    expect(pickMilestone(inp)).toBeNull();
    expect(pickMilestone({ ...inp, topViews: 4_000, ideasSent: 3, monthsTogether: 0 })).toBeNull();
  });

  it("a month together and fifty ideas each get one line", () => {
    expect(pickMilestone({ ...inp, monthsTogether: 1 })!.line).toMatch(/a month of this/);
    expect(pickMilestone({ ...inp, ideasSent: 60 })!.line).toMatch(/idea number 50/);
  });

  it("rides an existing message rather than taking its own touch", () => {
    const scout = readFileSync(new URL("../../scout/scout.ts", import.meta.url), "utf8");
    expect(scout).toMatch(/signal\.kind === "win"/);
    expect(scout, "and is recorded as said, in a row, not in her memory").toMatch(/history\.markSaid/);
  });
});

describe("on rows", () => {
  it("computes standing and patterns from their own outcomes, and marks a milestone once", async () => {
    const t = convexTest(schema, modules);
    const now = Date.now();
    const creatorId = await t.run((ctx) => seedCreator(ctx, "a", { channel: { paired: true }, createdAt: now - 100 * 86_400_000 }));
    await t.run(async (ctx) => {
      for (let i = 0; i < 3; i++) {
        await ctx.db.insert("ideas", {
          creatorId, evidenceLinks: [], fit: "yes", fitWhy: "x", version: { hook: "h" }, messageText: "m",
          produced: { skillVersion: "t", model: "m", thresholdsVersion: "t" },
          features: { format: "list", topics: ["running"], tone: "deadpan", lengthBucket: "15-30", sound: "none", source: "breakout" },
          status: "posted", postedAt: now - 10 * 86_400_000, outcomeMultiple: 2 + i, outcomeLearnedAt: now,
          sentAt: now - 11 * 86_400_000, createdAt: now - 11 * 86_400_000,
        } as never);
      }
      for (let i = 0; i < 14; i++) {
        await ctx.db.insert("ownPosts", { creatorId, platform: "tiktok", postId: `p${i}`, url: `https://tiktok.com/@a/video/${i}`, createTime: now - i * 86_400_000, contentType: "video", caption: "c", hashtags: [], metrics: { views: i === 0 ? 140_000 : 1000, likes: 1, comments: 1, shares: 1 }, metricsAsOf: now, source: "scrape" } as never);
      }
      const ideas = await ctx.db.query("ideas").collect();
      const posts = await ctx.db.query("ownPosts").collect();
      for (let i = 0; i < ideas.length; i++) {
        await ctx.db.patch(ideas[i]._id, { matchedPostId: posts[i]._id, matchConfidence: "certain" });
      }
    });
    const h = (await t.query(internal.agent.history.forCreator, { creatorId }))!;
    expect(h.standing.confidence).toBe("thin");
    expect(h.standing.postedFromHer).toBe(3);
    expect(h.patterns.find((p) => p.key === "format:list")?.wins).toBe(3);

    const mi = (await t.query(internal.agent.history.milestoneInputs, { creatorId }))!;
    const m = pickMilestone(mi)!;
    expect(m.key).toBe("views:100000");
    await t.mutation(internal.agent.history.markSaid, { creatorId, key: m.key });
    const after = (await t.query(internal.agent.history.milestoneInputs, { creatorId }))!;
    // The SAME milestone is never said twice; a different earned one may follow, and this
    // creator is three months in, so "months" is legitimately next.
    expect(after.said).toContain("views:100000");
    expect(pickMilestone(after)?.key).not.toBe("views:100000");
    for (const key of ["views:100000", "months:1", "months:6", "months:12", "ideas:50", "ideas:200"]) {
      await t.mutation(internal.agent.history.markSaid, { creatorId, key });
    }
    const exhausted = (await t.query(internal.agent.history.milestoneInputs, { creatorId }))!;
    expect(pickMilestone(exhausted), "nothing left to say").toBeNull();
  });

  it("an old viral post before they joined is not a milestone on their first morning (2026-11-12)", async () => {
    const t = convexTest(schema, modules);
    const now = Date.now();
    const creatorId = await t.run((ctx) => seedCreator(ctx, "old", { createdAt: now - 86_400_000 }));
    await t.run(async (ctx) => {
      await ctx.db.insert("ownPosts", { creatorId, platform: "tiktok", postId: "viral", url: "https://tiktok.com/@a/video/1", createTime: now - 300 * 86_400_000, contentType: "video", caption: "the old hit #fyp", hashtags: [], metrics: { views: 1_100_000, likes: 1, comments: 1, shares: 1 }, metricsAsOf: now, source: "scrape" } as never);
      await ctx.db.insert("ownPosts", { creatorId, platform: "tiktok", postId: "new", url: "https://tiktok.com/@a/video/2", createTime: now - 3_600_000, contentType: "video", caption: "first one since #fyp", hashtags: [], metrics: { views: 900, likes: 1, comments: 1, shares: 1 }, metricsAsOf: now, source: "scrape" } as never);
    });
    const mi = (await t.query(internal.agent.history.milestoneInputs, { creatorId }))!;
    expect(mi.topViews).toBe(900);
    expect(mi.topCaption).toBe("first one since");
    expect(pickMilestone(mi)).toBeNull();
  });

  it("every skill sees it, or a new one silently forgets how long she has known them", () => {
    const files = ["opinion", "converse", "profile", "moment"].map((f) => readFileSync(new URL(`../${f}.ts`, import.meta.url), "utf8"))
      .concat([
        readFileSync(new URL("../../scout/scout.ts", import.meta.url), "utf8"),
        readFileSync(new URL("../../review/weekly.ts", import.meta.url), "utf8"),
        readFileSync(new URL("../../onboarding/firstRead.ts", import.meta.url), "utf8"),
      ]);
    for (const src of files) for (const call of src.match(/buildPrefix\(\{[^}]*\}\)/g) ?? []) expect(call, `buildPrefix without history: ${call}`).toMatch(/\bhistory\b/);
  });
});

describe("she doesn't ask the same question about the same video every morning (2026-11-12)", async () => {
  const { slippedCounts, morningReasons } = await import("../cadence");
  const H = 3_600_000, D = 24 * H;
  const now = Date.UTC(2026, 10, 7, 15);
  const block = (id: string, dayAgo: number, extra: Record<string, unknown> = {}) => ({ _id: id as never, kind: "film", title: "film: stretching one chicken breast", start: now - dayAgo * D, end: now - dayAgo * D + H, status: "confirmed", consentAt: now - 10 * D, ...extra });
  it("counts earlier booked, unfilmed shoots of the same video; filmed or unbooked ones don't count", () => {
    const today = block("c", 1);
    const counts = slippedCounts([today], [block("a", 3), block("b", 2), block("f", 4, { filmedAt: 1 }), block("u", 5, { consentAt: undefined }), { ...block("x", 2), title: "film: something else" }, today]);
    expect(counts.c).toBe(2);
  });
  it("the first miss asks to put it back; a repeat asks whether to let it go", () => {
    const y = block("c", 1);
    const first = morningReasons({ now, timezone: "UTC", blocks: [y], events: [], milestone: null, streakWeeks: 0, said: [] });
    expect(first.find((r) => r.kind === "missed")!.text).toMatch(/ask whether to put it back/);
    const again = morningReasons({ now, timezone: "UTC", blocks: [y], events: [], milestone: null, streakWeeks: 0, said: [], slipped: { c: 2 } });
    expect(again.find((r) => r.kind === "missed")!.text).toMatch(/slipped 3 times.*let this one go/);
  });
});

describe("a brand pitched in the last four weeks isn't pitched again", async () => {
  const { recentlyPitched, PITCH_AGAIN_AFTER_MS } = await import("../../partnerships/dealScout");
  it("keeps recent pitches, forgets old ones", () => {
    const now = 1_800_000_000_000;
    expect(recentlyPitched([{ brand: "Marriott Bonvoy", at: now - 7 * 86_400_000 }, { brand: "Marriott Bonvoy", at: now - 14 * 86_400_000 }, { brand: "Old", at: now - PITCH_AGAIN_AFTER_MS - 1 }], now)).toEqual(["Marriott Bonvoy"]);
  });
});
