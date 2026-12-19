import { afterEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "../../_generated/api";
import * as llm from "../../core/llm";
import { classifyInbound } from "../inbound";
import { check, cleanup, DAY, newWorld } from "../../../tests/beta/journeys/world";

afterEach(cleanup);
const route = (text: string) => classifyInbound({ text, kind: "inbound", handles: {} });

async function setup() {
  const w = newWorld();
  // Configure the old delivery path with entirely synthetic values. Any attempt
  // to call it is blocked by the fixture transport and fails the signed test.
  vi.stubEnv("TELEGRAM_BOT_TOKEN", "fixture");
  vi.stubEnv("TELEGRAM_BOT_USERNAME", "fixture-only");
  vi.stubEnv("TELEGRAM_OPERATOR_CHAT_ID", "test-only-operator");
  vi.stubEnv("MAYA_SUPPORT_EMAIL", "help@example.invalid");
  await w.t.mutation(internal.onboarding.beta.configure, { mode: "open" });
  const c = await w.create(1);
  await w.admit(c);
  const brief = await c.app.mutation(api.onboarding.starter.create, {
    format: "routine",
    camera: "hands",
    subject: "a tiny waffle iron",
    minutes: 10,
  });
  check(brief.ideaId, "missing starter project");
  await w.pairByText(c);
  await w.settle();
  vi.setSystemTime(Date.now() + DAY);
  const sends: string[] = [];
  const capture = globalThis.fetch;
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url === "https://phone.invalid/v3/messages") {
      sends.push(JSON.parse(String(init?.body)).message.parts[0].value);
    }
    return capture(input, init);
  });
  let index = 0;
  async function send(text: string, replay = false) {
    vi.setSystemTime(Date.now() + 10_000);
    const start = sends.length;
    const id = "command-" + ++index;
    expect(await w.incoming(c, id, text)).toBe(200);
    if (replay) expect(await w.incoming(c, id, text)).toBe(200);
    await w.settle();
    await w.audit();
    expect(w.blocked).toEqual([]);
    return sends.slice(start);
  }
  const notes = async () => w.t.run(async (ctx) => (await ctx.db.get(c.creatorId))!.notes);
  return { w, c, send, notes, ideaId: brief.ideaId };
}

describe("a human contact request and a question about Maya are different", () => {
  it("keeps writing requests and quoted language out of the support route", () => {
    for (const text of [
      "does this caption sound like a real person?",
      'rewrite "is this a bot?"',
      "human please is my opening line",
      "I don't want to talk to a person",
      "Is this a bot in my comments?",
      "could i talk to a human in the opening?",
    ])
      expect(route(text), text).toEqual({ route: "text" });
    for (const text of [
      "are you human?",
      "is this a bot?",
      "Maya, are you a real person?",
      "am I talking to an AI?",
      "are u real?",
      "Are you AI or a real person?",
    ])
      expect(route(text), text).toEqual({ route: "command", command: "identity" });
    for (const text of ["can i talk to a real person", "talk to a person", "human please", "how do i contact support?"])
      expect(route(text), text).toEqual({ route: "command", command: "person" });
  });

  it("answers directly over the paired phone and never forwards, including when the operator is configured", async () => {
    const { w, c, send } = await setup();
    await w.t.run((ctx) =>
      ctx.db.insert("messages", {
        creatorId: c.creatorId,
        direction: "in",
        surface: "imessage",
        kind: "inbound",
        ts: Date.now(),
        body: "personal detail for this creator only",
      }),
    );
    const calls = vi.spyOn(llm, "callModel");
    const identity = await send("is this a bot?", true);
    expect(identity).toEqual([expect.stringMatching(/AI assistant/i)]);
    expect(identity[0]).not.toMatch(/support|@/i);
    const help = await send("can i talk to a real person?", true);
    expect(help).toEqual([expect.stringContaining("help@example.invalid")]);
    expect(help[0]).not.toMatch(/personal detail|forwarded|flagged|will reply|i.ve sent|journey-/i);
    expect(calls.mock.calls.some(([, q]) => q.purpose.startsWith("converse"))).toBe(false);
    const source = (await w.history(c)).find((m) => m.body === "can i talk to a real person?")!;
    expect(await w.t.action(internal.agent.commands.person, { creatorId: c.creatorId, messageId: source._id })).toEqual(
      { forwarded: false },
    );
    await w.settle();
    expect((await w.history(c)).filter((m) => m.dedupeKey === "person:" + source._id)).toHaveLength(1);
  }, 25_000);

  it("does not invent a contact or claim a handoff if there is no published address", async () => {
    const { send } = await setup();
    for (const value of [undefined, "bad@example.invalid\nsecond@example.invalid"]) {
      vi.stubEnv("MAYA_SUPPORT_EMAIL", value);
      const reply = await send("human please");
      expect(reply).toEqual([expect.stringMatching(/invited you/i)]);
      expect(reply[0]).not.toMatch(/@|forwarded|flagged|will reply|i.ve sent/i);
    }
  }, 25_000);

  it("sends a creative question down the ordinary writer path", async () => {
    const { send } = await setup();
    const base = llm.callModel;
    const model = vi.spyOn(llm, "callModel").mockImplementation(async (ctx, q) => {
      if (q.purpose === "converse") return { ok: true, content: "the waffle joke sounds like you." };
      return base(ctx, q);
    });
    const out = await send("does this caption sound like a real person?");
    expect(model.mock.calls.some(([, q]) => q.purpose === "converse")).toBe(true);
    expect(out.join(" ")).toMatch(/waffle/);
    expect(out.join(" ")).not.toContain("@example.invalid");
  }, 25_000);
});

describe("conversation edits must not erase unrelated memories", () => {
  const forgetBit = "actually forget banana mailbox, i don’t want you using or remembering it";

  it("requires an explicit memory cue for a named topic without about", () => {
    for (const text of [forgetBit, "Please forget banana mailbox from your memory.",
      "actually, forget banana mailbox. I don't want you to remember it anymore"]) {
      expect(route(text), text).toEqual({ route: "command", command: "forget", topic: "banana mailbox" });
    }
    for (const text of [
      "forget banana mailbox", "actually forget the first shot", "forget banana mailbox, just use the other intro",
      "forget everything from your memory", "forget it from your memory", "don't forget banana mailbox",
      'write "forget banana mailbox from your memory"', forgetBit + " for today's video",
    ]) expect(route(text), text).toEqual({ route: "text" });
  });

  it("removes one named bit through signed texts, excludes its source and never repeats it to a model", async () => {
    const { w, c, send, notes } = await setup();
    const bit = "my new recurring bit is called banana mailbox";
    const transport = globalThis.fetch;
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      if (url.hostname === "generativelanguage.googleapis.com" && url.pathname.endsWith(":batchEmbedContents")) {
        return Response.json({ embeddings: [{ values: Array(768).fill(1) }], usageMetadata: { promptTokenCount: 8 } });
      }
      return transport(input, init);
    });
    await w.t.run(ctx => ctx.db.patch(c.creatorId, {
      notes: [{ id: "other", text: "my sister films everything", kind: "fact", at: Date.now() }],
    }));
    const base = llm.callModel;
    const model = vi.spyOn(llm, "callModel").mockImplementation(async (ctx, q) => {
      if (q.purpose === "remember" && JSON.stringify(q.messages).includes(bit)) {
        return { ok: true, content: JSON.stringify({ note: { kind: "bit", text: bit } }) };
      }
      return base(ctx, q);
    });
    await send("please remember " + bit);
    const saved = (await notes()).find(n => n.text === bit);
    expect(saved?.sourceMessageId).toBeDefined();
    const search = { creatorId: c.creatorId, query: "banana mailbox" };
    expect(await w.t.query(internal.agent.memory.lexical, search)).toHaveLength(1);
    model.mockClear();
    const reply = await send(forgetBit, true);
    expect(reply).toEqual([expect.stringMatching(/removed that from memory/i)]);
    expect(model).not.toHaveBeenCalled();
    expect((await notes()).filter(n => !n.tombstonedAt).map(n => n.id)).toEqual(["other"]);
    const excluded = (await w.history(c)).filter(m => m.direction === "in" && m.body.includes("banana mailbox"));
    expect(excluded).toHaveLength(2);
    expect(excluded.every(m => m.memoryExcludedAt !== undefined)).toBe(true);
    expect(await w.t.query(internal.agent.memory.lexical, search)).toEqual([]);
    expect(await w.t.query(internal.agent.memory.conversations, search)).toEqual([]);
    await send("what’s a fresh postcard idea for today?");
    expect(model).toHaveBeenCalled();
    for (const [, q] of model.mock.calls) expect(JSON.stringify(q.messages)).not.toMatch(/banana mailbox/i);
  }, 25_000);

  it("asks for an exact choice when a named bit matches multiple notes or a whole domain", async () => {
    const { w, c, send, notes } = await setup();
    await w.t.run(ctx => ctx.db.patch(c.creatorId, { notes: [
      { id: "one", text: "banana mailbox at breakfast", kind: "bit", at: 1 },
      { id: "two", text: "a banana mailbox in the park", kind: "bit", at: 2 },
    ] }));
    const initial = await notes();
    expect(await send(forgetBit)).toEqual([expect.stringMatching(/pick the exact one/i)]);
    expect(await send("please forget missing topic from your memory")).toEqual([expect.stringMatching(/pick the exact one/i)]);
    expect(await send("actually forget brands from your memory")).toEqual([expect.stringMatching(/forget everything about partnerships/i)]);
    expect(await notes()).toEqual(initial);
  }, 25_000);

  it("preserves facts and the active draft across casual dismissals", async () => {
    const { w, c, send, notes, ideaId } = await setup();
    await w.t.run((ctx) =>
      ctx.db.patch(c.creatorId, {
        notes: [{ id: "n", kind: "fact", text: "my sister films everything", at: Date.now() }],
      }),
    );
    const initial = await notes();
    const project = () => c.app.query(api.ui.idea, { id: ideaId });
    const before = (await project())?.project?.stage;
    for (const text of ["scratch that", "never mind that", "forget it", "forget this"]) {
      const reply = await send(text);
      expect(reply).toHaveLength(1);
      expect(reply[0]).not.toMatch(/removed|forgot|sister|deleted|scrapped/);
      expect(await notes()).toEqual(initial);
    }
    expect((await project())?.project?.stage).toEqual(before);
  }, 25_000);

  it("requires a unique contiguous phrase and never confirms a failed deletion", async () => {
    const { w, c, send, notes } = await setup();
    await w.t.run((ctx) =>
      ctx.db.patch(c.creatorId, {
        notes: [
          { id: "one", kind: "fact", text: "my sister films everything", at: 1 },
          { id: "two", kind: "fact", text: "my sister likes artichokes", at: 2 },
          { id: "three", kind: "fact", text: "my partnership plan", at: 3 },
        ],
      }),
    );
    const initial = await notes();
    for (const text of ["forget about art", "forget about my sister", "forget about my sister's dog"]) {
      expect(await send(text)).toEqual([expect.stringMatching(/pick the exact one/i)]);
      expect(await notes()).toEqual(initial);
    }
    const reply = await send("forget about my sister films everything", true);
    expect(reply).toEqual([expect.stringMatching(/removed/i)]);
    expect(reply[0]).not.toContain("sister");
    expect((await notes()).filter((n) => n.tombstonedAt).map((n) => n.id)).toEqual(["one"]);
  }, 25_000);

  it("does not turn a casual change of subject into a whole-domain purge", async () => {
    const { w, c, send, notes } = await setup();
    await w.t.run((ctx) =>
      ctx.db.patch(c.creatorId, {
        notes: [{ id: "n", kind: "fact", text: "partnership preferences for local bakeries", at: Date.now() }],
      }),
    );
    const initial = await notes();
    const ask = await send("forget about brands");
    expect(ask).toEqual([expect.stringMatching(/forget everything about partnerships/)]);
    expect(await notes()).toEqual(initial);
    const explicit = await send("forget everything about partnerships");
    expect(explicit.join(" ")).toMatch(/cleared your partnership preferences/);
    expect((await notes())[0].tombstonedAt).toBeDefined();
  }, 25_000);

  it("does not guess a bare 'that' from an unrelated saved note", async () => {
    const { w, c, send, notes } = await setup();
    await w.t.run((ctx) =>
      ctx.db.patch(c.creatorId, { notes: [{ id: "old", kind: "fact", text: "my sister films everything", at: 1 }] }),
    );
    const initial = await notes();
    expect(await send("forget that")).toEqual([expect.stringMatching(/pick the exact one/i)]);
    expect(await notes()).toEqual(initial);
    await send("are you human?");
    expect(await send("forget that")).toEqual([expect.stringMatching(/pick the exact one/i)]);
    expect(await notes()).toEqual(initial);
  }, 25_000);

  it("honors an explicit 'forget that' when the saved fact belongs to the previous turn", async () => {
    const { w, c, send, notes } = await setup();
    const original = "my sister films everything";
    const source = await w.t.run(async (ctx) => {
      const id = await ctx.db.insert("messages", {
        creatorId: c.creatorId,
        direction: "in",
        surface: "imessage",
        kind: "inbound",
        ts: Date.now(),
        body: original,
        contactEpoch: (await ctx.db.get(c.creatorId))!.contactEpoch,
      });
      await ctx.db.patch(c.creatorId, {
        notes: [{ id: "n", kind: "fact", text: original, at: Date.now(), sourceMessageId: id }],
      });
      return id;
    });
    const answer = await send("forget that", true);
    expect(answer).toEqual([expect.stringMatching(/removed/i)]);
    expect((await notes())[0].tombstonedAt).toBeDefined();
    expect((await w.t.run((ctx) => ctx.db.get(source)))?.memoryExcludedAt).toBeDefined();
  }, 25_000);
});
