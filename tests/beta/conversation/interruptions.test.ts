import { afterEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "../../../convex/_generated/api";
import { asksForSilence } from "../../../convex/core/burst";
import { check, cleanup, DAY, newWorld } from "../journeys/world";

afterEach(cleanup);

async function setup() {
  const w = newWorld();
  await w.t.mutation(internal.onboarding.beta.configure, { mode: "open" });
  const c = await w.create(1);
  await w.admit(c);
  await c.app.mutation(api.onboarding.starter.create, {
    format: "routine", camera: "hands", subject: "combing a wig", minutes: 10,
  });
  await w.pairByText(c);
  await w.settle();
  vi.setSystemTime(Date.now() + DAY);
  const queue = async (body: string, kind = "inbound", key = "original") => {
    const source = await w.t.mutation(internal.core.imessage.receiveInbound, {
      creatorId: c.creatorId, kind, body: "a request", channelMessageId: key, phone: c.phone,
    });
    check(source.messageId, "missing synthetic request");
    const sent = await w.t.mutation(internal.core.messages.send, {
      creatorId: c.creatorId, surface: "imessage", proactive: false, body,
      kind: "reply", dedupeKey: "reply:" + key, answering: source.messageId,
    });
    check(sent.messageId && sent.sent, "response was not queued");
    return sent.messageId;
  };
  const deliver = async () => {
    await w.t.mutation(internal.core.jobs.kick, { kind: "deliver_message" });
    await w.settle();
    await w.audit();
  };
  return { w, c, queue, deliver };
}

describe("an explicit ending is different from opting out or asking a question", () => {
  it("recognizes direct requests for silence, never caption content or someone else's request", () => {
    for (const phrase of [
      "no reply please", "no need to answer", "Okay! Please don't respond.", "thanks, do not text me back",
      "i'm going to bed. please don't reply", "goodnight, don’t reply to this one", "no response needed 🙏",
      "no need to reply, thanks", "you don’t have to respond",
    ]) expect(asksForSilence(phrase), phrase).toBe(true);
    for (const phrase of [
      "STOP", "RESUME", "goodnight", "don't reply to comments", "what's a no reply email?",
      'write "no reply please"', "the caption is: no need to reply", "if i don't reply", "please respond",
      "remind me tomorrow. no response needed", "is 'no reply please' rude?", "I don't feel safe. please don't reply",
    ]) expect(asksForSilence(phrase), phrase).toBe(false);
  });

  it("acknowledges the webhook only after recording a silent close, then starts a fresh burst", async () => {
    const { w, c } = await setup();
    const before = w.counters();
    expect(await w.incoming(c, "end", "no response needed")).toBe(200);
    expect((await w.history(c)).at(-1)?.kind).toBe("no_reply");
    expect(await w.incoming(c, "end", "no response needed")).toBe(200);
    await w.settle();
    expect(w.counters()).toMatchObject({ attempts: before.attempts, typing: before.typing });
    expect((await c.app.query(api.ui.settings, {}))?.optedOut).toBe(false);
    vi.setSystemTime(Date.now() + 1_000);
    await w.incoming(c, "next", "actually can you help me with the opening?");
    const input = (await w.history(c)).at(-1)!;
    const burst = await w.t.query(internal.core.burst.burstFor, { messageId: input._id });
    expect(burst.map(m => m.body)).toEqual([input.body]);
    await w.settle();
    expect(w.counters().acceptedParts).toBeGreaterThan(before.acceptedParts);
    await w.audit();
  }, 20_000);
});

describe("freshness at the actual phone handoff", () => {
  it("withdraws a queued answer before part one and keeps a same-time incoming correction", async () => {
    const { w, c, queue, deliver } = await setup();
    const id = await queue("stale first draft");
    await w.incoming(c, "correction", "wrong one, use the other opening");
    await deliver();
    expect(w.attempts.some(p => p.key.startsWith(id + ":"))).toBe(false);
    expect(await w.t.run(ctx => ctx.db.get(id))).toMatchObject({
      heldReason: "a newer message interrupted this reply", withdrawnAt: expect.any(Number),
    });
  }, 20_000);

  it("keeps the actual first part, drops the unsent tail, and sends no acknowledgement to a silent close", async () => {
    const { w, c, queue, deliver } = await setup();
    vi.stubEnv("PART_GAP_SCALE", "1");
    const id = await queue("First line.\n---\nThis should stay private.\n---\nAre you there?");
    const count = w.counters();
    w.setAfterAccept(async incoming => {
      w.setAfterAccept(undefined);
      check(incoming.key === id + ":0", "unexpected initial delivery");
      check(await w.incoming(c, "interrupt", "please don't reply") === 200, "signed interrupt refused");
    });
    await deliver();
    expect(w.counters().acceptedParts - count.acceptedParts).toBe(1);
    expect(w.counters().typing).toBe(count.typing);
    expect(await w.t.run(ctx => ctx.db.get(id))).toMatchObject({
      deliveredAt: expect.any(Number), heldReason: "a newer message interrupted this reply", body: "First line.",
    });
  }, 20_000);

  it("keeps separate file and menu work even when ordinary input arrives before dispatch", async () => {
    const { w, c, queue, deliver } = await setup();
    const media = await queue("The draft check finished.", "file", "media");
    const tap = await queue("Saved the idea.", "button", "save");
    await w.incoming(c, "question", "what else should i film?");
    await deliver();
    for (const id of [media, tap]) expect(w.accepted.has(id + ":0")).toBe(true);
  }, 20_000);

  it("commits STOP before returning to the sender and never lets a stale RESUME or a replay renew permission", async () => {
    const { w, c, queue, deliver } = await setup();
    const id = await queue("another old idea");
    await w.incoming(c, "stop", "STOP");
    expect((await c.app.query(api.ui.settings, {}))?.optedOut).toBe(true);
    await w.incoming(c, "stop", "STOP");
    await w.incoming(c, "resume", "RESUME", { ts: Date.now() - 50 });
    await deliver();
    expect(w.accepted.has(id + ":0")).toBe(false);
    expect(w.attempts.filter(p => p.override)).toHaveLength(1);
    expect((await c.app.query(api.ui.settings, {}))?.optedOut).toBe(true);
    vi.setSystemTime(Date.now() + 1_000);
    await w.incoming(c, "back", "RESUME");
    await w.settle();
    expect((await c.app.query(api.ui.settings, {}))?.optedOut).toBe(false);
  }, 20_000);
});
