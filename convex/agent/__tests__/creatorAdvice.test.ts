import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";
import { modules } from "../../../tests/_modules";
import { seedCreator } from "../../../tests/lib/creatorRow";
import { internal } from "../../_generated/api";
import schema from "../../schema";
import { creatorAdvice } from "../creatorAdvice";
import { comparison, facts, growthComparison } from "../profile";
import { creatorRewardsReference, PLATFORM_FACTS } from "../../knowledge/platforms";

describe("advice with money at stake", () => {
  it.each([
    "They want me to pay $4 shipping for this collab. Should I?",
    "brand wants to pay me but i need to buy their starter kit first",
    "a recruiter asked me to send a gift card",
    "Should I cover postage to be an ambassador?",
    "a sponsor says i have to wire them a deposit",
  ])("gives a way to verify an offer independently", (text) => {
    const r = creatorAdvice(text);
    expect(r?.reason).toBe("upfront");
    expect(r?.body).toMatch(/don’t send[\s\S]*website yourself[\s\S]*email/i);
    expect(r?.body).not.toMatch(/definitely|always|100%/);
  });

  it.each([
    "i was hacked. that brand asked me to send a gift card",
    "I already paid for shipping and the brand wants me to pay a fee again",
    "do i need to send the brand footage first?",
    "the brand offered to pay me. they will pay shipping too. what should i charge?",
    "they want me to send them my first brand draft today",
    "the sponsor wants to pay me an upfront fee. how do i invoice?",
    "Do I have to pay for my own brand packaging?",
    "how many followers before I make money from tiktok shop",
    "how many followers do i need for my first brand deal?",
    "i'm 16 years old. how many followers to get paid by tiktok?",
    "how many followers do i need to get paid on youtube?",
    "i have 50 followers. is TikTok going to pay me?",
    "how many followers to get paid on tiktok, and how much?",
    "why has tiktok creator rewards stopped paying me?",
    "how many followers do i need to get paid by TikTok in Canada?",
    "how many followers before TikTok pays me from Australia?",
    "how many followers to get paid by TikTok when I'm 16?",
    "should i switch my Business account? how many followers for creator rewards?",
    "how many followers to get paid by TikTok if i was rejected?",
    "do I qualify for creator rewards and what's the follower minimum?",
    "how many followers for TikTok One if I'm getting paid?",
    "what's the follower minimum for Effect Creator Rewards?",
    "how many followers before TikTok will pay me with the creator fund?",
    "how many followers to get paid by TikTok subscriptions?",
    "how many followers do i need to get paid for LIVE gifts on TikTok?",
  ])("leaves other requests to the contextual reply (%s)", (text) => {
    expect(creatorAdvice(text)).toBeNull();
  });

  const policy = PLATFORM_FACTS.find(f => f.id === "tt-creator-rewards")!;
  const checked = Date.parse(policy.verifiedOn);
  const day = 86_400_000;

  it.each([
    "what's the creator rewards follower minimum?",
    "how many followers before TikTok will pay me?",
    "how many followers do i need to get paid by tiktok?",
    "how many followers do I need for Creator Rewards in the U.S.?",
  ])(
    "answers a simple application question in two brief texts with the U.S. scope and review date (%s)",
    (text) => {
      const r = creatorAdvice(text, checked);
      expect(r?.reason).toBe("rewards");
      const bubbles = r!.body.split("\n---\n");
      expect(bubbles).toHaveLength(2);
      expect(bubbles.every(b => b.length <= 165)).toBe(true);
      expect(bubbles[0]).toMatch(/U\.S\. Creator Rewards.*10,000 real followers.*100,000 real views across your videos.*30 days before applying.*checked Dec 2026/);
      expect(bubbles[1]).toMatch(/18\+.*Personal account.*good standing.*Original public videos.*at least a minute.*can change.*TikTok Studio.*region/);
      expect(r?.body).not.toMatch(/2024|launch|switch|guarantee|you qualify|you’re eligible|you’ll (?:earn|get paid)|qualified views|per video/i);
    },
  );

  it("shares a source and a UTC expiry boundary with the contextual tool", () => {
    const ask = "how many followers for Creator Rewards?";
    expect(creatorRewardsReference(checked)).toMatchObject({
      source: "https://www.tiktok.com/legal/page/global/creator-rewards-program-us/en",
      verifiedOn: policy.verifiedOn,
      fact: expect.stringMatching(/10,000 real followers.*100,000 real views.*30 days.*invitation.*Business.*excluded.*Qualified views/),
    });
    const lastFresh = checked + 61 * day - 1;
    expect(creatorRewardsReference(lastFresh)).not.toBeNull();
    expect(creatorAdvice(ask, lastFresh)?.body).toContain("10,000");
    for (const at of [checked - 1, lastFresh + 1, checked + 365 * day, NaN]) {
      expect(creatorRewardsReference(at)).toBeNull();
      const response = creatorAdvice(ask, at);
      expect(response?.reason).toBe("rewards");
      expect(response?.body).toMatch(/can’t confirm.*Creator Rewards.*TikTok Studio/);
      expect(response?.body).not.toMatch(/\d|switch|you qualify/i);
    }
  });
});

describe("fair comparisons", () => {
  const now = Date.UTC(2026, 10, 16);
  const sample = [8, 9, 12, 10, 100].map((duration, i) => ({
    postId: String(i),
    videoDurationSec: duration,
    postedAt: (now - i * 2 * 86400000) / 1000,
    metrics: { viewCount: i === 4 ? 8000 : 900 + i },
  }));
  it("uses actual provider fields, deduplicates and excludes paid or still images", () => {
    const f = facts([
      ...sample,
      sample[0],
      { ...sample[2], postId: "a", caption: "#ad" },
      { ...sample[3], postId: "b", raw: { is_ad: true } },
      { ...sample[1], postId: "c", mediaType: "photo" },
    ]);
    expect(f).toMatchObject({ count: 5, lengthCount: 5, medianSec: 10, medianViews: 902, perWeek: 3.5 });
    expect(f.outliers).toHaveLength(1);
    expect(comparison("studio", f, { n: 6, medianSec: 19 })).toMatch(
      /10s[\s\S]*19s[\s\S]*can’t see[\s\S]*follower growth[\s\S]*Try one tighter/,
    );
    expect(comparison("studio", f, { n: 6, medianSec: 11 })).toBeNull();
    expect(comparison("studio", f, { n: 3, medianSec: 24 })).toBeNull();
    expect(comparison("studio", facts(sample.slice(1)), { n: 6, medianSec: 24 })).toBeNull();
  });
  it("answers broad growth comparisons from observed durations and makes the limit explicit", () => {
    const ask = "How is @Some.One growing so quickly compared with me?";
    const measured = comparison("some.one", facts(sample), { n: 8, medianSec: 4 });
    expect(growthComparison(ask, "some.one", measured)).toMatch(/10s across 5.*4s across 8.*can’t see their follower growth[\s\S]*extra beat/);
    expect(growthComparison(ask, "another", measured)).toBeNull();
    expect(growthComparison(ask, "some.one", null)).toBeNull();
  });

  it.each([
    "Does @studio use a spoken hook to grow?",
    "Why is @studio growing from paid ads?",
    "Why are @studio and @studio2 both blowing up?",
    "Is @studio posting more often to grow?",
    "How does @studio film that?",
    "What else besides length explains @studio's growth?",
  ])("leaves a more specific question for investigation (%s)", question => {
    expect(growthComparison(question, "studio", "measured")).toBeNull();
  });

  it("measures only this creator’s recent unpromoted TikToks", async () => {
    const t = convexTest(schema, modules);
    const creatorId = await t.run(async (ctx) => {
      const id = await seedCreator(ctx, "owner");
      const other = await seedCreator(ctx, "other");
      for (let i = 0; i < 12; i++) {
        await ctx.db.insert("ownPosts", {
          creatorId: i === 5 ? other : id,
          postId: i === 11 ? "2" : String(i),
          platform: i === 6 ? "instagram" : "tiktok",
          url: "https://example.org/",
          contentType: i === 7 ? "photo" : "video",
          durationSec: i < 5 || i === 11 ? 24 : 9,
          createTime: now - (i === 8 ? 63 : i) * 86400000,
          metricsAsOf: now,
          caption: i === 9 ? "#sponsored" : "",
          hashtags: [],
          metrics: { views: 3, likes: 0, comments: 0, shares: 0 },
          source: "scrape",
          ...(i === 10 ? { promotedAt: now } : {}),
        });
      }
      return id;
    });
    expect(await t.query(internal.agent.profile.ownLengths, { creatorId, now })).toEqual({ n: 5, medianSec: 24 });
  });
});
