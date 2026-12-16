/**
 * The month plan: built on what they're good at, tied to their goal, at a pace they can keep, proposed
 * not imposed; agreeing keeps its goal and why; it waits for morning; it rides with the first week.
 */
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import schema from "../../schema";
import { internal } from "../../_generated/api";
import { modules } from "../../../tests/_modules";
import { seedCreator } from "../../../tests/lib/creatorRow";
import { MONTH_PLAN_SKILL, parseMonthPlan } from "../monthPlan";
import { growthSection, type GrowthPlan } from "../growth";

const NOW = Date.UTC(2026, 9, 1, 15, 0);
const json = (o: Record<string, unknown>) => JSON.stringify({ goal: "all of it lol", goalStated: true, builtOn: ["letting a scene breathe, no talking"], formats: ["night pan with one line of text"], postsPerWeek: 3, test: "a 10-second cut vs your usual 30", howItHelps: "steady posts of what already beats your normal, so you learn what hits and keep a rhythm", lane: "city at night", keywords: ["london", "night walk"], message: "you said all of it, so here's the month…", ...o });

describe("parsing (pure)", () => {
  it("keeps the goal, what it's built on and how it gets there; review in four weeks; proposed, not set", () => {
    const r = parseMonthPlan(json({}), { keywords: [], postsPerWeek: 2 }, NOW)!;
    expect(r.plan).toMatchObject({ goal: "all of it lol", goalStated: true, builtOn: ["letting a scene breathe, no talking"], status: "proposed", postsPerWeek: 3, reviewAt: NOW + 28 * 86_400_000 });
    expect(r.plan.howItHelps).toMatch(/learn what hits/);
  });
  it("holds the pace to theirs or one more, never homework", () => {
    expect(parseMonthPlan(json({ postsPerWeek: 7 }), { keywords: [], postsPerWeek: 2 }, NOW)!.plan.postsPerWeek).toBe(3);
    expect(parseMonthPlan(json({ postsPerWeek: 0 }), { keywords: [], postsPerWeek: 2 }, NOW)!.plan.postsPerWeek).toBe(2);
  });
  it("no goal, no message or no lane words means no plan (the week still goes)", () => {
    expect(parseMonthPlan(json({ goal: "" }), { keywords: [], postsPerWeek: 2 }, NOW)).toBeNull();
    expect(parseMonthPlan(json({ message: "" }), { keywords: [], postsPerWeek: 2 }, NOW)).toBeNull();
    expect(parseMonthPlan(json({ keywords: [] }), { keywords: [], postsPerWeek: 2 }, NOW)).toBeNull();
    expect(parseMonthPlan(json({ keywords: [] }), { keywords: ["london"], postsPerWeek: 2 }, NOW)?.plan.keywords).toEqual(["london"]);
    expect(parseMonthPlan("no json here", { keywords: ["x"], postsPerWeek: 2 }, NOW)).toBeNull();
  });
  it("the skill builds on strengths, never a one-off, opens with their goal and says how it reaches it", () => {
    expect(MONTH_PLAN_SKILL).toMatch(/never on the setting of a one-off/);
    expect(MONTH_PLAN_SKILL).toMatch(/Open with their goal in their words/);
    expect(MONTH_PLAN_SKILL).toMatch(/how it gets them to that goal/);
    expect(MONTH_PLAN_SKILL).toMatch(/I'm guessing you mainly want/);
  });
});

describe("on rows", () => {
  it("agreeing to the proposal sets it running and keeps its goal and why; her context says which", async () => {
    const t = convexTest(schema, modules);
    const c = await t.run((ctx) => seedCreator(ctx, "mp1"));
    const proposed = parseMonthPlan(json({}), { keywords: [], postsPerWeek: 2 }, NOW)!.plan;
    await t.mutation(internal.agent.monthPlan.store, { creatorId: c, plan: proposed });
    expect(growthSection({ standing: "new", laneConfirmed: false, plan: proposed, now: NOW, timeZone: "UTC" })).toMatch(/proposed, not agreed yet[\s\S]*Their goal: all of it lol[\s\S]*How it reaches the goal/);
    await t.mutation(internal.agent.growth.setPlan, { creatorId: c, lane: "city at night", keywords: ["london"], postsPerWeek: 2, setBy: "chat", now: NOW + 3_600_000 });
    const after = (await t.run((ctx) => ctx.db.get(c)))!.growthPlan as GrowthPlan;
    expect(after).toMatchObject({ status: "running", goal: "all of it lol", postsPerWeek: 2, howItHelps: proposed.howItHelps, reviewAt: proposed.reviewAt });
  });

  it("at night it waits for morning; it is what day one schedules after the read", async () => {
    const t = convexTest(schema, modules);
    const c = await t.run((ctx) => seedCreator(ctx, "mp2", { timezone: "UTC", channel: { paired: true, pairedAt: NOW - 86_400_000 * 3, kind: "telegram", chatId: "9" } }));
    const before = Date.now;
    Date.now = () => Date.UTC(2026, 9, 1, 23, 30);
    try {
      expect(await t.action(internal.agent.monthPlan.proposeThenWeek, { creatorId: c })).toEqual({ proposed: false, reason: "quiet hours; proposing in the morning" });
    } finally { Date.now = before; }
    expect(readFileSync(new URL("../../onboarding/firstRead.ts", import.meta.url), "utf8")).toMatch(/FIRST_PLAN_DELAY_MS, internal\.agent\.monthPlan\.proposeThenWeek/);
  });
});

describe("an explicit pace, applied by code", () => {
  it("reads only a clear pace", async () => {
    const { obviousCadence } = await import("../classify");
    expect(obviousCadence("2 a week is more realistic for me")).toBe(2);
    expect(obviousCadence("let's do three posts a week")).toBe(3);
    expect(obviousCadence("2x/week")).toBe(2);
    expect(obviousCadence("twice a week")).toBe(2);
    expect(obviousCadence("should i post 3 a week?"), "a question is hers to answer").toBeNull();
    expect(obviousCadence("i went to the gym 4 times last week")).toBeNull();
    expect(obviousCadence("10 a week")).toBeNull();
  });
  it("is wired before her reply, only with a plan in place, and keeps the plan's goal", () => {
    const src = readFileSync(new URL("../converse.ts", import.meta.url), "utf8");
    expect(src).toMatch(/obviousCadence\(target\.body\)[\s\S]{0,400}internal\.agent\.growth\.setPlan/);
    expect(src).toMatch(/gp\.status === "proposed" \|\| gp\.status === "running"/);
    expect(readFileSync(new URL("../growth.ts", import.meta.url), "utf8")).toMatch(/prev\.status === "running" && prev\.goal\) Object\.assign\(plan, \{ goal: prev\.goal/);
  });
});

describe("what nobody outside can know", () => {
  it("is in every prompt, in the stable part", async () => {
    const { buildPrefix, PLATFORM_HONESTY } = await import("../context");
    const { CACHE_BREAK } = await import("../../integrations/openrouter/client");
    expect(PLATFORM_HONESTY).toMatch(/Do not invent a ranking mechanism/);
    expect(PLATFORM_HONESTY).toMatch(/Public views reveal neither distribution nor retention/);
    const prefix = buildPrefix({ creator: { handles: {}, niche: "", timezone: "UTC", quietHours: { start: "22:00", end: "07:00" }, plan: { status: "active" }, notes: [] } as never, directives: [], skill: "x" });
    expect(prefix.split(CACHE_BREAK)[0]).toContain(PLATFORM_HONESTY);
  });
});
