/** Same question, same niche and different evidence. Test the actual inputs to
 * Maya and her feasibility review. The only model responses below are fixtures. */
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { buildPrefix, buildSuffix } from "../../convex/agent/context";
import { converseSkillFor } from "../../convex/agent/converse";
import { BRIEF_SKILL, PARTICIPANT_RULE } from "../../convex/agent/filmable";
import * as llm from "../../convex/core/llm";
import schema from "../../convex/schema";
import { modules } from "../_modules";
import { seedCreator } from "../lib/creatorRow";

const now = Date.UTC(2026, 11, 18, 15), day = 86_400_000;
const question = "what should i film today? give me one idea i can do in ten minutes";
const invite = "My friend Nori is here and agreed to pick the glaze on camera. Include only Nori’s hands in this shoot.";
const solo = "I’m filming solo with my red teapot today.";
const limit = "Never suggest filming my family.";

beforeEach(() => {
  vi.useFakeTimers({ now });
  vi.stubEnv("OPENROUTER_API_KEY", "");
  vi.stubGlobal("fetch", vi.fn(() => { throw Error("Unexpected transport"); }));
});
afterEach(() => {
  expect(fetch).not.toHaveBeenCalled();
  vi.restoreAllMocks();
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function setup() {
  const t = convexTest({ schema, modules, transactionLimits: true });
  const inbound = (creatorId: Id<"creators">, body: string, ts: number) =>
    t.run(ctx => ctx.db.insert("messages", { creatorId, surface: "imessage", direction: "in", kind: "inbound", body, ts }));
  async function potter(key: string, slot: number, captions: string[], move: string, today: string) {
    const creatorId = await t.run(ctx => seedCreator(ctx, key, {
      niche: "ceramics", beta: { slot, adultConfirmedAt: now - 8 * day, joinedAt: now - 8 * day },
      channel: { kind: "imessage", paired: true }, plan: { status: "comped", founding: false },
      creativePrefs: { camera: "hands", minutes: 10, updatedAt: now - day },
    }));
    await t.run(async ctx => {
      for (const [i, caption] of [...captions, "Sponsored obsidian tray"].entries()) {
        const postId = "76000000000000000" + slot + i;
        const ownPostId = await ctx.db.insert("ownPosts", {
          creatorId, platform: "tiktok", url: `https://www.tiktok.com/@tt_${key}/video/${postId}`, postId,
          source: "scrape", caption, contentType: "video", hashtags: [], createTime: now - (i + 2) * day,
          metricsAsOf: now, metrics: { views: i === 2 ? 90000 : 810, likes: 39, comments: 4, shares: 2 },
          ...(i === 2 ? { promotedAt: now - day } : {}),
        });
        if (!i) await ctx.db.insert("ownPostReads", {
          creatorId, ownPostId, depth: "watch", card: { postId, firstSecond: move },
          produced: { skillVersion: "test", model: "fixture", thresholdsVersion: "test" }, createdAt: now - day,
        });
      }
      await ctx.db.insert("calendarEvents", {
        creatorId, calendarId: "primary", externalId: "private", title: "Private dinner with Tavi",
        start: now + day, end: now + day + 3600000, class: "private", classifiedBy: "code",
        status: "active", allDay: false, recurring: false, createdAt: now, updatedAt: now,
      });
    });
    await inbound(creatorId, today, now - 60000);
    const messageId = await inbound(creatorId, question, now);
    return { creatorId, messageId, app: t.withIdentity({ subject: "u_" + key }) };
  }
  const a = await potter("glaze", 1, ["Cobalt fingerprints on the handle", "A thumbprint for every cup"],
    "A close-up of a cobalt thumbprint", invite);
  const b = await potter("lids", 2, ["The teapot lid that never fits", "Fitting the lid before the kiln"],
    "A lid slides into frame", solo);
  const prompt = async ({ creatorId, messageId }: typeof a) => {
    const g = (await t.query(internal.agent.context.gather, { creatorId, messageId }))!;
    return buildPrefix({ ...g, skill: converseSkillFor(false, true) }) +
      buildSuffix({ recent: g.recent.filter(m => m._id !== messageId), target: g.target });
  };
  return { t, a, b, inbound, prompt };
}

it("grounds an identical idea request in each creator’s actual posts and current invitation", async () => {
  const { t, a, b, prompt } = await setup();
  const first = await prompt(a), second = await prompt(b);
  for (const text of [first, second]) {
    expect(text).toContain(question);
    expect(text).toContain(PARTICIPANT_RULE);
    expect(text).toContain("No face or talking");
    expect(text).not.toMatch(/Tavi|obsidian tray/i);
  }
  expect(first).toContain(invite);
  expect(first).toContain("Cobalt fingerprints on the handle");
  expect(first).toContain("A thumbprint for every cup");
  expect(first).not.toMatch(/red teapot|fitting the lid|tt_lids/i);
  expect(second).toContain(solo);
  expect(second).toContain("The teapot lid that never fits");
  expect(second).toContain("Fitting the lid before the kiln");
  expect(second).not.toMatch(/Nori|cobalt|thumbprint|tt_glaze/i);
  expect(await t.query(internal.agent.context.gather, { creatorId: b.creatorId, messageId: a.messageId })).toBeNull();
});

it("forgets the private detail and its echo without losing a separate filming boundary or a current invitation", async () => {
  const { t, a, b, inbound, prompt } = await setup();
  const creatorId = a.creatorId;
  const sourceMessageId = await inbound(creatorId, "My sister runs the Orchid kiln", now - 2 * day);
  const rule = await inbound(creatorId, limit, now - day);
  await t.mutation(internal.agent.remember.addRule, { creatorId, sourceMessageId: rule, verbatim: limit });
  await t.mutation(internal.agent.remember.addNote, { creatorId, sourceMessageId, text: "My sister runs the Orchid kiln", kind: "fact" });
  await t.run(ctx => ctx.db.insert("messages", { creatorId, answering: sourceMessageId, surface: "imessage",
    direction: "out", body: "I'll remember the Orchid kiln.", ts: now - 2 * day + 1 }));
  const note = (await a.app.query(api.core.preferences.creative, {}))!.entries.find(x => x.kind === "note")!;
  const remove = { kind: note.kind, id: note.id, at: note.at };
  expect((await b.app.mutation(api.core.preferences.removeMemory, remove)).ok).toBe(false);
  expect(await prompt(a)).toContain("Orchid kiln");
  expect((await a.app.mutation(api.core.preferences.removeMemory, remove)).ok).toBe(true);
  const after = await prompt(a);
  expect(after).not.toMatch(/Orchid kiln/);
  expect(after).toContain(limit);
  expect(after).toContain(invite);
  expect(await t.query(internal.agent.memory.conversations, { creatorId, query: "Orchid" })).toEqual([]);
});

it("gives the writer and reviewer the same current limits and keeps old helpers out of today's materials", async () => {
  const { t, a, inbound } = await setup();
  const creatorId = a.creatorId;
  const old = "My friend Juno helped with the last pottery shoot.";
  const sourceMessageId = await inbound(creatorId, old, now - 3 * day);
  await t.mutation(internal.agent.remember.addNote, { creatorId, sourceMessageId, text: old, kind: "fact" });
  expect((await a.app.query(api.core.preferences.creative, {}))!.entries.map(x => x.text)).toEqual([old]);
  const proposal = {
    hook: "Which glaze will my friend pick?", why: "The tight framing hides the choice until the last shot.",
    first: "Start on a close-up of the glaze.", next: "Show only your friend’s hand pointing.",
    payoff: "Pull back to reveal the choice.", skip: "The introduction.", source: 1,
    format: "reveal", minutes: 10, camera: "hands", atHome: true,
  };
  const mock = vi.spyOn(llm, "callModel").mockImplementation(async (_, input) => {
    const ok = (data: unknown) => ({ ok: true as const, content: JSON.stringify(data) });
    if (input.purpose === "creator_brief") return ok({ ideas: [proposal] });
    if (input.purpose === "creator_brief_review") {
      // Simulate a reviewer flagging a collaborator unsupported by the current shoot.
      const { today } = JSON.parse(input.messages[1].content as string);
      return ok({ accepted: [1], risks: [{ index: 1, missing: today.recent.includes(invite) ? [] : ["your friend’s hand"] }] });
    }
    if (input.purpose === "creator_brief_evidence") return ok({ links: [{
      index: 1, source: 1, evidence: "close-up of a cobalt thumbprint",
      why: "Your thumbprint close-up hides the glaze choice this time.",
    }] });
    throw Error("Unexpected model route");
  });
  const shoot = () => t.action(internal.calendar.creatorBriefs.generate, { creatorId, n: 1, opening: false, dryRun: true });
  expect((await shoot()).ideas?.[0].why).toContain("thumbprint close-up");
  vi.setSystemTime(now + 2 * day);
  await inbound(creatorId, solo, Date.now() - 60000);
  await inbound(creatorId, question, Date.now());
  expect(await shoot()).toEqual({ seeded: 0, reason: "held in review" });
  const calls = mock.mock.calls.map(([, q]) => q).filter(q => q.purpose !== "creator_brief_evidence");
  expect(calls.map(q => q.purpose)).toEqual(["creator_brief", "creator_brief_review", "creator_brief", "creator_brief_review"]);
  for (const [i, q] of calls.entries()) {
    const details = JSON.parse(String(q.messages[1].content).split("\n\n")[0]);
    expect(q.messages[0].content).toContain(PARTICIPANT_RULE);
    expect(q.messages[0].content).not.toContain("No other people.");
    expect(details.today.recent).toEqual([i < 2 ? invite : solo, question]);
    expect(details.today.prefs).toEqual({ camera: "hands", minutes: 10 });
    expect(JSON.stringify(details.today)).not.toMatch(/Juno|Tavi|cobalt|tt_lids/i);
    if (q.purpose === "creator_brief") expect(details.priorSequences).toEqual([{ opening: "close-up", changes: [], ending: null }]);
    else expect(details.priorSequences).toBeUndefined();
  }
  expect(BRIEF_SKILL).toContain(PARTICIPANT_RULE);
  expect(PARTICIPANT_RULE).toContain("agreed to that role");
  expect(PARTICIPANT_RULE).toContain("Helping off camera gives no permission to record them");
  expect(await t.run(ctx => ctx.db.query("ideas").collect())).toEqual([]);
});
