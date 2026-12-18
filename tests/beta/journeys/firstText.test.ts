import { afterEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "../../../convex/_generated/api";
import {
  FIRST_EXAMPLE,
  FIRST_INVITE,
  FIRST_LATER,
  firstAnswer,
  firstSequence,
} from "../../../convex/onboarding/firstText";
import { normalCase, plainDashes } from "../../../convex/core/messages";
import * as llm from "../../../convex/core/llm";
import { cleanup, newWorld, FALL, HOUR, type World } from "./world";

afterEach(cleanup);

async function open(w: World, count = 1) {
  await w.t.mutation(internal.onboarding.beta.configure, { mode: "open" });
  const actors = [];
  for (let seat = 1; seat <= count; seat++) {
    const c = await w.create(seat);
    await w.admit(c, true);
    await w.pairByText(c);
    actors.push(c);
  }
  return actors;
}

describe("the shortest route from a new invitation to a real first video", () => {
  it("recognizes its own delivered openings without accepting near misses", () => {
    expect(firstAnswer("my desk\u0000")).toBeNull();
    for (const prompt of [FIRST_INVITE, FIRST_EXAMPLE, FIRST_LATER]) {
      expect(normalCase(plainDashes(prompt))).toBe(prompt);
      expect(prompt).not.toMatch(/---|https:|connect|subscribe|save this number/i);
    }
  });

  it.each([
    ["mug", "the rim of your mug"],
    ["an old shoe", "Slide an old shoe"],
    ["our puppy", "your puppy"],
    ["making my bed", "from making your bed"],
    ["desk", "of your desk"],
    ["icy matcha", ""],
  ])("directions address the creator naturally for %s", (reply, expected) => {
    const choice = firstAnswer(reply);
    if (!expected) return expect(choice).toBeNull();
    if (!choice || !("scene" in choice)) throw new Error("Missing shoot");
    expect(firstSequence(choice).shots[0]).toContain(expected);
  });

  it("pairs without a name or linked account, then saves exactly what Maya suggested, once", async () => {
    const w = newWorld();
    const model = vi.spyOn(llm, "callModel");
    const [a, b] = await open(w, 2);
    await w.settle();
    expect(w.attempts).toHaveLength(2);
    expect((await w.history(a)).map((m) => m.kind)).toEqual(["pairing", "hello"]);
    expect((await w.history(a))[1]).toMatchObject({ body: FIRST_INVITE, proactive: false });
    expect(await a.app.query(api.onboarding.start.progress, {})).toMatchObject({
      beta: true,
      paired: true,
      nameConfirmed: false,
      starter: false,
      firstShot: null,
    });
    expect((await w.jobs()).map((j) => j.kind)).not.toContain("first_read");
    expect((await w.jobs()).map((j) => j.kind)).not.toContain("ingest_catalogue");
    expect(await a.app.query(api.ui.ideas, {})).toEqual([]);

    vi.setSystemTime(Date.now() + 4500);
    const input = "my scratched blue mug";
    expect(await w.incoming(a, "mug", input)).toBe(200);
    expect(await w.incoming(a, "mug", input, { eventId: "another-envelope" })).toBe(200);
    await w.settle();
    const rows = await w.history(a);
    expect(rows.map((m) => m.kind)).toEqual(["pairing", "hello", "inbound", "reply"]);
    expect(rows[3].deliveredAt).toBeDefined();
    expect(rows[3].body).toContain("your scratched blue mug");
    expect(rows[3].body).not.toMatch(/---|tiktok|account|followers|views/i);
    expect(w.attempts).toHaveLength(3);
    const projects = await a.app.query(api.ui.ideas, {});
    expect(projects).toHaveLength(1);
    const id = projects![0].id;
    const plan = await a.app.query(api.ui.idea, { id });
    expect(plan?.project?.stage).toBe("planned");
    const shots = plan?.shotList?.split("\n");
    expect(shots).toHaveLength(4);
    expect(rows[3].body.startsWith(shots![0])).toBe(true);
    expect(shots![3]).toContain("No talking");
    expect((await a.app.query(api.onboarding.start.progress, {}))?.firstShot).toBe(shots![0]);
    expect(await b.app.query(api.ui.idea, { id })).toBeNull();
    expect(await w.t.query(api.ui.idea, { id })).toBeNull();
    expect(await b.app.query(api.ui.ideas, {})).toEqual([]);
    expect((await w.t.run((ctx) => ctx.db.get(a.creatorId)))?.creativePrefs).toBeUndefined();
    expect(model).not.toHaveBeenCalled();

    expect(
      await w.t.mutation(internal.onboarding.starter.fromText, { creatorId: a.creatorId, messageId: rows[2]._id }),
    ).toBe(true);
    expect(
      await w.t.mutation(internal.onboarding.starter.fromText, { creatorId: b.creatorId, messageId: rows[2]._id }),
    ).toBe(false);
    expect((await a.app.mutation(api.ui.project, { ideaId: id, stage: "filmed" })).ok).toBe(true);
    expect((await a.app.query(api.ui.idea, { id }))?.project?.stage).toBe("filmed");
    expect((await a.app.query(api.onboarding.start.progress, {}))?.firstShot).toBeNull();
    await w.settle();
    expect(w.attempts).toHaveLength(3);
    await w.audit();
  }, 30000);

  it("offers a concrete example to someone stuck, leaves a decline alone, and honors their second text", async () => {
    const w = newWorld();
    const [a, b] = await open(w, 2);
    await w.settle();
    vi.setSystemTime(Date.now() + 3000);
    await w.incoming(a, "not-sure", "idk lol");
    await w.incoming(b, "later", "not today");
    await w.settle();
    expect((await w.history(a)).at(-1)?.body).toBe(FIRST_EXAMPLE);
    expect((await w.history(b)).at(-1)?.body).toBe(FIRST_LATER);
    for (const c of [a, b]) expect(await c.app.query(api.ui.ideas, {})).toEqual([]);
    vi.setSystemTime(Date.now() + 3000);
    await w.incoming(a, "subject", "my old shoes");
    await w.incoming(a, "style", "voiceover, no face");
    await w.settle();
    const ideas = await a.app.query(api.ui.ideas, {});
    expect(ideas).toHaveLength(1);
    const item = await a.app.query(api.ui.idea, { id: ideas![0].id });
    expect(item?.shotList).toMatch(/your old shoes.*\n.*\n.*\n.*face out of frame/);
    expect((await w.history(a)).at(-1)?.body).toContain("voiceover");
    expect((await w.history(b)).filter((m) => m.direction === "out")).toHaveLength(2);
    await w.audit();
  }, 30000);

  it("answers a late-night pairing but never lets an obsolete intro catch up after STOP", async () => {
    const w = newWorld(FALL + 13 * HOUR);
    const [a, b] = await open(w, 2);
    await w.incoming(b, "stop-right-away", "STOP");
    await w.settle();
    expect((await w.history(a)).filter((m) => m.kind === "hello" && m.deliveredAt)).toHaveLength(1);
    expect((await w.history(b)).filter((m) => m.kind === "hello" && m.deliveredAt)).toHaveLength(0);
    expect((await w.history(b)).filter((m) => m.direction === "out" && m.deliveredAt)).toHaveLength(0);
    expect(await b.app.query(api.ui.ideas, {})).toEqual([]);
    await w.audit();
  }, 30000);

  it("holds an opener after the creator has moved on", async () => {
    const w = newWorld();
    const [a] = await open(w);
    await w.incoming(a, "newer", "what do I do with my draft?");
    await w.settle();
    expect((await w.history(a)).filter((m) => m.kind === "hello" && m.deliveredAt)).toEqual([]);
    expect(await a.app.query(api.ui.ideas, {})).toEqual([]);
    await w.audit();
  }, 30000);

  it.each([
    "my mug? can you actually edit a clip",
    "tell me about my dog",
    "my mug but not today",
    "my mug, no face, on camera",
    "my mug at 202-555-0166",
    "i hate coffee",
    "my dog hates my cat",
    "https://example.invalid/coffee",
    "my desk, don't save this",
    "save my coffee as a memory",
    "i have 5 minutes",
    "skip",
    "my coffee. STOP",
    "a man in the street",
    "a brand offer for my hoodie",
    "my ex’s address",
    "don't post this",
    "i'm 14, my mug",
    "my bank card",
    "my mug, no",
    "please delete my mug",
    "my mug for sale?",
    "my cat is missing",
    "i don't want to film my desk",
  ])("doesn't assume a new project from %s", (text) => {
    expect(firstAnswer(text)).toBeNull();
  });
});
