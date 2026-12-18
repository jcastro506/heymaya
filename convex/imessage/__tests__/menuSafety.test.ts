/** A signed phone reply can authorize an app action only against what was shown. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "../../_generated/api";
import * as llm from "../../core/llm";
import { check, cleanup, DAY, HOUR, newWorld } from "../../../tests/beta/journeys/world";
import { pairingSmsLink, pairingText, parseStartText } from "../../core/imessage";

afterEach(cleanup);
async function setup() {
  const w = newWorld();
  await w.t.mutation(internal.onboarding.beta.configure, { mode: "open" });
  const c = await w.create(1);
  await w.admit(c);
  const { ideaId } = await c.app.mutation(api.onboarding.starter.create, {
    format: "routine",
    camera: "hands",
    subject: "paper cranes",
    minutes: 10,
  });
  check(ideaId, "missing starting project");
  await w.pairByText(c);
  await w.settle();
  vi.setSystemTime(Date.now() + DAY);
  const start = Date.now() + 3 * HOUR;
  const blockId = await w.t.mutation(internal.calendar.blocks.propose, {
    creatorId: c.creatorId,
    kind: "film",
    start,
    end: start + 30 * 60_000,
    title: "Paper cranes",
  });
  const options = [
    { id: "block:" + blockId + ":yes", label: "block it" },
    { id: "block:" + blockId + ":no", label: "not now" },
  ];
  let seq = 0;
  const offer = async (buttons = options, deliver = true) => {
    const result = await w.t.mutation(internal.core.messages.send, {
      creatorId: c.creatorId,
      surface: "imessage",
      proactive: false,
      body: "Should I block out thirty minutes this afternoon?",
      dedupeKey: "offer-" + ++seq,
      kind: "reply",
      buttons,
      awaitingAnswer: true,
    });
    check(result.sent && result.messageId, "missing test menu");
    if (deliver) {
      await w.t.mutation(internal.core.jobs.kick, { kind: "deliver_message" });
      await w.settle();
      check((await w.t.run((ctx) => ctx.db.get(result.messageId!)))?.deliveredAt, "menu never reached the phone");
    }
    return result.messageId;
  };
  const menu = () => w.t.query(internal.core.imessage.liveMenu, { creatorId: c.creatorId, now: Date.now() });
  const block = () => w.t.run((ctx) => ctx.db.get(blockId));
  const post = async (id: string, text: string, ts?: number) => {
    expect(await w.incoming(c, id, text, { ts })).toBe(200);
    const row = (await w.history(c)).find((m) => m.channelMessageId === id);
    check(row, "signed reply not recorded");
    return row;
  };
  const drain = async () => {
    await w.settle();
    const { queue } = await w.audit();
    expect(queue.every((job) => job.status === "succeeded")).toBe(true);
    expect(w.blocked).toEqual([]);
  };
  return { w, c, ideaId, options, menu, offer, block, post, drain };
}

describe("pairing has to be the entire message", () => {
  it("accepts the iPhone prefill, deliberate short code and exact legacy START link", () => {
    for (const code of ["K7P29X", "MAYAQQ"]) {
      const url = pairingSmsLink("+12025550199", code, "ios");
      expect(parseStartText(decodeURIComponent(url.split("&body=")[1]))).toBe(code);
      expect(parseStartText("Hey Maya!! code: " + code.toLowerCase())).toBe(code);
      expect(parseStartText("START " + code)).toBe(code);
    }
    expect(parseStartText("START abc123abc123abc123")).toBe("abc123abc123abc123");
    for (const caption of [
      "use code K7P29X in my caption",
      "can i use code K7P29X",
      "start makeup",
      "my code: K7P29X",
      "rewrite “hey Maya! 👋 (code K7P29X)”",
      "hey Maya! 👋 (code K7P29X) for 30% off",
      "hey Maya! 💬 (code K7P29X)",
      "hey Maya! 👋 (code K7P29X and more",
      "barcode K7P29X",
    ])
      expect(parseStartText(caption), caption).toBeNull();
  });
  it("leaves the current account and pending invitation untouched for a promo caption, then honors a real re-pair", async () => {
    const { w, c, post, drain } = await setup();
    const other = await w.create(2);
    await w.admit(other);
    const pair = await other.app.mutation(api.core.pairing.createPairingLink, {});
    check(pair.ok && pair.token, "missing fixture token");
    const promo = "could you shorten this caption? use code " + pair.token + " for free shipping";
    const incoming = await post("promo", promo);
    expect(incoming).toMatchObject({ kind: "inbound", body: promo, creatorId: c.creatorId });
    await drain();
    expect((await w.t.run((ctx) => ctx.db.get(c.creatorId)))?.phone).toBe(c.phone);
    expect((await w.t.run((ctx) => ctx.db.get(other.creatorId)))?.pairingToken).toBe(pair.token);
    const acceptedBefore = new Set(w.accepted.keys());
    const line = pairingText(pair.token);
    expect(await w.incoming(c, "real-switch", line)).toBe(200);
    expect(await w.incoming(c, "real-switch", line)).toBe(200);
    expect((await w.t.run((ctx) => ctx.db.get(c.creatorId)))?.phone).toBeUndefined();
    expect((await w.t.run((ctx) => ctx.db.get(other.creatorId)))?.phone).toBe(c.phone);
    expect((await w.history(other)).filter((m) => m.kind === "pairing")).toHaveLength(1);
    await w.settle();
    // The general audit expects a fixed owner per phone. This one deliberately changes
    // owners, so reconcile all parts accepted since the transfer against the new owner.
    const transferred = [...w.accepted.values()].filter((p) => !acceptedBefore.has(p.key));
    expect(transferred.length).toBeGreaterThan(0);
    const ids = (await w.history(other)).filter((m) => m.deliveredAt).map((m) => String(m._id));
    for (const p of transferred) {
      expect(p.to).toBe(c.phone);
      expect(ids).toContain(p.key.split(":")[0]);
    }
    expect(w.blocked).toEqual([]);
  }, 25000);
});

describe("phone menu context and consent", () => {
  it("ignores an unshown menu, failed receipt, changed pairing, withdrawn or superseded prompt", async () => {
    const { w, c, menu, offer, options } = await setup();
    const row = await offer(options, false);
    expect(await menu()).toBeNull();
    await w.t.mutation(internal.core.jobs.kick, { kind: "deliver_message" });
    await w.settle();
    expect(await menu()).toEqual(options);
    for (const field of [
      { withdrawnAt: Date.now() },
      { deliveryError: "undelivered" },
      { failedReceiptAt: Date.now() },
      { heldReason: "unfinished" },
      { contactEpoch: 123 },
      { deliveredAt: Date.now() - DAY - 1 },
    ]) {
      const current = await w.t.run((ctx) => ctx.db.get(row));
      await w.t.run((ctx) => ctx.db.patch(row, field));
      expect(await menu()).toBeNull();
      await w.t.run((ctx) =>
        ctx.db.patch(row, Object.fromEntries(Object.keys(field).map((k) => [k, current![k as keyof typeof current]]))),
      );
      expect(await menu()).toEqual(options);
    }
    await w.t.mutation(internal.core.messages.send, {
      creatorId: c.creatorId,
      surface: "imessage",
      kind: "reply",
      proactive: false,
      dedupeKey: "newer",
      body: "Okay, good night.",
    });
    await w.settle();
    expect(await menu()).toBeNull();
  }, 25000);
  it("does not convert an unrelated later ok or a pre-delivery yes into booking", async () => {
    const { w, c, offer, post, block, drain, menu } = await setup();
    const id = await offer();
    const at = (await w.t.run((ctx) => ctx.db.get(id)))!.deliveredAt!;
    expect((await post("late-event", "yes", at - 5_000)).kind).toBe("inbound");
    expect(await menu()).toBeNull();
    await drain();
    expect((await block())?.consentAt).toBeUndefined();
    const noApproval = (await w.history(c)).at(-1)!;
    expect(noApproval.dedupeKey).toMatch(/^menu-clarify:/);
    expect(noApproval.buttons).toBeUndefined();
    expect(noApproval.body).toMatch(/what did you want me to do/i);
    await offer();
    await post("other-topic", "just a caption about paper cranes please");
    await drain();
    expect(await menu()).toBeNull();
    expect((await post("ok", "ok")).kind).toBe("inbound");
    await drain();
    expect((await block())?.consentAt).toBeUndefined();
    expect((await w.history(c)).some((m) => m.kind === "button")).toBe(false);
  }, 25000);
  it("clarifies one ambiguous confirmation, then honors a fresh explicit yes exactly once", async () => {
    const { w, c, post, offer, menu, options, block, drain } = await setup();
    await offer();
    const before = w.counters().attempts;
    const unsure = await post("unsure", "ok");
    expect(unsure.kind).toBe("inbound");
    await drain();
    expect((await block())?.consentAt).toBeUndefined();
    expect((await w.history(c)).at(-1)?.body).toMatch(/book that filming time\?/i);
    expect(await menu()).toEqual(options);
    expect(w.counters().attempts - before).toBe(1);
    vi.stubEnv("BURST_SETTLE_SCALE", "1");
    const selected = await post("approve", "yes");
    expect(selected).toMatchObject({ kind: "button", body: options[0].id });
    await post("approve", "yes");
    expect(await menu()).toBeNull();
    await drain();
    expect((await block())?.consentAt).toBeDefined();
    expect(w.counters().attempts - before).toBe(2);
    expect((await w.history(c)).filter((m) => m.kind === "button")).toHaveLength(1);
  }, 25000);
  it("does not loop on ambiguous replies or treat punctuation like yes? as consent", async () => {
    const { offer, post, block, drain, menu } = await setup();
    await offer();
    await post("unsure", "yes?");
    await drain();
    await post("still-unsure", "sure");
    await drain();
    expect(await menu()).toBeNull();
    expect((await block())?.consentAt).toBeUndefined();
  }, 25000);
  it.each(["actually no", "no reply please", "STOP"])(
    "honors %s arriving before queued authorization",
    async (text) => {
      const { w, c, offer, post, block, drain } = await setup();
      await offer();
      vi.stubEnv("BURST_SETTLE_SCALE", "1");
      const first = await post("pending", "yes");
      const decide = () => w.t.query(internal.core.burst.decide, { messageId: first._id, now: Date.now() });
      expect((await decide()).act).toBe("wait");
      await post("correction", text);
      expect((await decide()).act).toBe("skip");
      await drain();
      expect((await block())?.consentAt).toBeUndefined();
      expect((await w.history(c)).some((m) => m.dedupeKey === "btn:" + first._id)).toBe(false);
    },
    25000,
  );
  it("rechecks an earlier accepted choice in the same transaction that would authorize the calendar", async () => {
    const { w, c, offer, post, block, drain } = await setup();
    await offer();
    const approval = await post("ok", "yes");
    const id = (await block())!._id;
    const confirm = () => w.t.mutation(internal.calendar.blocks.consent, { blockId: id, phoneApproval: approval._id });
    const unrelated = await w.t.mutation(internal.calendar.blocks.propose, {
      creatorId: c.creatorId,
      kind: "film",
      start: Date.now() + HOUR,
      end: Date.now() + 2 * HOUR,
      title: "A different plan",
    });
    expect(
      await w.t.mutation(internal.calendar.blocks.consent, { blockId: unrelated, phoneApproval: approval._id }),
    ).toBe("phone choice no longer current");
    expect((await w.t.run((ctx) => ctx.db.get(unrelated)))?.consentAt).toBeUndefined();
    await w.t.run((ctx) => ctx.db.patch(id, { rev: 1 }));
    expect(await confirm()).toBe("phone proposal changed");
    await post("correction", "actually no");
    expect(await confirm()).toBe("phone choice no longer current");
    await drain();
    expect((await block())?.consentAt).toBeUndefined();
  }, 25000);
  it("revalidates delivery evidence if the receipt fails after a choice and before execution", async () => {
    const { w, c, offer, post, block, drain } = await setup();
    const menuId = await offer();
    const approval = await post("approved", "yes");
    await w.t.run((ctx) => ctx.db.patch(menuId, { failedReceiptAt: Date.now() }));
    const final = await w.t.action(internal.agent.converse.run, { creatorId: c.creatorId, messageId: approval._id });
    expect(final).toMatchObject({ ok: true, reason: "phone choice no longer current" });
    await drain();
    expect((await block())?.consentAt).toBeUndefined();
  }, 25000);
  it("processes separate rapid idea actions and deduplicates the replay of each tap", async () => {
    const { w, c, ideaId, offer, post, drain } = await setup();
    const choices = [
      { id: "idea:" + ideaId + ":notme", label: "not me" },
      { id: "idea:" + ideaId + ":shotlist", label: "shot list" },
    ];
    const base = llm.callModel;
    vi.spyOn(llm, "callModel").mockImplementation(async (ctx, q) =>
      q.purpose === "shot_list" ? { ok: true, content: "One close-up of a fresh fold." } : base(ctx, q),
    );
    await offer(choices);
    for (const [i, button] of choices.entries()) {
      for (let repeat = 0; repeat < 2; repeat++) {
        expect(await post("action-" + i, String(i + 1))).toMatchObject({ kind: "button", body: button.id });
      }
    }
    await drain();
    const rows = await w.history(c);
    expect(rows.filter((m) => m.kind === "button")).toHaveLength(2);
    for (const input of rows.filter((m) => m.kind === "button")) {
      expect(rows.filter((m) => m.dedupeKey === "btn:" + input._id)).toHaveLength(1);
    }
  }, 25000);
});
