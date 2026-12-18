import { afterEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "../../../convex/_generated/api";
import * as faults from "../../../convex/eval/faults";
import { TURN_DEAD_TEXT } from "../../../convex/core/jobs";
import * as llm from "../../../convex/core/llm";
import { check, cleanup, chatAt, DAY, HOUR, fixtureHost, newWorld, type World } from "./world";

afterEach(cleanup);
async function setup(count: number) {
  const w = newWorld();
  await w.t.mutation(internal.onboarding.beta.configure, { mode: "open" });
  const users = [];
  for (let i = 1; i <= count; i++) {
    const c = await w.create(i);
    await w.admit(c);
    const brief = await c.app.mutation(api.onboarding.starter.create, {
      format: "routine",
      camera: "hands",
      subject: "my coffee grinder " + i,
      minutes: 10,
    });
    check(brief.ideaId, "first shoot failed");
    const body = await w.pairByText(c);
    users.push({ ...c, body, ideaId: brief.ideaId });
    if (i % 5 === 0) await w.settle();
  }
  await w.settle();
  for (const c of users) {
    expect(await c.app.query(api.onboarding.start.progress, {})).toMatchObject({
      starter: true,
      paired: true,
      beta: true,
    });
    const history = await w.history(c);
    expect(history.map((m) => m.kind)).toEqual(["pairing", "hello"]);
    expect(history[1].deliveredAt).toBeDefined();
  }
  return { w, users };
}

async function healthy(w: World) {
  const { queue, scheduled } = await w.audit();
  expect(queue.filter((j) => !["succeeded"].includes(j.status)).map((j) => [j.kind, j.status, j.lastError])).toEqual(
    [],
  );
  expect(scheduled.length).toBeGreaterThan(0);
}

describe("pilot via signed phone events", () => {
  it("isolates simultaneous signups, rejects invalid events and survives delivery replay", async () => {
    const {
      w,
      users: [a, b],
    } = await setup(2);
    expect(await w.incoming(a, "old", "What now?", { skew: -3600 })).toBe(401);
    expect(await w.incoming(b, "bad", "What now?", { tamper: true })).toBe(401);
    expect(await w.incoming(a, "group", "What now?", { group: true })).toBe(200);
    expect(await w.incoming(a, "pair-1", a.body)).toBe(200);
    await w.settle();
    expect(w.attempts).toHaveLength(2);
    vi.setSystemTime(Date.now() + HOUR);
    for (const [c, text] of [
      [a, "What should I film today?"],
      [b, "I’m stuck on the last shot."],
    ] as const) {
      expect(await w.incoming(c, "ask-" + c.seat, text)).toBe(200);
      expect(await w.incoming(c, "ask-" + c.seat, text)).toBe(200);
    }
    await w.settle();
    for (const c of [a, b]) {
      const history = await w.history(c);
      expect(history.map((m) => m.kind)).toEqual(["pairing", "hello", "inbound", "reply"]);
      expect(history[3].deliveredAt).toBeDefined();
    }
    await healthy(w);
  }, 20000);

  it("a duplicate STOP at the phone bars queued work and deletion never contacts that number again", async () => {
    const {
      w,
      users: [c],
    } = await setup(1);
    vi.setSystemTime(Date.now() + 2 * DAY);
    const args = {
      creatorId: c.creatorId,
      surface: "imessage" as const,
      kind: "comment",
      body: "The first comment asks to see that pour again.",
      dedupeKey: "before-stop",
      proactive: true,
    };
    const queued = await w.t.mutation(internal.core.messages.send, args);
    expect(queued.sent).toBe(true);
    for (let i = 0; i < 2; i++) expect(await w.incoming(c, "stop-1", "STOP")).toBe(200);
    await w.settle();
    expect((await c.app.query(api.ui.settings, {}))?.optedOut).toBe(true);
    await w.t.action(internal.core.scheduler.drainJobs, { kinds: ["deliver_message"] });
    await w.settle();
    expect(w.attempts.filter((x) => x.override)).toHaveLength(1);
    expect(w.accepted.has(queued.messageId + ":0")).toBe(false);
    expect((await w.history(c)).find((m) => m._id === queued.messageId)?.withdrawnAt).toBeDefined();
    await healthy(w);
    const before = w.attempts.length;
    expect(await c.app.mutation(api.account.deletion.requestDelete, { confirm: "DELETE" })).toMatchObject({ ok: true });
    await w.settle();
    expect(await w.t.run((ctx) => ctx.db.get(c.creatorId))).toBeNull();
    expect((await w.history(c)).length).toBe(0);
    expect(await w.t.run((ctx) => ctx.db.query("phoneReceipts").collect())).toEqual([]);
    expect(w.attempts.length - before).toBe(0);
  }, 20000);
});

describe("signed queue races", () => {
  it("does not let an older RESUME delivered after STOP reverse newer intent", async () => {
    const {
      w,
      users: [c],
    } = await setup(1);
    vi.setSystemTime(Date.now() + DAY);
    const beforeStop = Date.now() - 60_000;
    await w.incoming(c, "stop-late", "STOP");
    await w.settle();
    const afterStop = w.attempts.length;
    vi.setSystemTime(Date.now() + HOUR);
    await w.incoming(c, "late-resume", "RESUME", { ts: beforeStop });
    await w.settle();
    expect((await c.app.query(api.ui.settings, {}))?.optedOut).toBe(true);
    expect(w.attempts).toHaveLength(afterStop);
    vi.setSystemTime(Date.now() + HOUR);
    await w.incoming(c, "new-resume", "RESUME");
    await w.settle();
    expect((await c.app.query(api.ui.settings, {}))?.optedOut).toBe(false);
    await healthy(w);
  }, 20000);

  it("admits identical initial pair callbacks once, even when both arrive before dispatch", async () => {
    const w = newWorld();
    await w.t.mutation(internal.onboarding.beta.configure, { mode: "open" });
    const c = await w.create(1);
    await w.admit(c);
    await c.app.mutation(api.onboarding.starter.create, {
      format: "routine",
      camera: "hands",
      subject: "my notebook",
      minutes: 10,
    });
    const pair = await w.pairByText(c);
    await w.incoming(c, "pair-1", pair);
    await w.settle();
    expect((await w.history(c)).map((m) => m.kind)).toEqual(["pairing", "hello"]);
    expect(w.attempts.map((a) => a.key.split(":")[0])).not.toContain("raw");
    expect(w.attempts).toHaveLength(1);
    await healthy(w);
  }, 20000);

  it("uses the real reply tool to move only the sender’s project and merges simultaneous texts", async () => {
    const {
      w,
      users: [a, b],
    } = await setup(2);
    const respond = llm.callModel;
    let sim = 0;
    vi.spyOn(llm, "callModel").mockImplementation(async (ctx, input) => {
      if (input.purpose === "converse" && !input.messages.some((m) => m.role === "tool")) {
        sim++;
        const own = input.creatorId === a.creatorId;
        return {
          ok: true,
          content: "",
          toolCalls: [
            {
              id: "tool-" + sim,
              name: "project_update",
              arguments: JSON.stringify({
                ideaId: a.ideaId,
                stage: own ? "editing" : "parked",
                ...(own ? { blocker: "clips" } : {}),
              }),
            },
          ],
        };
      }
      return respond(ctx, input);
    });
    vi.setSystemTime(Date.now() + DAY);
    for (const [c, id, text] of [
      [a, "filmed", "I got the footage."],
      [a, "editing", "Move the video to editing, stuck on the clips."],
      [b, "other-person", "Park the other person's project."],
    ] as const)
      expect(await w.incoming(c, id, text)).toBe(200);
    await w.settle();
    expect(sim).toBe(2);
    expect((await a.app.query(api.ui.idea, { id: a.ideaId }))?.project).toMatchObject({
      stage: "editing",
      blocker: "clips",
    });
    expect((await b.app.query(api.ui.idea, { id: b.ideaId }))?.project?.stage).toBe("planned");
    expect(await b.app.query(api.ui.idea, { id: a.ideaId })).toBeNull();
    for (const c of [a, b])
      expect(
        (await w.history(c)).filter(
          (m) => m.direction === "out" && m.kind !== "hello" && !m.proactive && m.deliveredAt,
        ),
      ).toHaveLength(1);
    await healthy(w);
  }, 20000);
});

function testClip() {
  // Minimal movie header. The fixture's video service returns fixed observations.
  const data = new ArrayBuffer(64),
    v = new DataView(data);
  v.setUint32(0, 64);
  v.setUint32(4, 0x6d6f6f76);
  v.setUint32(8, 56);
  v.setUint32(12, 0x6d766864);
  v.setUint32(28, 1000);
  v.setUint32(32, 6000);
  return new Response(data, { headers: { "content-type": "video/mp4" } });
}
const part = (path: string, bytes = 64) => ({
  type: "media" as const,
  url: fixtureHost + path,
  mime_type: "video/mp4",
  size_bytes: bytes,
});
function clipService(w: World) {
  // Complete at different virtual times, in reverse order, so a faster
  // transfer cannot change the positions the creator assigned to the clips.
  const loaded = async (ms: number) => {
    await new Promise<void>((done) => setTimeout(done, ms));
    return testClip();
  };
  let calls = 0;
  w.media.set("/open", () => loaded(240));
  w.media.set("/gone", async () => new Response("", { status: 404 }));
  w.media.set("/close", () => loaded(60));
  w.setWatch(() => {
    calls++;
    const observations = {
      about: "Preparing coffee",
      audioNow: "ambient",
      pacing: { lengthSec: 6 },
      beats: [
        { scene: "a hand closes the lid", start: 0, end: 2, confident: true },
        { scene: "coffee pours into a cup", start: 3, end: 5, confident: true },
      ],
    };
    return Response.json({
      candidates: [{ content: { parts: [{ text: JSON.stringify(observations) }] } }],
      usageMetadata: { promptTokenCount: 500, candidatesTokenCount: 80, thoughtsTokenCount: 20 },
    });
  });
  const respond = llm.callModel;
  vi.spyOn(llm, "callModel").mockImplementation(async (ctx, input) => {
    if (input.purpose === "edit_guide")
      return {
        ok: true,
        content: JSON.stringify({
          title: "Coffee",
          steps: [
            { clip: 3, beat: 2, why: "Open on the pour so we see the finish." },
            { clip: 2, beat: 1, why: "This clip was missing so it should never appear." },
            { clip: 1, beat: 1, why: "Cut to the lid to show how it started." },
          ],
        }),
      };
    return respond(ctx, input);
  });
  return () => calls;
}

describe("signed phone media through the job queue", () => {
  it("captures the app’s edit from surviving clips, suppresses the missing clip and charges only for watched media", async () => {
    const {
      w,
      users: [a, b],
    } = await setup(2);
    const calls = clipService(w);
    vi.setSystemTime(Date.now() + DAY);
    const send = () =>
      w.incoming(a, "clips", "What order should I edit these in?", {
        parts: [part("/open"), part("/gone"), part("/close")],
      });
    expect(await send()).toBe(200);
    expect(await send()).toBe(200);
    await w.settle();
    expect([...w.downloads.values()]).toEqual([1, 1, 1]);
    expect(calls()).toBe(2);
    const guides = await a.app.query(api.agent.draftGuide.list, {});
    expect(guides).toHaveLength(1);
    const g = guides![0];
    expect(g.guide).toMatchObject({ sourceCount: 3, unavailable: [2], kind: "edit" });
    expect(g.guide.steps.map((s) => [s.clip, s.start, s.end])).toEqual([
      [3, 3, 5],
      [1, 0, 2],
    ]);
    expect(await b.app.query(api.agent.draftGuide.list, {})).toEqual([]);
    const link = { finishId: g.id, revision: g.revision, ideaId: a.ideaId };
    expect((await b.app.mutation(api.agent.draftGuide.link, link)).ok).toBe(false);
    expect((await a.app.mutation(api.agent.draftGuide.link, link)).ok).toBe(true);
    expect((await a.app.query(api.agent.draftGuide.list, {}))?.[0].ideaId).toBe(a.ideaId);
    const q = await w.t.run((ctx) => ctx.db.query("costEvents").collect());
    expect(q).toHaveLength(2);
    expect(
      q.every(
        (e) =>
          e.creatorId === a.creatorId &&
          e.vendor === "gemini" &&
          e.succeeded &&
          e.completionTokens === 100 &&
          e.costUsd > 0,
      ),
    ).toBe(true);
    const rows = await w.history(a);
    expect(rows.filter((m) => m.draftIssue === "download")).toHaveLength(1);
    expect(rows.filter((m) => m.kind === "opinion" && m.deliveredAt)).toHaveLength(1);
    const files = () => w.t.run((ctx) => ctx.db.system.query("_storage").collect());
    const sweep = () => w.t.mutation(internal.core.retention.nightly, {});
    expect(await files()).toHaveLength(2);
    vi.setSystemTime(Date.now() + 6 * DAY);
    await sweep();
    expect(await files()).toHaveLength(2);
    vi.setSystemTime(Date.now() + 2 * DAY);
    await sweep();
    expect(await files()).toHaveLength(0);
    expect((await w.history(a)).filter((m) => m.fileId || m.draftWatch)).toEqual([]);
    expect(await a.app.query(api.agent.draftGuide.list, {})).toHaveLength(1);
    vi.setSystemTime(g.guide.expiresAt + 1);
    expect(await a.app.query(api.agent.draftGuide.list, {})).toEqual([]);
    await sweep();
    expect(await w.t.run((ctx) => ctx.db.get(g.id))).toBeNull();
    await healthy(w);
  }, 20000);
});

describe("delivery retries and upload recovery", () => {
  it("survives overload, rate limiting and lost receipts with one provider acceptance per key", async () => {
    const { w, users } = await setup(3);
    vi.setSystemTime(Date.now() + 2 * DAY);
    const modes = ["overloaded", "rate-limit", "accepted-timeout"] as const;
    const outbound = [];
    for (const [i, c] of users.entries()) {
      w.failures.set(c.phone, modes[i]);
      const sent = await w.t.mutation(internal.core.messages.send, {
        creatorId: c.creatorId,
        surface: "imessage",
        body: "A nearby viewer asked for that shot.",
        proactive: true,
        kind: "comment",
        dedupeKey: "shared-day",
      });
      check(sent.sent && sent.messageId, "unable to queue");
      outbound.push(sent.messageId);
    }
    const drain = () => w.t.action(internal.core.scheduler.drainJobs, { kinds: ["deliver_message"] });
    expect((await drain()).failed).toBe(3);
    const waiting = (await w.jobs()).filter((j) => j.status === "queued");
    expect(waiting).toHaveLength(3);
    expect(waiting.every((j) => !!j.lastError && j.runAfter > Date.now())).toBe(true);
    for (const id of outbound) {
      const message = await w.t.run((ctx) => ctx.db.get(id));
      expect(message?.deliveryError).toBeTruthy();
      expect(message?.deliveredAt).toBeUndefined();
    }
    vi.setSystemTime(Math.max(...waiting.map((j) => j.runAfter)) + 1);
    expect((await drain()).succeeded).toBe(3);
    expect((await drain()).claimed).toBe(0);
    await w.settle();
    for (const id of outbound) {
      expect(w.attempts.filter((a) => a.key === id + ":0")).toHaveLength(2);
      expect([...w.accepted.values()].filter((a) => a.key === id + ":0")).toHaveLength(1);
      const message = await w.t.run((ctx) => ctx.db.get(id));
      expect(message?.deliveryError).toBeUndefined();
      expect(message?.deliveredAt).toBeDefined();
    }
    expect(w.counters().providerReplays).toBe(1);
    await healthy(w);
  }, 20000);
  it("suppresses all later sends after a provider opt-out and preserves that state across a retry", async () => {
    const {
      w,
      users: [c],
    } = await setup(1);
    vi.setSystemTime(Date.now() + 2 * DAY);
    w.failures.set(c.phone, "provider-stop");
    const ask = {
      creatorId: c.creatorId,
      surface: "imessage" as const,
      kind: "comment",
      proactive: true,
      dedupeKey: "revoked",
      body: "A viewer asked about the pour.",
    };
    const queued = await w.t.mutation(internal.core.messages.send, ask);
    expect(queued.sent).toBe(true);
    await w.t.action(internal.core.scheduler.drainJobs, { kinds: ["deliver_message"] });
    await w.settle();
    expect((await c.app.query(api.ui.settings, {}))?.optedOut).toBe(true);
    vi.setSystemTime(Date.now() + HOUR);
    await w.t.action(internal.core.scheduler.drainJobs, { kinds: ["deliver_message"] });
    await w.settle();
    expect(w.attempts.filter((a) => a.key === queued.messageId + ":0")).toHaveLength(1);
    expect(w.accepted.has(queued.messageId + ":0")).toBe(false);
    expect((await w.t.mutation(internal.core.messages.send, { ...ask, dedupeKey: "another" })).sent).toBe(false);
    await healthy(w);
  }, 20000);
  it("names an upload failure, never watches an oversize export and processes a smaller replacement", async () => {
    const {
      w,
      users: [c],
    } = await setup(1);
    const calls = clipService(w);
    vi.setSystemTime(Date.now() + DAY);
    await w.incoming(c, "large", "Can you edit this?", { parts: [part("/large", 170_000_000)] });
    await w.settle();
    expect(w.downloads.size).toBe(0);
    expect(calls()).toBe(0);
    expect((await w.history(c)).some((m) => m.draftIssue === "size")).toBe(true);
    expect((await w.history(c)).at(-1)).toMatchObject({ direction: "out", deliveredAt: expect.any(Number) });
    expect(await c.app.query(api.agent.draftGuide.list, {})).toEqual([]);
    vi.setSystemTime(Date.now() + HOUR);
    await w.incoming(c, "small", "Can you edit this?", { parts: [part("/open")] });
    await w.settle();
    expect(calls()).toBe(1);
    const g = (await c.app.query(api.agent.draftGuide.list, {}))?.[0];
    expect(g?.guide.sourceCount).toBe(1);
    expect(g?.guide.steps.map((step) => step.clip)).toEqual([1]);
    await healthy(w);
  }, 20000);
});

describe("permission changes in flight", () => {
  it("honors a second distinct STOP while a requested RESUME waits, then requires fresh consent", async () => {
    const {
      w,
      users: [a, b],
    } = await setup(2);
    vi.setSystemTime(Date.now() + DAY);
    expect(await w.incoming(a, "first-stop", "STOP")).toBe(200);
    await w.settle();
    const afterStop = w.counters();
    expect(w.attempts.filter((p) => p.override)).toHaveLength(1);
    vi.setSystemTime(Date.now() + HOUR);
    expect(await w.incoming(a, "waiting", "RESUME")).toBe(200);
    vi.setSystemTime(Date.now() + 5000);
    expect(await w.incoming(a, "stop-again", "STOP")).toBe(200);
    await w.settle();
    expect((await a.app.query(api.ui.settings, {}))?.optedOut).toBe(true);
    expect(w.attempts).toHaveLength(afterStop.attempts);
    expect((await w.history(a)).filter((m) => m.kind === "optout")).toHaveLength(2);

    const chat = { id: chatAt(a.phone) };
    expect(await w.signedEvent({ event_type: "chat.typing_indicator.started", data: { chat } }, "notice-1")).toBe(200);
    expect(await w.incoming(a, "empty", "")).toBe(200);
    expect(await w.incoming(a, "straggler", "What should I film?")).toBe(200);
    expect(await w.incoming(a, "media", "Does this work?", { parts: [part("/after-stop")] })).toBe(200);
    expect(await w.incoming(a, "old-pair", a.body)).toBe(200);
    await w.settle();
    for (const [to, owner] of [
      [a.phone, a.creatorId],
      [a.phone, undefined],
      [b.phone, a.creatorId],
    ] as const)
      expect((await w.t.action(internal.core.imessage.sendRaw, { to, owner, text: "Old confirmation" })).ok).toBe(
        false,
      );
    expect(w.downloads.size).toBe(0);
    expect(w.counters()).toMatchObject({
      attempts: afterStop.attempts,
      typing: afterStop.typing,
      contactCards: afterStop.contactCards,
    });
    expect((await a.app.query(api.ui.settings, {}))?.optedOut).toBe(true);
    expect((await b.app.query(api.ui.settings, {}))?.optedOut).toBe(false);

    vi.setSystemTime(Date.now() + HOUR);
    expect(await w.incoming(a, "explicit", "RESUME")).toBe(200);
    await w.settle();
    expect((await a.app.query(api.ui.settings, {}))?.optedOut).toBe(false);
    expect(w.attempts.filter((p) => p.override)).toHaveLength(1);
    expect(w.attempts.slice(afterStop.attempts).every((p) => p.to === a.phone && !p.override)).toBe(true);
    await healthy(w);
  }, 20000);

  it("rechecks consent between bubbles when a signed STOP races delivery", async () => {
    const {
      w,
      users: [c],
    } = await setup(1);
    vi.setSystemTime(Date.now() + 2 * DAY);
    const sent = await w.t.mutation(internal.core.messages.send, {
      creatorId: c.creatorId,
      surface: "imessage",
      kind: "comment",
      body: "A viewer asked for the pour.\n---\nTry one close shot.\n---\nWant the setup?",
      dedupeKey: "slow-comment",
      proactive: true,
    });
    check(sent.sent && sent.messageId, "multipart delivery was not reserved");
    vi.stubEnv("PART_GAP_SCALE", "1");
    w.setAfterAccept(async (accepted) => {
      w.setAfterAccept(undefined);
      check(accepted.key === sent.messageId + ":0", "wrong delivery order");
      check((await w.incoming(c, "stop-between", "STOP")) === 200, "STOP rejected");
    });
    await w.t.mutation(internal.core.jobs.kick, { kind: "deliver_message" });
    await w.settle();
    expect((await c.app.query(api.ui.settings, {}))?.optedOut).toBe(true);
    expect(w.attempts.filter((a) => a.key.startsWith(sent.messageId + ":"))).toHaveLength(1);
    expect(w.attempts.filter((a) => a.override)).toHaveLength(1);
    expect(await w.t.run((ctx) => ctx.db.get(sent.messageId!))).toMatchObject({
      deliveredAt: expect.any(Number),
      heldReason: expect.any(String),
      awaitingAnswer: false,
    });
    await healthy(w);
  }, 20000);
});

describe("writer outage while two creators are waiting", () => {
  it("retries one turn, declares the other failure and lets the creator try again", async () => {
    const {
      w,
      users: [a, b, c],
    } = await setup(3);
    const offline = new Set([a.creatorId, b.creatorId]);
    const original = faults.faultFor;
    // Keep the ordinary charge, retry and notification paths. The built-in
    // outage switch normally excludes phone accounts, even synthetic ones.
    vi.spyOn(faults, "faultFor").mockImplementation(async (ctx, id, vendor, call) =>
      id && offline.has(id) && vendor === "openrouter" && call?.purpose?.startsWith("converse")
        ? "writer_5xx"
        : original(ctx, id, vendor, call),
    );
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.setSystemTime(Date.now() + DAY);
    for (const creator of [a, b, c])
      expect(await w.incoming(creator, "ask-" + creator.seat, "What should I film next?")).toBe(200);
    await w.settle();
    const queued = (await w.jobs()).filter((j) => j.status === "queued");
    expect(queued.map((q) => q.kind)).toEqual(["converse", "converse"]);
    expect(queued.every((q) => q.attempts === 1 && q.lastError)).toBe(true);
    expect((await w.history(c)).at(-1)).toMatchObject({ kind: "reply", deliveredAt: expect.any(Number) });
    for (const creator of [a, b]) expect((await w.history(creator)).at(-1)).toMatchObject({ direction: "in" });

    offline.delete(a.creatorId);
    vi.setSystemTime(Math.max(Date.now(), ...queued.map((j) => j.runAfter)) + 1);
    await w.t.mutation(internal.core.jobs.kick, { kind: "converse" });
    await w.settle();
    await w.t.mutation(internal.core.jobs.kick, { kind: "deliver_message" });
    await w.settle();
    expect((await w.history(a)).at(-1)).toMatchObject({ kind: "reply", deliveredAt: expect.any(Number) });
    const status = (await w.history(b)).at(-1);
    expect(status).toMatchObject({ kind: "status", deliveredAt: expect.any(Number) });
    expect(status?.body.toLowerCase()).toBe(TURN_DEAD_TEXT.toLowerCase());
    expect(errors.mock.calls.filter(([line]) => String(line).includes("is DEAD"))).toHaveLength(1);
    const ledger = await w.t.run((ctx) => ctx.db.query("costEvents").collect());
    expect(ledger.length).toBeGreaterThanOrEqual(3);
    expect(ledger.length).toBeLessThanOrEqual(6);
    expect(
      ledger.every(
        (e) =>
          e.vendor === "openrouter" && !e.succeeded && e.costSource === "unknown" && e.failureKind === "provider_error",
      ),
    ).toBe(true);
    errors.mockRestore();

    offline.clear();
    vi.setSystemTime(Date.now() + HOUR);
    expect(await w.incoming(b, "ask-again", "Let's try that shot again?")).toBe(200);
    await w.settle();
    const { queue, all } = await w.audit();
    expect(all.filter((m) => m.kind === "status")).toHaveLength(1);
    expect(all.filter((m) => m.kind === "reply" && !!m.deliveredAt)).toHaveLength(3);
    expect(queue.filter((j) => j.status !== "succeeded")).toMatchObject([
      { creatorId: b.creatorId, status: "dead", attempts: 2 },
    ]);
  }, 20000);
});

describe("late provider events", () => {
  it("drops a clip that finishes downloading after STOP and cleans up its storage", async () => {
    const {
      w,
      users: [c],
    } = await setup(1);
    const calls = clipService(w);
    w.media.set("/slow", async () => {
      check((await w.incoming(c, "stop-late-download", "STOP")) === 200, "STOP rejected mid-transfer");
      await new Promise<void>((done) => setTimeout(done, 12_000));
      return testClip();
    });
    vi.setSystemTime(Date.now() + DAY);
    const before = w.attempts.length;
    expect(await w.incoming(c, "film", "Can you edit this?", { parts: [part("/slow")] })).toBe(200);
    await w.settle();
    expect(w.downloads.get("/slow")).toBe(1);
    expect(calls()).toBe(0);
    expect(w.attempts.slice(before)).toMatchObject([{ override: true }]);
    expect((await c.app.query(api.ui.settings, {}))?.optedOut).toBe(true);
    expect(await w.t.run((ctx) => ctx.db.system.query("_storage").collect())).toEqual([]);
    expect(await c.app.query(api.agent.draftGuide.list, {})).toEqual([]);
    await healthy(w);
  }, 20000);
  it("records a delayed delivery failure for any bubble and honors a later provider stop", async () => {
    const {
      w,
      users: [a, b],
    } = await setup(2);
    // A pilot opener is now one bubble. Exercise an explicit two-bubble
    // answer as well so a provider failure of a later part is still covered.
    const second = await w.t.mutation(internal.core.messages.send, {
      creatorId: b.creatorId,
      surface: "imessage",
      body: "Try the wide shot first.\n---\nThen hold the close-up.",
      proactive: false,
      kind: "reply",
      dedupeKey: "multipart-regression",
    });
    check(second.messageId && second.sent, "missing multipart reply");
    await w.t.run((ctx) =>
      ctx.scheduler.runAfter(0, internal.core.scheduler.drainJobs, { kinds: ["deliver_message"] }),
    );
    await w.settle();
    const before = w.attempts.length;
    const rows = [];
    for (const [c, index, code] of [
      [a, 0, 3001],
      [b, 1, 2024],
    ] as const) {
      const row = index === 0 ? (await w.history(c))[1]._id : second.messageId;
      rows.push(row);
      const receipt = w.accepted.get(row + ":" + index);
      check(receipt, "missing bubble");
      vi.setSystemTime(Date.now() + HOUR);
      const failed = {
        event_type: "message.failed",
        data: { chat: { id: chatAt(c.phone) }, message_id: receipt.id, code, reason: "fixture handoff failed" },
      };
      for (let i = 0; i < 2; i++) expect(await w.signedEvent(failed, "delivery-" + c.seat + "-" + i)).toBe(200);
    }
    await w.settle();
    expect((await b.app.query(api.ui.settings, {}))?.optedOut).toBe(true);
    expect((await a.app.query(api.ui.settings, {}))?.optedOut).toBe(false);
    for (const [n, row] of rows.entries()) {
      const stored = await w.t.run((ctx) => ctx.db.get(row));
      expect(stored?.deliveryError, "missing delayed failure for bubble " + n).toContain("fixture handoff failed");
      expect(stored?.deliveredAt).toBeUndefined();
    }
    expect(w.attempts).toHaveLength(before);
    vi.setSystemTime(Date.now() + HOUR);
    expect(await w.incoming(b, "fresh-permission", "RESUME")).toBe(200);
    await w.settle();
    expect((await b.app.query(api.ui.settings, {}))?.optedOut).toBe(false);
    const receipt = w.accepted.get(rows[1] + ":1");
    check(receipt, "missing replay target");
    const replay = {
      event_type: "message.failed",
      data: {
        chat: { id: chatAt(b.phone) },
        message_id: receipt.id,
        code: 2024,
        reason: "fixture handoff failed",
      },
    };
    expect(await w.signedEvent(replay, "provider-retries-old-stop")).toBe(200);
    await w.settle();
    expect((await b.app.query(api.ui.settings, {}))?.optedOut).toBe(false);
    await healthy(w);
  }, 20000);
});

it("resolves a failure that outruns acceptance without assigning it to another chat", async () => {
  const {
    w,
    users: [a, b],
  } = await setup(2);
  const aHello = (await w.history(a))[1];
  const aBubble = w.accepted.get(aHello._id + ":0");
  check(aBubble, "no accepted hello");
  const callback = (vendorId: string, code: number, eventId: string) =>
    w.signedEvent(
      {
        event_type: "message.failed",
        data: { chat: { id: chatAt(b.phone) }, message_id: vendorId, code, reason: "phone unavailable" },
      },
      eventId,
    );
  expect(await callback(aBubble.id, 2024, "crossed-chat")).toBe(200);
  expect(await callback("missing-acceptance", 2024, "unknown")).toBe(200);
  await w.settle();
  for (const c of [a, b]) expect((await c.app.query(api.ui.settings, {}))?.optedOut).toBe(false);
  expect((await w.history(a))[1].deliveredAt).toBeDefined();
  vi.setSystemTime(Date.now() + 2 * DAY);
  const msg = await w.t.mutation(internal.core.messages.send, {
    creatorId: b.creatorId,
    surface: "imessage",
    body: "A viewer asked about the close shot.",
    proactive: true,
    kind: "comment",
    dedupeKey: "prompt-callback",
  });
  check(msg.sent && msg.messageId, "missing reserved message");
  let observedEarly = false;
  w.setAfterAccept(async (entry) => {
    w.setAfterAccept(undefined);
    check(entry.key === msg.messageId + ":0", "unexpected handoff");
    check((await callback(entry.id, 2024, "early")) === 200, "early failure rejected");
    // The signed webhook now precedes delivery's response by half a second.
    await new Promise<void>((done) => setTimeout(done, 500));
    observedEarly = !(await w.t.run((ctx) => ctx.db.get(msg.messageId!)))?.deliveredAt;
  });
  await w.t.mutation(internal.core.jobs.kick, { kind: "deliver_message" });
  await w.settle();
  expect(observedEarly).toBe(true);
  expect((await b.app.query(api.ui.settings, {}))?.optedOut).toBe(true);
  const updated = await w.t.run((ctx) => ctx.db.get(msg.messageId!));
  expect(updated?.deliveredAt).toBeUndefined();
  expect(updated?.deliveryError).toContain("phone unavailable");
  expect(w.attempts.filter((p) => p.key === msg.messageId + ":0")).toHaveLength(1);
  await healthy(w);
}, 20000);

it("drains simultaneous signed questions across a full pilot under a four-turn limit", async () => {
  const { w, users } = await setup(50);
  vi.stubEnv("MAX_TURNS_IN_FLIGHT", "4");
  const model = llm.callModel;
  let active = 0,
    peak = 0,
    calls = 0;
  vi.spyOn(llm, "callModel").mockImplementation(async (ctx, input) => {
    if (input.purpose !== "converse") return model(ctx, input);
    active++;
    calls++;
    peak = Math.max(active, peak);
    try {
      await new Promise<void>((done) => setTimeout(done, 200));
      return await model(ctx, input);
    } finally {
      active--;
    }
  });
  vi.setSystemTime(Date.now() + DAY);
  const start = w.attempts.length;
  for (const c of users) {
    const id = "simultaneous-" + c.seat;
    expect(await w.incoming(c, id, "What shot should I start on?")).toBe(200);
    if (c.seat % 5 === 0)
      expect(await w.incoming(c, id, "What shot should I start on?", { eventId: "retry-" + c.seat })).toBe(200);
  }
  await w.settle();
  expect(active).toBe(0);
  expect(peak).toBeGreaterThan(1);
  expect(peak).toBeLessThanOrEqual(4);
  expect(calls).toBe(users.length);
  expect(w.attempts.length - start).toBe(users.length);
  for (const c of users) {
    const history = await w.history(c);
    expect(history.map((m) => m.kind)).toEqual(["pairing", "hello", "inbound", "reply"]);
    expect(history.at(-1)?.deliveredAt).toBeDefined();
  }
  await healthy(w);
}, 60000);
