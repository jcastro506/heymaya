import { afterEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "../../../convex/_generated/api";
import { composeShots, offeredSubject, readProposal } from "../../../convex/onboarding/subjectPlan";
import * as llm from "../../../convex/core/llm";
import { cleanup, newWorld, HOUR } from "./world";

afterEach(cleanup);

const topic = "my grandma’s old recipe cards";
const plan = {
  hook: "Which recipe comes next?",
  first: "the edges of your grandma's recipe cards",
  next: "the stack from the side",
  last: "the entire stack of cards",
  cut: "reveal" as const,
  atHome: true,
};
const proposal = JSON.stringify(plan);
const shots = composeShots(plan).shots;

async function start(count = 1) {
  const w = newWorld();
  await w.t.mutation(internal.onboarding.beta.configure, { mode: "open" });
  const accounts = [];
  for (let n = 1; n <= count; n++) {
    const c = await w.create(n);
    await w.admit(c, true);
    await w.pairByText(c);
    accounts.push(c);
  }
  await w.settle();
  vi.setSystemTime(Date.now() + 5000);
  return { w, accounts, a: accounts[0] };
}
async function pending() {
  const { w, a } = await start();
  await w.incoming(a, "first", topic);
  const messageId = (await w.history(a)).at(-1)!._id;
  const ids = { creatorId: a.creatorId, messageId };
  const request = await w.t.query(internal.onboarding.starter.requestedShot, ids);
  expect(request).toBeTruthy();
  return { w, a, turn: { ...ids, request: request!, proposal } };
}
describe("a different first subject in the signed phone turn", () => {
  it("can film vinyl records without turning personal records into a project", () => {
    expect(offeredSubject("my vinyl records")?.subject).toBe("my vinyl records");
    expect(offeredSubject("my records")).toBeNull();
    expect(offeredSubject("my personal records")).toBeNull();
    expect(
      readProposal(
        JSON.stringify({
          ...plan,
          first: "the center grooves of a vinyl record",
          next: "the whole round vinyl record",
          last: "the center grooves of a vinyl record",
          hook: "Where does the spiral begin?",
          cut: "loop",
        }),
        "my old vinyl collection",
      ),
    ).toBeTruthy();
  });
  it("lets a loop return to the very same detail, only after going wider", () => {
    const target = "the nose of your model airplane";
    const loop = {
      ...plan,
      cut: "loop",
      hook: "Can you spot the curve again?",
      first: target,
      next: "the whole model airplane",
      last: target,
    };
    const proposal = readProposal(JSON.stringify(loop), "a model airplane");
    expect(proposal).toEqual(loop);
    expect(composeShots(proposal!).shots[2]).toBe("Move in until you’re back on " + target + ".");
    expect(readProposal(JSON.stringify({ ...loop, cut: "match" }), "a model airplane")).toBeNull();
    expect(readProposal(JSON.stringify({ ...loop, next: target }), "a model airplane")).toBeNull();
  });
  it.each([
    ["I'm learning a kickflip but don't want my face in it", "learning a kickflip", "hands", 10],
    ["a tote bag I crocheted, just five minutes", "a tote bag i crocheted", "hands", 5],
    ["restoring my skateboard", "restoring my skateboard", "hands", 10],
    ["my thrifted denim vest, voiceover", "my thrifted denim vest", "voice", 10],
    ["making focaccia, no talking", "making focaccia", "hands", 10],
    ["my pottery wheel\nonly three minutes\nno face", "my pottery wheel", "hands", 3],
  ])("keeps the constraints in %s", (raw, subject, camera, minutes) =>
    expect(offeredSubject(String(raw))).toEqual({ subject, camera, minutes }),
  );
  it.each([
    "a brand offer for my hoodie",
    "my dog hates my cat",
    "my mug but not today",
    "my mug, no face, on camera",
    "my recipe cards. STOP",
    "my mug? can you actually edit a clip",
    "a man in the street",
    "my dog is missing",
    "my ex’s address",
    "my coffee, don't save this",
    "my bank card",
    "my dog or maybe my cat",
    "my old board\npls text later",
    "my recipe cards at 11 West St",
    "can you look at my TikTok",
    "my account",
    "a card from @jo",
    "my necklace. don't reply",
    "my camera broke",
    "help me pick",
    "I have 5 minutes",
    "my idea",
    "my desk",
    "my dad's bank statement",
    "my sister is 14",
    "my sister",
    "my roommates",
    "my roommate",
    "my new boyfriend",
    "a therapy appointment",
    "my dad",
    "my weight",
    "my tax form",
    "my medical chart",
    "my favorite knife",
    "my phone screen",
    "my weight loss progress, no voice, voiceover",
    "i hate coffee",
    "my shoes https://example.org",
    "my mom's address",
  ])("leaves ordinary turns and explicit boundaries alone for %s", (raw) => expect(offeredSubject(raw)).toBeNull());
  it.each([
    { first: "See what everyone says about your viral recipe cards." },
    { first: "Show the pretty side of it." },
    { first: "your recipe cards next to your sister" },
    { next: "the moment you push the knife" },
    { next: "the address on the card" },
    { hook: "Time for your recipe cards" },
    { next: plan.first },
    { last: "Open www.link.invalid now." },
    { last: "Say the title to camera." },
    { cut: "toString" },
    { cut: "unknown" },
    { last: "press your hand against the moving wheel" },
    { hook: "I saved this already." },
    { first: "Use a selfie of your recipe cards." },
    { next: "Your face is the focus." },
    { why: "This will guarantee followers." },
    { next: "Show your phone number." },
    { hook: "Thanks --- now keep going." },
    { next: "Call Jo at 555-0109." },
    { next: "Look at the camera and talk." },
    { atHome: "true" },
    { step: "unexpected" },
  ])("rejects an invalid field %#", (patch) =>
    expect(readProposal(JSON.stringify({ ...plan, ...patch }), topic)).toBeNull(),
  );
  it("handles an explicit subject in one reply, repeats no work, stores no permanent preference", async () => {
    const { a, w } = await start();
    const original = llm.callModel;
    const spy = vi
      .spyOn(llm, "callModel")
      .mockImplementation((ctx, input) =>
        input.purpose === "first_shot" ? Promise.resolve({ ok: true, content: proposal }) : original(ctx, input),
      );
    await w.incoming(a, "first", topic);
    await w.incoming(a, "limit", "5 min, voiceover, no face");
    await w.incoming(a, "limit", "5 min, voiceover, no face", { eventId: "new-envelope" });
    await w.settle();
    const rows = await w.history(a);
    expect(rows.map((m) => m.kind)).toEqual(["pairing", "hello", "inbound", "inbound", "reply"]);
    const writing = spy.mock.calls.filter(([, input]) => input.purpose !== "hush_check");
    expect(writing.map(([, input]) => input.purpose)).toEqual(["first_shot"]);
    const input = writing[0][1];
    expect(input.purpose).toBe("first_shot");
    expect(input.messages).toHaveLength(2);
    expect(JSON.parse(input.messages[1].content!)).toEqual({
      subject: "my grandma's old recipe cards",
      minutes: 5,
      camera: "voice",
    });
    expect(rows.at(-1)?.body).toEqual(shots[0] + " Add the voiceover after. I saved all three shots in Today.");
    expect(rows.at(-1)?.deliveredAt).toBeTruthy();
    const ideas = await a.app.query(api.ui.ideas, {});
    expect(ideas).toHaveLength(1);
    const details = await a.app.query(api.ui.idea, { id: ideas![0].id });
    expect(details?.shotList?.split("\n").slice(0, 3)).toEqual(shots);
    expect(details?.effort).toEqual({ camera: "voice", minutes: 5, atHome: true });
    expect(details?.project?.stage).toBe("planned");
    const work = await w.t.run((ctx) => ctx.db.get(a.creatorId));
    expect(work?.creativePrefs).toBeUndefined();
    expect(work?.starterIdea).toBe(ideas![0].id);
    expect((await a.app.query(api.onboarding.start.progress, {}))?.firstShot).toBe(shots[0]);
    await w.audit();
  }, 30_000);

  it.each(["new answer", "pause", "revoke", "age", "old invite", "removed text", "new constraint", "app"] as const)(
    "leaves no stale project on %s during writing",
    async (scenario) => {
      const { a, w, turn } = await pending();
      if (scenario === "new answer") await w.incoming(a, "second", "actually no");
      if (scenario === "pause") await w.incoming(a, "pause", "STOP");
      if (scenario === "revoke") await w.t.run((ctx) => ctx.db.patch(a.creatorId, { contactEpoch: 99 }));
      if (scenario === "age") vi.setSystemTime(Date.now() + 25 * HOUR);
      if (scenario === "old invite") await w.t.run((ctx) => ctx.db.patch(turn.messageId, { body: "my old skis" }));
      if (scenario === "removed text")
        await w.t.run((ctx) => ctx.db.patch(turn.messageId, { memoryExcludedAt: Date.now() }));
      if (scenario === "new constraint")
        await w.t.run((ctx) =>
          ctx.db.insert("directives", {
            creatorId: a.creatorId,
            kind: "topic",
            verbatim: "No cards",
            active: true,
            createdAt: Date.now(),
          }),
        );
      if (scenario === "app")
        expect(
          await a.app.mutation(api.onboarding.starter.create, {
            subject: "my sneakers",
            camera: "hands",
            minutes: 10,
            format: "routine",
          }),
        ).toMatchObject({ ok: true });
      expect(await w.t.mutation(internal.onboarding.starter.fromText, turn)).toBe(true);
      expect((await w.history(a)).some((m) => m.dedupeKey?.startsWith("first-shot:"))).toBe(false);
      expect(await a.app.query(api.ui.ideas, {})).toHaveLength(scenario === "app" ? 1 : 0);
    },
    20_000,
  );

  it("deduplicates simultaneous admissions for the same subject", async () => {
    const { a, w, turn } = await pending();
    await Promise.all([1, 2].map(() => w.t.mutation(internal.onboarding.starter.fromText, turn)));
    await w.settle();
    expect((await w.history(a)).filter((m) => m.dedupeKey?.startsWith("first-shot:"))).toHaveLength(1);
    expect(await a.app.query(api.ui.ideas, {})).toHaveLength(1);
    await w.audit();
  }, 20_000);

  it.each(["null", "{not a proposal}", JSON.stringify({ ...plan, hook: "Your audience loves these" })])(
    "declines unsafe or unavailable proposals without claiming success %#",
    async (raw) => {
      const { w, a, turn } = await pending();
      expect(await w.t.mutation(internal.onboarding.starter.fromText, { ...turn, proposal: raw })).toBe(false);
      expect(await a.app.query(api.ui.ideas, {})).toEqual([]);
      expect((await w.history(a)).filter((m) => m.direction === "out")).toHaveLength(1);
    },
    20_000,
  );
});
