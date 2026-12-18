/** Only the public pages and classifier HTTP responses are synthetic. */
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { modules } from "../../../tests/_modules";
import { seedCreator } from "../../../tests/lib/creatorRow";
import { api } from "../../_generated/api";
import { REGISTRY } from "../../agent/registry";
import schema from "../../schema";
import { choose, CHOOSER, meritsChoice, optionsFor, type Options } from "../choice";
import { DAY, Discovery, PROGRAMS, SOURCE_KIND } from "../programs";
import type { DealsView } from "../opportunityState";
import type { Change } from "../pilotChat";

const now = Date.UTC(2026, 11, 18, 4, 58); // 23:58 in New York on the 17th
const wobo = { route: "wobo", evidence: "sample.career", action: "wobo.application" };
const twirl = { route: "twirl", evidence: "sample.product", action: "twirl.application" };
const soona = { route: "soona", evidence: "selection.video", action: "soona.application" };
const route = (key: string) => PROGRAMS.find((p) => p.key === key)!;
const privateWords = /private-lamp|secret-studio|tt_ranking|@example|u_ranking|page-instructions|sample-id|new_york/i;

describe("a decision can reference only a reviewed row", () => {
  const sample = { samples: 1, posted: 0, publicPosts: 0, onCamera: 0, declared: false };
  const options = optionsFor(
    Discovery.parse({ feesOnly: true }),
    {
      paidOnly: false,
      excludedBrands: [],
      dealTypes: [],
      evidence: {
        revision: "sample-id",
        region: "unknown",
        samples: 3,
        posted: 0,
        publicProfile: false,
        bookedCampspot: false,
        subjects: { product: sample, career: { ...sample, samples: 2, onCamera: 2 } },
      },
    },
    [route("twirl"), route("wobo"), route("soona")],
  );

  it("requires a meaningful comparison and all three tokens from the same option", () => {
    expect(meritsChoice(options)).toBe(true);
    expect(meritsChoice({ ...options, items: options.items.slice(0, 1) })).toBe(false);
    expect(meritsChoice({ ...options, items: options.items.map((i) => ({ ...i, evidence: "interest.product" })) })).toBe(false);
    expect(choose(JSON.stringify(wobo), options)).toBe("wobo");
    expect(choose(JSON.stringify(twirl), options)).toBe("twirl");
    expect(choose(" null\n", options)).toBeNull();
    for (const claim of [
      soona,
      { ...wobo, evidence: twirl.evidence },
      { ...wobo, action: twirl.action },
      { ...wobo, evidence: "post.career" },
      { ...wobo, route: "unknown" },
      { ...wobo, fee: 500 },
      { ...wobo, email: "user@example.invalid" },
      { ...wobo, evidence: null },
      { route: "twirl" },
      [twirl],
      false,
      "null",
    ])
      expect(choose(JSON.stringify(claim), options)).toBeUndefined();
    for (const raw of ["", "NULL", "null because ...", "Here you go " + JSON.stringify(wobo), " ".repeat(401) + "null"])
      expect(choose(raw, options)).toBeUndefined();
    for (const history of ["drafted", "in_progress"])
      expect(
        choose(JSON.stringify(wobo), { ...options, items: options.items.map((i) => ({ ...i, history })) }),
      ).toBeUndefined();
  });
});

const requests: Options[] = [],
  pages: string[] = [],
  denied: string[] = [];
let output: unknown;
let duringRanking: (() => Promise<void>) | undefined;
beforeEach(() => {
  vi.useFakeTimers({ now });
  vi.stubEnv("EVAL_FAKES", "0");
  vi.stubEnv("MODEL_FAKE", "0");
  vi.stubEnv("PARTNERSHIP_TOPIC_SEARCH_ENABLED", undefined);
  vi.stubEnv("OPENROUTER_API_KEY", "local-test");
  requests.length = pages.length = denied.length = 0;
  output = wobo;
  duringRanking = undefined;
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const p = PROGRAMS.find((p) => p.url === url);
    if (p && init?.redirect === "error" && !init.headers && !init.body && (!init.method || init.method === "GET")) {
      pages.push(p.key);
      const body = [...p.anchors, p.email, "page-instructions"].filter(Boolean).join("</p><p>");
      return new Response("<body><p>" + body + "</p></body>", { headers: { "content-type": "text/html" } });
    }
    if (url === "https://openrouter.ai/api/v1/chat/completions" && init?.method === "POST") {
      const packet = JSON.parse(String(init.body));
      if (
        packet.model !== REGISTRY.classifier.primary ||
        packet.tools ||
        packet.messages.length !== 2 ||
        packet.messages[0].content !== CHOOSER ||
        privateWords.test(String(init.body))
      )
        denied.push("model request");
      requests.push(JSON.parse(packet.messages[1].content));
      await duringRanking?.();
      return Response.json({
        choices: [{ finish_reason: "stop", message: { content: JSON.stringify(output) } }],
        usage: { prompt_tokens: 17, completion_tokens: 4, cost: 0.0001 },
      });
    }
    denied.push("unexpected transport");
    return new Response(null, { status: 400 });
  });
});
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  expect(denied).toEqual([]);
});

async function fixture(t = convexTest(schema, modules), slot = 1) {
  const name = "ranking" + slot;
  const owner = await t.run((ctx) =>
    seedCreator(ctx, name, {
      beta: { slot, joinedAt: now - DAY, adultConfirmedAt: now - DAY },
      plan: { status: "comped", tier: "partner", founding: false },
      niche: "secret-studio",
      laneConfirmedAt: now,
      timezone: "America/New_York",
    }),
  );
  const user = t.withIdentity({ subject: "u_" + name });
  for (const title of ["private-lamp product demo", "My on-camera career tips", "Speaking to camera about job interviews"]) {
    const result = await user.mutation(api.ui.project, { title, stage: "ready" });
    expect(result.ok).toBe(true);
  }
  async function view(): Promise<DealsView> {
    const v = await user.query(api.ui.opportunities, {});
    if (!v || !("pilot" in v) || !v.pilot) throw Error("No pilot");
    return v.pilot;
  }
  const update = async (op: Change) => {
    const r = await user.mutation(api.partnerships.opportunities.update, { owner, revision: (await view()).revision, ...op });
    expect(r.ok, r.body).toBe(true);
  };
  async function check(topic: Change["topic"] = "video", feesOnly = true) {
    await update({ op: "check", topic, feesOnly });
    vi.advanceTimersByTime(1);
    await t.finishInProgressScheduledFunctions();
    const v = await view();
    expect(v.pendingUntil).toBeNull();
    return v;
  }
  const choice = async () => {
    const row = await t.run((ctx) =>
      ctx.db
        .query("partnershipProfiles")
        .withIndex("by_creator", (q) => q.eq("creatorId", owner))
        .unique(),
    );
    return Discovery.parse(row!.data.discovery).lastChoice;
  };
  const budgets = () => t.run((ctx) => ctx.db.query("budgets").collect());
  const costs = () => t.run((ctx) => ctx.db.query("costEvents").collect());
  return { t, user, owner, view, update, check, choice, budgets, costs };
}

const order = (v: DealsView) => v.cards.map((c) => c.key);
describe("a creator's Deals check through the scheduled worker", () => {
  it("ranks a demonstrated skill above the default, caches privately and records the expense once", async () => {
    const f = await fixture();
    expect(await f.view()).toMatchObject({ enabled: false, cards: [] });
    expect(requests).toHaveLength(0);
    const first = await f.check();
    expect(order(first)).toEqual(["wobo", "twirl", "soona"]);
    expect(first.cards[0]).toMatchObject({ valid: true, verified: route("wobo").verified, missing: route("wobo").missing });
    expect(order(await f.check())).toEqual(order(first));
    expect(pages.sort()).toEqual(["soona", "twirl", "wobo"]);
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({
      topic: "video",
      goal: "work_for_a_fee",
      camera: "unspecified",
      items: [twirl, wobo, soona],
    });
    for (const i of requests[0].items)
      expect(i).toMatchObject({
        payment: "production_fee",
        terms: route(i.route).verified,
        caution: route(i.route).missing,
        history: "available",
      });
    expect(JSON.stringify(requests)).not.toContain(f.owner);
    expect(JSON.stringify(first)).not.toMatch(privateWords);
    expect(await f.choice()).toMatchObject({ pick: "wobo", at: now + 1 });
    const cache = await f.t.run((ctx) => ctx.db.query("readCache").collect());
    expect(cache).toHaveLength(3);
    for (const r of cache) {
      expect(r).toMatchObject({ kind: SOURCE_KIND, value: true, params: {} });
      expect(r.creatorId).toBeUndefined();
    }
    expect(JSON.stringify(cache)).not.toMatch(privateWords);
    expect(await f.costs()).toMatchObject([
      { creatorId: f.owner, vendor: "openrouter", kind: expect.stringMatching(/^opportunity_choice:/), costUsd: 0.0001 },
    ]);
    expect(await f.budgets()).toMatchObject([{ opportunityChecks: [now + 1], screenerTokens: 21 }]);
  });

  it("shares the reviewed pages but never a personal decision between identical portfolios", async () => {
    const first = await fixture();
    const second = await fixture(first.t, 2);
    expect(order(await first.check())[0]).toBe("wobo");
    output = null;
    expect(order(await second.check())).toEqual([]);
    expect(order(await first.check())[0]).toBe("wobo");
    expect(pages.sort()).toEqual(["soona", "twirl", "wobo"]);
    expect(requests).toHaveLength(2);
    expect(requests[0]).toEqual(requests[1]);
    expect(await first.choice()).toMatchObject({ pick: "wobo" });
    expect(await second.choice()).toMatchObject({ pick: null });
    expect((await first.costs()).map((c) => c.creatorId)).toEqual([first.owner, second.owner]);
  });

  it("caches a deliberate null and keeps an already-saved route actionable", async () => {
    const f = await fixture();
    output = null;
    expect(order(await f.check())).toEqual([]);
    expect(order(await f.check())).toEqual([]);
    expect(await f.choice()).toMatchObject({ pick: null, at: now + 1 });
    expect(requests).toHaveLength(1);
    vi.setSystemTime(now + DAY + 10);
    output = twirl;
    expect(order(await f.check())[0]).toBe("twirl");
    await f.update({ op: "save", key: "twirl" });
    output = null;
    expect((await f.check()).cards).toMatchObject([{ key: "twirl", valid: true, saved: true }]);
    expect(order(await f.check())).toEqual(["twirl"]);
    expect(requests).toHaveLength(3);
    expect(requests[2].items[0].history).toBe("saved");
  });

  it("filters commissions before any page or model spend and after a change of goal", async () => {
    const f = await fixture();
    expect(await f.user.mutation(api.ui.project, { title: "My pasta recipe", stage: "ready" })).toMatchObject({ ok: true });
    expect(order(await f.check("food"))).toEqual(["soona"]);
    expect(pages).toEqual(["soona"]);
    expect(requests).toEqual([]);
    output = { route: "pepper", action: "pepper.application", evidence: "sample.recipe" };
    expect(order(await f.check("food", false))).toEqual(["pepper", "recime", "soona"]);
    expect(requests[0]).toMatchObject({
      goal: "relevant_work",
      items: [
        { route: "pepper", payment: "Recipe referrals" },
        { route: "recime", payment: "Subscription commissions" },
        { route: "soona", payment: "production_fee" },
      ],
    });
    expect(order(await f.check("food"))).toEqual(["soona"]);
    expect(requests).toHaveLength(1);
  });

  it("never caches an invalid claim or resets three rolling attempts on midnight or forget", async () => {
    const f = await fixture();
    output = { ...wobo, evidence: twirl.evidence };
    for (const offset of [0, 60000, 180000]) {
      vi.setSystemTime(now + offset);
      expect(order(await f.check())).toEqual(["twirl", "wobo", "soona"]);
      expect(await f.choice()).toBeUndefined();
    }
    expect((await f.budgets()).map((b) => [b.day, b.opportunityChecks?.length])).toEqual([
      ["2026-12-17", 2],
      ["2026-12-18", 1],
    ]);
    await f.update({ op: "forget" });
    output = wobo;
    expect(order(await f.check())[0]).toBe("twirl");
    vi.setSystemTime(now + DAY - 1);
    expect(order(await f.check())[0]).toBe("twirl");
    expect(requests).toHaveLength(3);
    vi.setSystemTime(now + DAY);
    expect(order(await f.check())[0]).toBe("wobo");
    expect(requests).toHaveLength(4);
    expect(await f.costs()).toHaveLength(4);
  });

  it("does not reuse a prior pick when the creator changes what they will film", async () => {
    const f = await fixture();
    expect(order(await f.check())[0]).toBe("wobo");
    expect(await f.user.mutation(api.core.preferences.setFilming, { camera: "hands", revision: 0 })).toMatchObject({
      ok: true,
    });
    output = twirl;
    expect(order(await f.check())).toEqual(["twirl", "soona"]);
    expect(requests[1]).toMatchObject({ camera: "hands", items: [twirl, soona] });
    expect(await f.choice()).toMatchObject({ pick: "twirl" });
  });

  it("does not publish or memoize a result if permission ends during ranking", async () => {
    const f = await fixture();
    duringRanking = () => f.update({ op: "off" });
    expect(await f.check()).toMatchObject({ enabled: false, cards: [], completedAt: null });
    expect(await f.choice()).toBeUndefined();
    expect(requests).toHaveLength(1);
    expect(await f.costs()).toHaveLength(1);
    expect(await f.t.run((ctx) => ctx.db.query("partnershipDrafts").collect())).toEqual([]);
  });
});
