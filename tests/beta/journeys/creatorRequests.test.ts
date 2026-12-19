import { afterEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "../../../convex/_generated/api";
import { critique } from "../../../convex/agent/critic";
import { possible } from "../../../convex/agent/filmable";
import * as llm from "../../../convex/core/llm";
import { resetDefaultClient } from "../../../convex/integrations/scrapeCreators/client";
import { cleanup, newWorld } from "./world";

afterEach(cleanup);
afterEach(resetDefaultClient);

async function paired() {
  const w = newWorld();
  await w.t.mutation(internal.onboarding.beta.configure, { mode: "open" });
  const creator = await w.create(1);
  await w.admit(creator);
  await creator.app.mutation(api.onboarding.starter.create, {
    format: "routine",
    camera: "hands",
    minutes: 10,
    subject: "testing cookware",
  });
  await w.pairByText(creator);
  await w.settle();
  let id = 0;
  async function send(text: string) {
    vi.setSystemTime(Date.now() + 65_000);
    const before = w.accepted.size;
    expect(await w.incoming(creator, "qa-offer-" + ++id, text)).toBe(200);
    await w.settle();
    expect(w.accepted.size).toBeGreaterThan(before);
    const reply = (await w.history(creator)).at(-1)!;
    expect(reply.deliveredAt).toBeDefined();
    expect(reply.withdrawnAt).toBeUndefined();
    return reply;
  }
  return { w, creator, send };
}

describe("creator requests on the phone", () => {
  it("keeps watching until a numbered confirmation arrives in Messages", async () => {
    const { w, send } = await paired();
    const phone = globalThis.fetch;
    resetDefaultClient();
    vi.stubEnv("SCRAPE_FIXTURES", undefined);
    vi.stubEnv("SCRAPE_CREATORS_BASE_URL", "https://research.invalid");
    vi.stubEnv("SCRAPE_CREATORS_API_KEY", "fixture");
    vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => {
      const u = new URL(input instanceof Request ? input.url : String(input));
      if (
        u.origin === "https://research.invalid" &&
        u.pathname === "/v1/tiktok/profile" &&
        u.searchParams.get("handle") === "blue.kitchen"
      )
        return Promise.resolve(
          Response.json({ success: true, user: { unique_id: "blue.kitchen" } }),
        );
      return phone(input, init);
    });
    const status = () =>
      w.t.run(
        async (ctx) =>
          (await ctx.db.query("trackedAccounts").collect()).find(
            (row) => row.handle === "blue.kitchen",
          )?.status,
      );
    await send("add @blue.kitchen to my watchlist");
    expect(await status()).toBe("active");
    const question = await send("remove @blue.kitchen from my watchlist");
    expect(question.buttons?.[0].id).toMatch(/:stop$/);
    expect(await status()).toBe("active");
    const receipt = await send("1");
    expect(receipt.dedupeKey).toMatch(/^btn:/);
    expect(await status()).toBe("removed");
    await w.audit();
  });
  it("delivers the redacted advice without putting pasted terms back into recall", async () => {
    const { w, creator, send } = await paired();
    const spy = vi.spyOn(llm, "callModel");
    const review = await send(
      "a brand offered free pans for 3 videos and perpetual ad rights. what should i ask before saying yes?",
    );
    expect(review.body).toContain("end date");
    expect(review.body).not.toContain("pans");
    const source = await w.t.run((ctx) => ctx.db.get(review.answering!));
    expect(source?.memoryExcludedAt).toBeDefined();
    expect(
      await w.t.query(internal.agent.context.gather, {
        creatorId: creator.creatorId,
        messageId: review.answering!,
      }),
    ).toBeNull();
    const copy = await send("can you make that one text i could send back?");
    expect(copy.body).toMatch(/^Thanks for reaching out\./);
    expect(copy.body).not.toMatch(/pans|@|http/i);
    const hold = await send("dont send anything though");
    expect(hold.body).toMatch(/haven’t emailed anyone/);
    expect(hold.body).not.toMatch(/pans|@|http/i);
    const status = await send("did you email them already?");
    expect(status.body).toContain("I haven’t emailed anyone.");
    expect(
      spy.mock.calls.every(
        ([, q]) => !JSON.stringify(q.messages).includes("free pans"),
      ),
    ).toBe(true);
    expect((await w.audit()).queue.every((j) => j.status === "succeeded")).toBe(
      true,
    );
  });
  it("keeps a suspicious offer out of the reply composer", async () => {
    const { w, send } = await paired();
    const warning = await send(
      "a brand offered $500 if i send a verification code",
    );
    expect(warning.body).toContain("Pause here");
    const reply = await send("give me just the reply");
    expect(reply.body).not.toContain("Thanks for reaching out");
    expect(reply.body).toContain("verified");
    await w.audit();
  });
  it("blocks dangerous shoots at review and before saving an idea", async () => {
    const { w, creator } = await paired();
    const idea =
      "Drop something you’re definitely not supposed to toast into the slot.";
    const shot = {
      first: idea,
      next: "Get a close-up",
      payoff: "Show the result",
      skip: "Skip the outro",
      camera: "hands" as const,
      minutes: 10 as const,
      atHome: true,
    };
    expect(possible(shot)).toBe(false);
    expect(
      possible({ ...shot, first: "Frame a close-up of the finished toast." }),
    ).toBe(true);
    expect(
      (
        await w.t.mutation(internal.agent.moment.writeChatIdea, {
          creatorId: creator.creatorId,
          hook: "A breakfast experiment",
          why: "One close up",
          shoot: shot,
        })
      ).ok,
    ).toBe(false);
    expect(
      (await w.t.run((ctx) => ctx.db.query("ideas").collect())).length,
    ).toBe(1);
    const verdict = await critique({} as never, {
      creatorId: creator.creatorId,
      kind: "reply",
      text: idea,
      directives: [],
      voice: null,
      evidence: null,
    });
    expect(verdict).toMatchObject({ pass: false, problems: ["unsafe"] });
  });
});
