/** Real Convex actions, queries, mutations, auth and fake provider transport.
 * Wall time advances independently of scheduled tasks to force stale replies. */
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import schema from "../../convex/schema";
import { api, internal } from "../../convex/_generated/api";
import type { Doc, Id } from "../../convex/_generated/dataModel";
import type { MutationCtx } from "../../convex/_generated/server";
import { menuPick } from "../../convex/core/imessage";
import { modules } from "../_modules";
import { seedCreator } from "../lib/creatorRow";

const T0 = Date.UTC(2026, 9, 1, 12);
const DAY = 86_400_000;
const url = "https://www.tiktok.com/@tt_alex/video/7400000000000000012";
const plan = {
  beta: { slot: 1, adultConfirmedAt: T0, joinedAt: T0 }, createdAt: T0,
  channel: { kind: "imessage", paired: true, pairedAt: T0 },
};
const features = { format: "voiceover", topics: ["running"], tone: "dry", lengthBucket: "15-30", sound: "none", source: "shape" };
const idea = (ctx: MutationCtx, creatorId: Id<"creators">, hook: string, more: Partial<Doc<"ideas">> = {}) =>
  ctx.db.insert("ideas", {
    creatorId, evidenceLinks: [], fit: "yes", fitWhy: "running", version: { hook }, messageText: hook,
    produced: { skillVersion: "t", model: "m", thresholdsVersion: "t" }, status: "sent", features,
    createdAt: Date.now(), sentAt: Date.now(), ...more,
  });

async function setup() {
  const t = convexTest(schema, modules);
  const creatorId = await t.run(ctx => seedCreator(ctx, "alex", plan));
  const other = await t.run(ctx => seedCreator(ctx, "sam", { ...plan, beta: { ...plan.beta, slot: 2 } }));
  const app = t.withIdentity({ subject: "u_alex" });
  let seq = 0;
  const text = async (body: string, kind = "inbound", owner = creatorId) => {
    const r = await t.mutation(internal.core.imessage.receiveInbound, {
      creatorId: owner, channelMessageId: "fake-" + (++seq), kind, body, ts: Date.now(),
    });
    expect(r.recorded).toBe(true);
    return r.messageId!;
  };
  const run = (messageId: Id<"messages">) => t.action(internal.agent.converse.run, { creatorId, messageId });
  const get = () => t.run(ctx => ctx.db.get(creatorId));
  const ledger = () => t.run(ctx => ctx.db.query("tasteEvents").withIndex("by_creator", q => q.eq("creatorId", creatorId)).collect());
  return { t, app, creatorId, other, text, run, get, ledger };
}

async function pairing() {
  const f = await setup();
  const { t, creatorId } = f;
  const ideaId = await t.run(ctx => idea(ctx, creatorId, "What's in my race bag?", {
    project: { stage: "ready", startedAt: T0, changedAt: T0 },
  }));
  vi.setSystemTime(T0 + 3 * DAY);
  const postId = await t.run(ctx => ctx.db.insert("ownPosts", {
    creatorId, platform: "tiktok", url, postId: "7400000000000000012", source: "scrape", caption: "race bag",
    contentType: "video", hashtags: [], createTime: T0 + 2 * DAY, metricsAsOf: Date.now(), multiple: 2,
    metrics: { views: 2000, likes: 50, comments: 6, shares: 10 },
  }));
  const proposed = { creatorId, ideaId, ownPostId: postId, confidence: "likely" as const, why: "similar hook" };
  expect(await t.mutation(internal.scout.matchPost.apply, proposed)).toEqual({ ok: true, suggested: true });
  expect(await t.run(ctx => ctx.db.query("messages").collect())).toEqual([]);
  return { ...f, postId, ideaId, proposed };
}

beforeEach(() => {
  vi.useFakeTimers({ now: T0 });
  vi.stubEnv("MODEL_FAKE", "1");
  vi.stubEnv("GEMINI_API_KEY", "");
  vi.stubEnv("OPENROUTER_API_KEY", "");
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("unexpected external request"); }));
});
afterEach(() => {
  expect(fetch).not.toHaveBeenCalled();
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("linking a posted video only with the creator's say-so", () => {
  it.each(["yes", "no"])("the creator texts a link and answers %s via a delivered Messages menu", async answer => {
    const { t, app, creatorId, ideaId, postId, text, run, ledger, get } = await pairing();
    vi.setSystemTime(Date.now() + 1000);
    const ask = await text("Is this one of your ideas? " + url + "?lang=en");
    expect((await run(ask)).ok).toBe(true);
    const prompt = await t.run(ctx => ctx.db.query("messages").order("desc").first());
    expect(prompt).toMatchObject({ surface: "imessage", kind: "match", direction: "out", proactive: false });
    expect(prompt!.body).toMatch(/race bag/i);
    expect(prompt!.body).not.toContain("7400000000000000012");
    expect(await ledger()).toEqual([]);
    // Simulate the provider receipt without sending anything to a real phone.
    await t.run(ctx => ctx.db.patch(prompt!._id, { deliveredAt: Date.now(), deliveryError: undefined, failedReceiptAt: undefined, withdrawnAt: undefined, heldReason: undefined }));
    vi.setSystemTime(Date.now() + 3_000);
    const tap = await text(menuPick(answer, prompt!.buttons)!, "button");
    vi.setSystemTime(Date.now() + 12_000);
    expect(await t.query(internal.core.burst.decide, { messageId: tap, now: Date.now() })).toEqual({ act: "run" });
    expect(await run(tap)).toEqual({ ok: true });
    const state = await t.run(ctx => ctx.db.get(ideaId));
    expect(state?.suggestedPostId).toBeUndefined();
    if (answer === "no") {
      expect(state).toMatchObject({ status: "sent", matchConfidence: "no", project: { stage: "ready" } });
      expect(state?.matchedPostId).toBeUndefined();
      expect(await ledger()).toEqual([]);
      return;
    }
    expect(state).toMatchObject({ status: "posted", matchedPostId: postId, postedAt: T0 + 2 * DAY });
    expect((await ledger()).map(e => [e.kind, e.weight])).toEqual([["posted", 3]]);
    await run(tap);
    await app.mutation(api.taste.events.markPosted, { ideaId });
    expect(await ledger()).toHaveLength(1);

    vi.setSystemTime(T0 + 6 * DAY);
    const sweep = () => t.action(internal.taste.outcomes.runAll, {});
    // Although four days have passed, the only reading was from the first day.
    expect((await sweep()).learned).toBe(0);
    await t.run(ctx => ctx.db.patch(postId, { metricsAsOf: Date.now() }));
    expect((await sweep()).learned).toBe(1);
    expect((await sweep()).learned).toBe(0);
    const c = (await get())!;
    expect(c.affinities[0].score).toBe(3);
    expect(c.performanceAffinities?.[0].score).toBeGreaterThan(0);
    vi.setSystemTime(T0 + 13 * DAY);
    expect((await app.mutation(api.core.learning.promotion, { id: postId, on: true, revision: 0 })).ok).toBe(true);
    expect((await get())!.affinities).toEqual(c.affinities);
    expect((await get())!.performanceAffinities).toEqual([]);
    expect((await ledger()).map(e => e.kind)).toEqual(["posted"]);
    expect((await t.run(ctx => ctx.db.get(ideaId)))?.outcomeMultiple).toBeUndefined();
    expect((await sweep()).learned).toBe(0);
    expect((await t.mutation(internal.taste.outcomes.learn, {
      creatorId, ideaId, ownPostId: postId, multiple: 2, verdict: "win", now: Date.now(),
    })).learned).toBe(false);
  });

  it("requires a delivered prompt and rejects guessable owner IDs, account changes, and unrelated links", async () => {
    const { t, other, creatorId, text, proposed, ledger, ideaId, postId } = await pairing();
    const fake = "match:" + ideaId + ":" + postId + ":yes";
    for (const owner of [other, creatorId]) {
      const sourceMessageId = await text(fake, "button", owner);
      expect((await t.mutation(internal.scout.matchPost.apply, { ...proposed, sourceMessageId, confidence: "certain" })).ok).toBe(false);
    }
    for (const body of ["How was this? " + url, "your idea? " + url + "1", "your idea? " + url.replace("@tt_alex", "@tt_sam"),
      "your idea? " + url.replace("www.tiktok.com", "example.com"), "your idea? " + url + "/pretend"]) {
      const sourceMessageId = await text(body);
      expect(await t.query(internal.scout.matchPost.choiceForLink, { creatorId, sourceMessageId, url })).toBeNull();
    }
    for (const different of [url + "1", "https://example.org/?reference=" + url, url + " " + url + "2"]) {
      const sourceMessageId = await text("I posted it! " + different);
      const result = await t.mutation(internal.agent.ideaTools.status, {
        creatorId, ideaId, sourceMessageId, act: "posted", postUrl: url,
      });
      expect(result.ok).toBe(false);
    }
    await t.run(ctx => ctx.db.patch(creatorId, { handles: { tiktok: "tt_someoneelse" } }));
    const sourceMessageId = await text("I posted your idea! " + url);
    expect(await t.query(internal.scout.matchPost.choiceForLink, { creatorId, sourceMessageId, url })).toBeNull();
    expect(await ledger()).toEqual([]);
  });

  it("a manual self-report can be linked later, once and to one project only", async () => {
    const { t, app, creatorId, postId, ideaId, ledger, text } = await pairing();
    await app.mutation(api.taste.events.markPosted, { ideaId });
    expect((await t.run(ctx => ctx.db.get(ideaId)))?.matchedPostId).toBeUndefined();
    const link = (id: Id<"ideas">, postUrl: string) => t.mutation(internal.agent.ideaTools.status, {
      creatorId, ideaId: id, act: "posted", postUrl,
    });
    expect((await link(ideaId, url.replace("www.tiktok.com", "evil.example"))).ok).toBe(false);
    expect((await link(ideaId, url + "9")).ok).toBe(false);
    const sourceMessageId = await text("I posted it! " + url + "?lang=en");
    expect((await t.mutation(internal.agent.ideaTools.status, {
      creatorId, ideaId, sourceMessageId, act: "posted", postUrl: url,
    })).ok).toBe(true);
    expect((await t.run(ctx => ctx.db.get(ideaId)))?.matchedPostId).toBe(postId);
    const second = await t.run(ctx => idea(ctx, creatorId, "another project", { sentAt: T0 }));
    expect((await link(second, url)).ok).toBe(false);
    expect(await ledger()).toHaveLength(1);
  });
});

describe("the next idea responds to creator choices", () => {
  it("keeps two runners' opposite tastes separate through six weeks, a quiet spell, a restore and a late rewrite", async () => {
    const { t, app, creatorId, other, get } = await setup();
    const sam = t.withIdentity({ subject: "u_sam" });
    const { buildPrefix } = await import("../../convex/agent/context");
    const prefix = async (id: Id<"creators">) => {
      const data = (await t.query(internal.agent.context.gather, { creatorId: id }))!;
      return buildPrefix({ ...data, skill: "write a new idea" });
    };
    const profile = () => t.query(internal.taste.profile.inputs, { creatorId });
    expect((await profile())?.events).toEqual([]);
    expect((await t.action(internal.taste.profile.rewrite, { creatorId })).ok).toBe(false);
    expect(await prefix(creatorId)).toContain("no note yet");
    const ids = [];
    for (let i = 0; i < 3; i++) {
      vi.setSystemTime(T0 + (i + 1) * DAY);
      const mine = await t.run(ctx => idea(ctx, creatorId, "running with my private amber shoes " + i));
      const theirs = await t.run(ctx => idea(ctx, other, "sam's blue shoes " + i));
      ids.push(mine);
      expect((await app.mutation(api.ui.saveIdea, { id: mine, saved: true })).ok).toBe(true);
      expect((await sam.mutation(api.ui.passIdea, { id: theirs })).ok).toBe(true);
      if (!i) {
        expect((await t.query(internal.taste.profile.dueForProfile, { now: Date.now() })).ids).toEqual([]);
        expect(await prefix(creatorId)).not.toContain("took format voiceover");
      }
    }
    expect((await t.query(internal.taste.profile.dueForProfile, { now: Date.now() })).ids).toEqual([creatorId, other]);
    const input = (await profile())!;
    expect(input.total).toBe(3);
    expect(input.events.map(x => x.kind)).toEqual(["save", "save", "save"]);
    expect(JSON.stringify(input)).not.toContain("sam's blue shoes");
    expect(await prefix(creatorId)).toMatch(/took .*format voiceover \(\+/);
    expect(await prefix(other)).toMatch(/passed on .*format voiceover \(-/);
    expect(await prefix(other)).not.toContain("private amber shoes");
    const commitProfile = () => t.mutation(internal.taste.profile.store, {
      creatorId, epoch: input.epoch, eventsSeen: input.total, eventIds: input.eventIds,
      version: input.version, ruleIds: input.ruleIds, text: "You saved three voiceover ideas this week.",
    });
    expect(await commitProfile()).toBe(true);
    expect(await commitProfile()).toBe(false);
    expect(await prefix(creatorId)).toContain("You saved three voiceover ideas this week.");
    const quiet = await t.run(ctx => idea(ctx, creatorId, "a topic they never reacted to"));
    vi.setSystemTime(T0 + 18 * DAY);
    await t.mutation(internal.taste.events.expireIgnored, {});
    expect((await t.run(ctx => ctx.db.get(quiet)))?.status).toBe("expired");
    expect((await t.query(internal.taste.profile.dueForProfile, { now: Date.now() })).ids).not.toContain(creatorId);
    expect((await t.action(internal.taste.profile.rewrite, { creatorId })).ok).toBe(false);
    expect((await get())?.affinities[0].n).toBe(3);
    for (const id of ids.slice(0, 2)) {
      const row = await t.run(ctx => ctx.db.get(id));
      expect(row?.status).toBe("sent");
      await app.mutation(api.ui.saveIdea, { id, saved: false });
    }
    expect(await commitProfile()).toBe(false);
    expect((await get())!.taste).toBeUndefined();
    expect((await profile())!.total).toBe(1);
    expect(await prefix(creatorId)).not.toContain("three voiceover ideas");
    expect((await get())?.affinities[0].n).toBe(1);
    expect((await app.query(api.ui.settings, {}))!.taste.likes).toEqual([]);

    const pass = await t.run(ctx => idea(ctx, creatorId, "something they initially passed on"));
    await app.mutation(api.ui.passIdea, { id: pass });
    vi.setSystemTime(T0 + 43 * DAY);
    expect((await app.mutation(api.ui.restoreIdea, { id: pass })).ok).toBe(true);
    await t.mutation(internal.taste.events.expireIgnored, {});
    expect((await t.run(ctx => ctx.db.get(pass)))?.status).toBe("sent");
    expect((await profile())!.events.map(e => e.kind)).toEqual(["save"]);
    expect((await t.run(ctx => ctx.db.get(other)))!.affinities[0].n).toBe(3);
  });

  it("undo outruns duplicate and delayed phone feedback, swipe indexing, and embedding completion", async () => {
    const { t, app, creatorId, other, text, get, ledger } = await setup();
    const ideaId = await t.run(ctx => idea(ctx, creatorId, "film my morning route"));
    const sourceMessageId = await text("love it! save this one");
    const screen = { creatorId, ideaId, messageId: sourceMessageId, kind: "reply_pos" };
    expect((await t.mutation(internal.taste.events.record, screen)).ok).toBe(true);
    expect((await t.mutation(internal.taste.events.record, screen)).ok).toBe(false);
    const save = () => t.mutation(internal.agent.ideaTools.status, { creatorId, ideaId, act: "save", sourceMessageId });
    expect((await save()).ok).toBe(true);
    expect((await ledger()).map(e => e.kind)).toEqual(["save"]);
    const row = { creatorId, kind: "swipe" as const, refId: String(ideaId), text: "film my morning route" };
    const memoryId = (await t.mutation(internal.agent.memory.upsert, row))!;
    await t.mutation(internal.agent.memory.upsert, { ...row, kind: "idea" });
    expect(await t.run(ctx => ctx.db.query("memories").collect())).toHaveLength(2);
    vi.setSystemTime(T0 + 30_000);
    await app.mutation(api.ui.saveIdea, { id: ideaId, saved: false });
    expect((await save()).ok).toBe(false);
    expect((await t.mutation(internal.taste.events.record, screen)).ok).toBe(false);
    expect((await t.mutation(internal.taste.events.record, { creatorId, ideaId, kind: "save" })).ok).toBe(false);
    expect((await t.action(internal.agent.memory.index, row)).ok).toBe(false);
    expect(await t.mutation(internal.agent.memory.finishEmbedding, { id: memoryId, text: row.text, embedding: [1] })).toBe(false);
    expect((await t.run(ctx => ctx.db.query("memories").collect())).map(r => r.kind)).toEqual(["idea"]);
    expect((await get())!.affinities).toEqual([]);
    expect(await ledger()).toEqual([]);
    const foreign = await text("save that", "inbound", other);
    expect((await t.mutation(internal.taste.events.record, { ...screen, messageId: foreign })).ok).toBe(false);
    expect((await t.mutation(internal.agent.ideaTools.status, { creatorId, ideaId, act: "pass", sourceMessageId: foreign })).ok).toBe(false);
    const passId = await text("not my thing");
    const pass = () => t.mutation(internal.agent.ideaTools.status, { creatorId, ideaId, act: "pass", sourceMessageId: passId });
    expect((await pass()).ok).toBe(true);
    vi.setSystemTime(Date.now() + 1_000);
    expect((await app.mutation(api.ui.restoreIdea, { id: ideaId })).ok).toBe(true);
    expect((await pass()).ok).toBe(false);
    expect(await ledger()).toEqual([]);
  });

  it("filters a flood of outcomes, malformed links and revoked message sources before composing the next note", async () => {
    const { t, app, creatorId, other, text } = await setup();
    const messageId = await text("I liked that hook");
    const one = await t.run(ctx => idea(ctx, creatorId, "first mile"));
    const two = await t.run(ctx => idea(ctx, creatorId, "finish line"));
    await app.mutation(api.ui.saveIdea, { id: one, saved: true });
    await app.mutation(api.ui.saveIdea, { id: two, saved: true });
    await t.mutation(internal.taste.events.record, { creatorId, kind: "heart", messageId, ideaId: two });
    const old = (await t.query(internal.taste.profile.inputs, { creatorId }))!;
    await t.run(async ctx => {
      await ctx.db.patch(messageId, { withdrawnAt: Date.now() });
      const foreign = await idea(ctx, other, "another creator's private example");
      await ctx.db.insert("tasteEvents", { creatorId, ideaId: foreign, kind: "heart", weight: 1, features: ["topic:private"], at: Date.now() });
      for (let i = 0; i < 30; i++) await ctx.db.insert("tasteEvents", {
        creatorId, ideaId: one, kind: "outcome_win", weight: 3, features: ["topic:result"], at: Date.now(),
      });
    });
    const input = await t.query(internal.taste.profile.inputs, { creatorId });
    expect(input?.total).toBe(2);
    expect(JSON.stringify(input)).not.toMatch(/private|outcome|result/);
    expect(await t.mutation(internal.taste.profile.store, {
      creatorId, epoch: old.epoch, version: old.version, eventIds: old.eventIds, ruleIds: old.ruleIds,
      eventsSeen: old.total, text: "late generated note",
    })).toBe(false);
    expect((await t.action(internal.taste.profile.rewrite, { creatorId })).ok).toBe(false);
  });
});

describe("corrections, usable evidence and revocation", () => {
  it("honors a new instruction in Messages and removes it from every next-read surface when revoked in You", async () => {
    const { t, app, creatorId, other, get, text } = await setup();
    const { buildPrefix } = await import("../../convex/agent/context");
    const prompt = async () => {
      const context = (await t.query(internal.agent.context.gather, { creatorId }))!;
      return buildPrefix({ ...context, skill: "choose a short video" }) + JSON.stringify(context.recent);
    };
    const original = "Never suggest filming at Maple Pool";
    const sourceMessageId = await text(original);
    const add = (verbatim: string, source = sourceMessageId, supersedesRule?: string, epoch = 0) =>
      t.mutation(internal.agent.remember.addRule, { creatorId, sourceMessageId: source, verbatim, supersedesRule, epoch });
    expect((await add("Never suggest filming me outdoors")).added).toBe(false);
    expect((await add(original, await text(original, "inbound", other))).added).toBe(false);
    expect((await add(original)).added).toBe(true);
    await t.mutation(internal.agent.remember.addNote, { creatorId, sourceMessageId, text: original, kind: "fact" });
    const note = (await get())!.notes[0];
    const oldMemory = { creatorId, kind: "note" as const, refId: note.id, text: original };
    expect(await t.mutation(internal.agent.memory.upsert, oldMemory)).toBeTruthy();
    expect(await prompt()).toContain("Maple Pool");
    await t.run(async ctx => {
      await ctx.db.insert("messages", { creatorId, surface: "imessage", direction: "out", answering: sourceMessageId,
        deliveredAt: Date.now(), body: "Got it, nothing about Maple Pool.", ts: Date.now() + 1 });
      await ctx.db.patch(creatorId, {
        dossier: { summary: "Avoid Maple Pool" }, dossierPrevious: { summary: "Maple Pool" },
        taste: { text: "Avoid Maple Pool", previous: "Maple Pool", version: 2, eventsSeen: 5, updatedAt: Date.now() },
      });
    });
    vi.setSystemTime(T0 + 14 * DAY);
    const corrected = "Only suggest swimming at Oak Baths";
    const source = await text("I changed my mind. " + corrected);
    expect((await add(corrected, source, "filming")).added).toBe(false);
    expect(await add(corrected, source, original)).toEqual({ added: true, superseded: true });
    expect(await prompt()).toContain("Oak Baths");
    expect(await prompt()).not.toContain("Maple Pool");
    expect(await t.mutation(internal.agent.memory.upsert, oldMemory)).toBeNull();
    expect((await add(original, sourceMessageId, undefined, 1)).added).toBe(false);
    expect(await t.query(internal.agent.memory.conversations, { creatorId, query: "Maple" })).toEqual([]);
    const entries = (await app.query(api.core.preferences.creative, {}))!.entries;
    expect(entries.map(e => e.text)).toEqual([corrected]);
    const rule = entries[0];
    expect((await app.mutation(api.core.preferences.removeMemory, { kind: "rule", id: rule.id, at: rule.at })).ok).toBe(true);
    expect(await prompt()).not.toMatch(/Oak Baths|Maple Pool/);
    expect((await get())!.memoryEpoch).toBe(2);
    expect((await t.query(internal.taste.profile.inputs, { creatorId }))!.rules).toEqual([]);
    expect((await t.action(internal.taste.profile.rewrite, { creatorId, expectedEpoch: 1 })).ok).toBe(false);
    expect((await add(corrected, source, undefined, 2)).added).toBe(false);
    expect(await t.query(internal.agent.context.gather, { creatorId, messageId: source })).toBeNull();
  });

  it("does not assume attendance or convert a temporary routine into a permanent identity", async () => {
    const { t, app, creatorId, text, get } = await setup();
    const message = "I'm planning to film at the Alder race on Sunday";
    const sourceMessageId = await text(message);
    const args = { creatorId, sourceMessageId, kind: "life" as const, expiresDays: 5, after: "won the Alder race" };
    expect((await t.mutation(internal.agent.remember.addNote, { ...args, text: "won the Alder race" })).added).toBe(false);
    expect((await t.mutation(internal.agent.remember.addNote, { ...args, text: message })).added).toBe(true);
    const nightly = () => t.mutation(internal.agent.consolidate.consolidateOne, { creatorId, now: Date.now() });
    for (let i = 1; i <= 5; i++) {
      vi.setSystemTime(T0 + i * DAY);
      await text("give me a caption");
    }
    vi.setSystemTime(T0 + 6 * DAY);
    await nightly();
    expect((await get())?.preferredSendHour).toBe(12);
    const entries = (await app.query(api.core.preferences.creative, {}))!.entries;
    expect(entries[0].text).toMatch(/outcome unconfirmed.*Alder/);
    expect(entries[0].text).not.toContain("won");
    vi.setSystemTime(T0 + 55 * DAY);
    await nightly();
    expect((await get())!.preferredSendHour).toBeUndefined();
    expect((await app.query(api.core.preferences.creative, {}))!.entries).toEqual([]);
    const m = await text("I film on Sundays");
    await t.run(ctx => ctx.db.patch(m, { withdrawnAt: Date.now() }));
    const source = { creatorId, sourceMessageId: m, epoch: 0 };
    expect(await t.mutation(internal.agent.remember.setFilmPrefs, { ...source, days: [0], hour: null, said: "Sundays" })).toBe(false);
    expect(await t.mutation(internal.agent.remember.recordExperience, { ...source, kind: "preference", quote: "I film on Sundays" })).toBe(false);
    expect((await t.mutation(internal.agent.remember.addRule, { ...source, verbatim: "I film on Sundays" })).added).toBe(false);
  });

  it("keeps authorized owner reach separate from public views and removes a switched account from the next context", async () => {
    const { t, creatorId, ideaId, postId } = await pairing();
    const { clearTikTokEvidence } = await import("../../convex/taste/separation");
    const now = T0 + 6 * DAY;
    vi.setSystemTime(now);
    const conn = await t.run(async ctx => {
      await ctx.db.patch(creatorId, { ownership: "verified" });
      await ctx.db.patch(postId, { source: "zernio", metricsAsOf: now, caption: "PRIVATEJUNIPER morning long run",
        reachMultiple: 0.4, connected: {
          accountId: "owner-a", asOf: now, syncStatus: "synced", views: 2000, reach: 431,
          likes: 50, comments: 6, shares: 10, saves: null, impressions: null, clicks: null, follows: null,
          avgWatchMs: null, totalWatchMs: null, skipRatePct: null, durationSec: null,
        },
      });
      await ctx.db.patch(ideaId, { status: "posted", matchedPostId: postId, postedAt: T0 + 2 * DAY,
        matchConfidence: "certain", suggestedPostId: undefined });
      return await ctx.db.insert("connections", {
        creatorId, provider: "zernio", status: "connected", updatedAt: now,
        zernioGeneration: 1, zernioAccountId: "owner-a",
        zernioAccounts: [{ platform: "tiktok", username: "tt_alex", accountId: "owner-a", canFetchAnalytics: true, needsReconnect: false }],
      });
    });
    const inputs = () => t.query(internal.taste.outcomes.pending, { creatorId, now });
    const rows = await inputs();
    expect(rows).toMatchObject([{ verdict: "flop", multiple: 0.4, ideaId, ownPostId: postId }]);
    const context = () => t.query(internal.agent.context.gather, { creatorId });
    expect((await context())?.personal).toContain("431");
    expect((await context())?.personal).toContain("PRIVATEJUNIPER");
    const memory = { creatorId, kind: "post" as const, refId: String(postId), text: "PRIVATEJUNIPER morning long run" };
    expect(await t.mutation(internal.agent.memory.upsert, memory)).toBeTruthy();
    await t.run(async ctx => {
      await ctx.db.patch(conn, { status: "needs_reconnect" });
    });
    expect(await inputs()).toEqual([]);
    expect((await t.mutation(internal.taste.outcomes.learn, { creatorId, ...rows[0], now })).learned).toBe(false);
    expect(await t.mutation(internal.agent.memory.upsert, memory)).toBeNull();
    expect(await t.query(internal.agent.memory.lexical, { creatorId, query: "PRIVATEJUNIPER" })).toEqual([]);
    const after = (await context())!;
    expect(after.personal + after.voice + after.history).not.toContain("PRIVATEJUNIPER");
    expect(JSON.stringify(await t.query(internal.review.weekly.inputs, { creatorId, now }))).not.toContain("PRIVATEJUNIPER");
    await t.run(async ctx => {
      await ctx.db.patch(conn, { status: "connected", zernioGeneration: 2, zernioAccountId: "owner-b",
        zernioAccounts: [{ platform: "tiktok", username: "tt_new", accountId: "owner-b", canFetchAnalytics: true, needsReconnect: false }],
      });
      await ctx.db.patch(creatorId, { handles: { tiktok: "tt_new" } });
    });
    expect(await inputs()).toEqual([]);
    expect((await context())?.personal).not.toContain("PRIVATEJUNIPER");
    await t.run(ctx => clearTikTokEvidence(ctx, creatorId));
    expect((await t.run(ctx => ctx.db.get(ideaId)))?.matchedPostId).toBeUndefined();
    expect((await context())?.personal).not.toContain("PRIVATEJUNIPER");
  });
});

describe("bounded passes across the beta cohort", () => {
  it("checks all 50 creators, skips thin, paused and deleting accounts, and pages beyond saved projects", async () => {
    const t = convexTest(schema, modules);
    const people = await t.run(async ctx => {
      const rows = [];
      for (let i = 0; i < 50; i++) {
        const status = i === 0 ? "paused" : i === 1 ? "deleting" : "comped";
        const creatorId = await seedCreator(ctx, "cohort" + i, { ...plan, beta: { ...plan.beta, slot: i + 1 }, plan: { status, founding: false } });
        const evidence = [];
        for (let j = 0; j < (i % 2 ? 3 : 2); j++) {
          const ideaId = await idea(ctx, creatorId, "Creator " + i + " running route " + j, { savedAt: T0 });
          evidence.push(ideaId);
          await ctx.db.insert("tasteEvents", { creatorId, ideaId, at: T0, kind: "save", features: ["topic:running"], weight: 1 });
        }
        rows.push({ creatorId, evidence });
      }
      return rows;
    });
    const last = people[49].creatorId;
    const waiting = await t.run(ctx => idea(ctx, last, "unused idea at the end of the batch"));
    vi.setSystemTime(T0 + 5 * DAY);
    expect((await t.mutation(internal.taste.events.expireIgnored, {})).expired).toBe(0);
    await t.finishAllScheduledFunctions(() => vi.runAllTimers(), 100);
    expect((await t.run(ctx => ctx.db.get(waiting)))?.status).toBe("expired");
    expect((await t.run(ctx => ctx.db.get(people[0].evidence[0])))?.status).toBe("sent");
    const eligible = [];
    let cursor: string | undefined;
    do {
      const page = await t.query(internal.taste.profile.dueForProfile, { now: Date.now(), cursor });
      eligible.push(...page.ids);
      cursor = page.next ?? undefined;
    } while (cursor);
    expect(eligible).toEqual(people.filter((_, i) => i >= 3 && i % 2).map(p => p.creatorId));
    expect(new Set(eligible).size).toBe(24);
    expect((await t.query(internal.taste.profile.inputs, { creatorId: people[1].creatorId }))).toBeNull();
    expect((await t.action(internal.taste.profile.rewrite, { creatorId: last })).ok).toBe(true);
    expect((await t.action(internal.taste.profile.rewrite, { creatorId: last })).ok).toBe(false);
    expect((await t.run(ctx => ctx.db.get(last)))?.taste?.version).toBe(1);
  });

  it("rejects partial counts, old snapshots, ambiguous attribution, stale writes and a downgraded subscription", async () => {
    const { t, creatorId, other, ideaId, postId } = await pairing();
    const now = T0 + 6 * DAY;
    vi.setSystemTime(now);
    const pending = () => t.query(internal.taste.outcomes.pending, { creatorId, now });
    await t.run(async ctx => {
      await ctx.db.patch(ideaId, { status: "posted", postedAt: T0 + 2 * DAY, matchConfidence: "certain",
        matchedPostId: postId, suggestedPostId: undefined });
      await ctx.db.patch(postId, { metricsAsOf: now });
    });
    const eligible = (await pending())[0];
    expect(eligible).toMatchObject({ verdict: "win", multiple: 2 });
    for (const patch of [
      { promotedAt: now }, { contentType: "photo" as const }, { multiple: -1 }, { multiple: NaN },
      { creatorId: other }, { metricsAsOf: now + DAY }, { metricsAsOf: T0 + 3 * DAY },
      { metrics: { views: -1, likes: 1, comments: 0, shares: 0 } },
    ]) {
      const original = (await t.run(ctx => ctx.db.get(postId)))!;
      await t.run(ctx => ctx.db.patch(postId, patch));
      expect(await pending()).toEqual([]);
      const { _id, _creationTime, ...fields } = original;
      void _creationTime;
      await t.run(ctx => ctx.db.replace(_id, fields));
    }
    expect(await t.query(internal.taste.outcomes.pending, { creatorId, now: now + 8 * DAY })).toEqual([]);
    const collision = await t.run(ctx => idea(ctx, creatorId, "another project", { status: "posted", sentAt: T0,
      matchedPostId: postId, postedAt: T0 + 2 * DAY, matchConfidence: "certain" }));
    expect(await pending()).toEqual([]);
    await t.run(ctx => ctx.db.patch(collision, { matchedPostId: undefined }));
    await t.run(ctx => ctx.db.patch(postId, { multiple: 0.25 }));
    expect((await t.mutation(internal.taste.outcomes.learn, { creatorId, now, ...eligible })).learned).toBe(false);
    const actual = (await pending())[0];
    expect(actual).toMatchObject({ verdict: "flop", multiple: 0.25 });
    await t.run(ctx => ctx.db.patch(creatorId, { plan: { status: "canceled", founding: false } }));
    expect((await t.mutation(internal.taste.outcomes.learn, { creatorId, now, ...actual })).learned).toBe(false);
    expect(await pending()).toEqual([]);
    expect((await t.run(ctx => ctx.db.get(creatorId)))?.performanceAffinities ?? []).toEqual([]);
  });
});
