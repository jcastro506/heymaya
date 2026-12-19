/**
 * One burst, one reply (2026-11-02). Adina's Halloween burst: two videos, "oh sorry i sent the wrong videos",
 * two more, "this is for halloween", "or should i use housewife?", "which audio track", then "stop trxtimg for
 * a minute pls". She got ten replies, a review of the wrong videos, and three more after "stop".
 */
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import schema from "../../schema";
import { api, internal } from "../../_generated/api";
import type { Doc, Id } from "../../_generated/dataModel";
import { modules } from "../../../tests/_modules";
import { seedCreator } from "../../../tests/lib/creatorRow";
import { cleanup, newWorld } from "../../../tests/beta/journeys/world";
import * as llm from "../llm";
import { asksForOnDemand, burstOf, burstTranscript, hushed, HUSH_MS, MAX_HOLD_MS, mightBeHush, SETTLE_MS, superseded, turnDecision } from "../burst";

type T = ReturnType<typeof convexTest>;
const id = (s: string) => s as Id<"messages">;
const row = (s: string, direction: "in" | "out", ts: number, kind = direction === "in" ? "inbound" : "reply") => ({ _id: id(s), direction, kind, ts });

beforeEach(() => { process.env.BURST_SETTLE_SCALE = "1"; });
afterEach(() => { vi.restoreAllMocks(); process.env.BURST_SETTLE_SCALE = "0"; });

describe("what a burst is", () => {
  it("everything they sent since her last text, taps and reactions left out", () => {
    const rows = [row("o1", "out", 1), row("i1", "in", 2, "file"), row("r", "in", 3, "reaction"), row("i2", "in", 4), row("i3", "in", 5)];
    expect(burstOf(rows, id("i3")).map((m) => m._id)).toEqual(["i1", "i2", "i3"]);
    expect(burstOf(rows, id("i1")).map((m) => m._id)).toEqual(["i1"]);
  });
  it("a reply she withdrew is not a boundary", () => {
    const rows = [row("o1", "out", 1), row("i1", "in", 2), { ...row("o2", "out", 3), withdrawnAt: 4 }, row("i2", "in", 5)];
    expect(burstOf(rows, id("i2")).map((m) => m._id)).toEqual(["i1", "i2"]);
  });
  it("the transcript numbers the videos in the order they came", () => {
    const v = { kind: "file", fileMime: "video/mp4", hasFile: true, body: "" };
    expect(burstTranscript([v, v, { kind: "inbound", fileMime: null, hasFile: false, body: "oh sorry wrong videos" }, v, { ...v, body: "between these 2" }]))
      .toBe("[video 1]\n[video 2]\noh sorry wrong videos\n[video 3]\n[video 4] between these 2");
  });
});

describe("run, wait, or leave it to the newer turn", () => {
  const now = 1_000_000;
  it("waits a few seconds after their last text, longer for a video", () => {
    expect(turnDecision({ target: row("a", "in", now - 2_000), newer: [], burstStartTs: now - 2_000, now, command: false })).toEqual({ act: "wait", ms: SETTLE_MS.text - 2_000 });
    expect(turnDecision({ target: row("a", "in", now - 2_000, "file"), newer: [], burstStartTs: now - 2_000, now, command: false })).toEqual({ act: "wait", ms: SETTLE_MS.file - 2_000 });
    expect(turnDecision({ target: row("a", "in", now - SETTLE_MS.text), newer: [], burstStartTs: now - 9_000, now, command: false })).toEqual({ act: "run" });
  });
  it("a vendor clock ahead of ours never makes her wait longer than one settle", () => {
    expect(turnDecision({ target: row("a", "in", now + 60_000), newer: [], burstStartTs: now, now, command: false })).toEqual({ act: "wait", ms: SETTLE_MS.text });
  });
  it("a newer text means the newer turn answers it all", () => {
    expect(turnDecision({ target: row("a", "in", now - 30_000), newer: [row("b", "in", now - 1_000)], burstStartTs: now - 30_000, now, command: false }).act).toBe("skip");
  });
  it("a reaction or a tap behind it doesn't count as newer", () => {
    expect(turnDecision({ target: row("a", "in", now - 30_000), newer: [row("b", "in", now - 1_000, "reaction"), row("c", "in", now, "button")], burstStartTs: now - 30_000, now, command: false })).toEqual({ act: "run" });
  });
  it("a command always runs, and a burst past the hold gets answered even while they type", () => {
    expect(turnDecision({ target: row("a", "in", now - 1_000), newer: [row("b", "in", now)], burstStartTs: now - 1_000, now, command: true })).toEqual({ act: "run" });
    expect(turnDecision({ target: row("a", "in", now - 20_000), newer: [row("b", "in", now)], burstStartTs: now - MAX_HOLD_MS - 1, now, command: false })).toEqual({ act: "run" });
  });
  it("a tap is never held or skipped", () => {
    expect(turnDecision({ target: row("a", "in", now, "button"), newer: [row("b", "in", now)], burstStartTs: now, now, command: false })).toEqual({ act: "run" });
  });
  it("a reply in the works is stale once they write again", () => {
    expect(superseded({ answering: row("a", "in", now - 40_000), newer: [row("b", "in", now - 5_000)], burstStartTs: now - 40_000, now })).toBe(true);
    expect(superseded({ answering: row("a", "in", now - 40_000), newer: [], burstStartTs: now - 40_000, now })).toBe(false);
  });
});

describe("hold on", () => {
  it("only a short text while she's busy is worth asking about", () => {
    expect(mightBeHush("stop trxtimg for a minute pls", true)).toBe(true);
    expect(mightBeHush("stop trxtimg for a minute pls", false)).toBe(false);
    expect(mightBeHush("https://www.tiktok.com/@x/video/1", true)).toBe(false);
  });
  it("still checks ordinary pauses and interruptions mixed with filming instructions", () => {
    for (const text of [
      "wait", "one sec", "hold on please", "brb", "shhh", "stop trxtimg for a minute pls",
      "hold up, no voice", "no talking for five minutes", "wait a sec, no talking",
      "wait for the reveal. stop texting me for a minute", "no voice, give me 5 mins",
      "no talking. please don’t reply yet", "wait, should I wait for the drop?",
    ]) expect(mightBeHush(text, true), text).toBe(true);
  });
  it("a filming constraint cannot withdraw a queued reply even if the screener would say yes", async () => {
    const t = convexTest(schema, modules);
    const creatorId = await t.run(ctx => seedCreator(ctx, "film"));
    const now = Date.now();
    const pending = await t.run(ctx => ctx.db.insert("messages", {
      creatorId, direction: "out", surface: "imessage", kind: "reply", body: "Try the lid switch.", ts: now - 1000,
    }));
    const model = vi.spyOn(llm, "callModel").mockResolvedValue({ ok: true, content: "yes" });
    const check = async (text: string) => {
      const messageId = await inbound(t, creatorId, text, now);
      return t.action(internal.core.burst.checkHush, { creatorId, messageId, text });
    };
    for (const text of [
      "just the first shot for me. no talking, five minutes",
      "show me an example", "what could i put on screen in 5 words max", "give me the first shot",
      "give me the opening shot, no voice",
      "No voice.", "no talking", "no voiceover, just text on screen",
      "wait for the reveal", "Should I wait for the drop or cut on the beat?",
    ]) expect(await check(text), text).toEqual({ hush: false });
    expect(model).not.toHaveBeenCalled();
    expect((await t.run(ctx => ctx.db.get(creatorId)))?.hushedAt).toBeUndefined();
    expect(await t.query(internal.core.burst.isWithdrawn, { messageId: pending })).toBe(false);
    expect(await check("wait for the reveal. hold on, one sec")).toEqual({ hush: true });
    expect(model).toHaveBeenCalledOnce();
    expect(await t.query(internal.core.burst.isWithdrawn, { messageId: pending })).toBe(true);
  });
  it("lasts until they write again, and never past the window", () => {
    expect(hushed({ hushedAt: 100 }, null, 200)).toBe(true);
    expect(hushed({ hushedAt: 100 }, 150, 200)).toBe(false);
    expect(hushed({ hushedAt: 100 }, null, 100 + HUSH_MS)).toBe(false);
    expect(hushed({}, null, 200)).toBe(false);
  });
});

async function inbound(t: T, creatorId: Id<"creators">, body: string, ts: number, kind = "inbound") {
  return await t.run((ctx) => ctx.db.insert("messages", { creatorId, direction: "in", surface: "imessage", body, kind, ts }));
}

describe("durable texting preferences", () => {
  it("leaves frequency and quiet hours to settings while keeping temporary stops separate", () => {
    for (const text of [
      "only text me when i ask", "Text me only if I ask.", "Can you please only message me when I ask?",
      "don’t ping me unless i ask", "please only text me when i ask, thanks",
    ]) {
      expect(asksForOnDemand(text), text).toBe(true);
      expect(mightBeHush(text, true), text).toBe(false);
    }
    for (const text of ["don't text me before 10am or after 8pm", "text me less often", "message me once a week"]) {
      expect(asksForOnDemand(text), text).toBe(false);
      expect(mightBeHush(text, true), text).toBe(false);
    }
    for (const text of ["hold on", "don't text me for five minutes", "pause. only text me when i ask", "STOP"]) {
      expect(mightBeHush(text, true), text).toBe(true);
    }
    for (const text of ['caption: "only text me when i ask"', "only text me when i ask for ideas",
      "only text me when i ask today", "what if I only text you when I ask?", "STOP"]) {
      expect(asksForOnDemand(text), text).toBe(false);
    }
  });

  it("persists an exact signed request without a model, preserves quiet hours, then respects STOP", async () => {
    const w = newWorld();
    try {
      await w.t.mutation(internal.onboarding.beta.configure, { mode: "open" });
      const c = await w.create(1);
      await w.admit(c);
      await c.app.mutation(api.onboarding.starter.create, {
        format: "routine", camera: "hands", subject: "penny-sized watercolors", minutes: 10,
      });
      await w.pairByText(c);
      await w.settle();
      const base = llm.callModel;
      const model = vi.spyOn(llm, "callModel").mockImplementation(async (ctx, q) => {
        if (q.purpose === "hush_check") return { ok: true, content: "yes" };
        if (q.purpose === "classify") return { ok: true, content: JSON.stringify({
          intent: "manage", action: "quiet_hours", start: "20:00", end: "10:00",
        }) };
        return base(ctx, q);
      });
      const send = async (id: string, body: string) => {
        vi.setSystemTime(Date.now() + 10_000);
        expect(await w.incoming(c, id, body)).toBe(200);
        await w.settle();
        await w.audit();
      };
      const quietHours = { start: "20:00", end: "10:00" };
      await send("hours", "don't text me before 10am or after 8pm");
      expect(await c.app.query(api.ui.settings, {})).toMatchObject({ quietHours, attentionPace: "few" });
      model.mockClear();
      const before = w.counters().acceptedParts;
      await send("ask", "only text me when i ask");
      expect(model).not.toHaveBeenCalled();
      expect(w.counters().acceptedParts).toBe(before + 1);
      expect((await w.history(c)).at(-1)?.body).toMatch(/only text when you ask/i);
      expect(await c.app.query(api.ui.settings, {})).toMatchObject({ quietHours, attentionPace: "asked", paused: false, optedOut: false });
      expect((await w.t.run(ctx => ctx.db.get(c.creatorId)))?.hushedAt).toBeUndefined();
      await send("stop", "STOP");
      expect(await c.app.query(api.ui.settings, {})).toMatchObject({ optedOut: true, attentionPace: "asked" });
    } finally {
      cleanup();
    }
  }, 20_000);
});

describe("on the rows (fail-closed)", () => {
  it("a reply is held when they wrote again while it was being written; a fresh one goes", async () => {
    const t = convexTest(schema, modules);
    const c = await t.run((ctx) => seedCreator(ctx, "a"));
    const now = Date.now();
    const first = await inbound(t, c, "which sound should i use", now - 30_000);
    await inbound(t, c, "this is for halloween", now - 2_000);
    const stale = await t.mutation(internal.core.messages.send, { creatorId: c, surface: "telegram", body: "Thriller.", dedupeKey: `reply:${first}`, proactive: false, kind: "reply", answering: first });
    expect(stale).toMatchObject({ sent: false, held: "superseded by their newer message" });
    const latest = await inbound(t, c, "which audio track", now - 1_000);
    const ok = await t.mutation(internal.core.messages.send, { creatorId: c, surface: "telegram", body: "Housewife.", dedupeKey: `reply:${latest}`, proactive: false, kind: "reply", answering: latest });
    expect(ok.sent).toBe(true);
  });

  it("the older turns of a burst skip; the newest runs (after it settles)", async () => {
    const t = convexTest(schema, modules);
    const c = await t.run((ctx) => seedCreator(ctx, "a"));
    const now = Date.now();
    const a = await inbound(t, c, "[video]", now - 20_000, "file");
    const b = await inbound(t, c, "which sound", now - 3_000);
    expect(await t.query(internal.core.burst.decide, { messageId: a, now })).toMatchObject({ act: "skip" });
    expect(await t.query(internal.core.burst.decide, { messageId: b, now })).toMatchObject({ act: "wait" });
    expect(await t.query(internal.core.burst.decide, { messageId: b, now: now + SETTLE_MS.text })).toEqual({ act: "run" });
    const burst = await t.query(internal.core.burst.burstFor, { messageId: b });
    expect(burst.map((m) => m.id)).toEqual([a, b]);
  });

  it("hold on: her undelivered texts are withdrawn, never delivered, out of her context; her first texts wait until they write", async () => {
    const t = convexTest(schema, modules);
    const c = await t.run((ctx) => seedCreator(ctx, "a"));
    const now = Date.now();
    const q = await inbound(t, c, "which sound", now - 60_000);
    const sent = await t.mutation(internal.core.messages.send, { creatorId: c, surface: "telegram", body: "Go with Housewife.", dedupeKey: "reply:x", proactive: false, kind: "reply", answering: q });
    const hush = await inbound(t, c, "stop texting for a minute", now);
    const w = await t.mutation(internal.core.burst.hush, { creatorId: c, messageId: hush, now });
    expect(w.withdrawn).toBe(1);
    const target = await t.query(internal.core.telegram.deliveryTarget, { messageId: sent.messageId! });
    expect(target?.alreadyDelivered, "a withdrawn row counts as done and is never sent").toBe(true);
    expect(await t.query(internal.core.burst.isWithdrawn, { messageId: sent.messageId! })).toBe(true);
    const g = await t.query(internal.agent.context.gather, { creatorId: c });
    expect(g?.recent.some((m) => m._id === sent.messageId), "not in her context").toBe(false);
    const idea = await t.mutation(internal.core.messages.send, { creatorId: c, surface: "telegram", body: "an idea", dedupeKey: "idea:1", proactive: true, kind: "scout", ts: now + 60_000 });
    expect(idea).toMatchObject({ sent: false, held: "they said hold on" });
    await inbound(t, c, "ok i'm back", now + 120_000);
    const after = await t.mutation(internal.core.messages.send, { creatorId: c, surface: "telegram", body: "an idea", dedupeKey: "idea:2", proactive: true, kind: "scout", ts: now + 180_000 });
    expect(after.held).not.toBe("they said hold on");
    expect(await t.query(internal.core.burst.isHushMessage, { creatorId: c, messageId: hush })).toBe(true);
  });

  it("cross-tenant: another creator's newer text never holds this one's reply", async () => {
    const t = convexTest(schema, modules);
    const a = await t.run((ctx) => seedCreator(ctx, "a"));
    const b = await t.run((ctx) => seedCreator(ctx, "b"));
    const now = Date.now();
    const q = await inbound(t, a, "which sound", now - 30_000);
    await inbound(t, b, "hello", now - 1_000);
    const r = await t.mutation(internal.core.messages.send, { creatorId: a, surface: "telegram", body: "Housewife.", dedupeKey: "reply:a", proactive: false, kind: "reply", answering: q });
    expect(r.sent).toBe(true);
    const rows = (await t.run((ctx) => ctx.db.query("messages").collect())) as Doc<"messages">[];
    expect(rows.filter((m) => m.direction === "out" && m.creatorId === a)).toHaveLength(1);
  });
});
