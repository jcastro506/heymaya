import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import { modules } from "../../../tests/_modules";
import { seedCreator } from "../../../tests/lib/creatorRow";
import { internal } from "../../_generated/api";
import schema from "../../schema";
import { DAY, PROGRAMS, TOPICS, type Topic } from "../programs";
import { topicSearch } from "../topicSearch";

const now = Date.UTC(2026, 11, 1, 9);
const refs = internal.partnerships.topicSearch;
const topics = Object.keys(TOPICS) as Topic[];
const url = (key: string) => PROGRAMS.find((p) => p.key === key)!.url;
const marker = "do-not-save-private-creator";
const key = "offline-placeholder";
const flag = "PARTNERSHIP_TOPIC_SEARCH_ENABLED";
const response = (urls: string[], credits = 1) =>
  Response.json({
    query: marker,
    response_time: 0.1,
    answer: marker,
    request_id: marker,
    usage: { credits },
    results: urls.map((url) => ({ url, content: marker, title: marker, score: 0.7, raw_content: marker })),
  });
const provider = vi.fn<typeof fetch>();

function setup() {
  const t = convexTest({ schema, modules, transactionLimits: true });
  const lookup = (topic: Topic, subject = marker) =>
    t.withIdentity({ subject, email: marker + "@example.invalid" }).action((ctx) => topicSearch(ctx, topic));
  const state = () =>
    t.run(async (ctx) => ({
      cache: await ctx.db.query("readCache").collect(),
      receipts: await ctx.db.query("costEvents").collect(),
      budgets: await ctx.db.query("budgets").collect(),
      holds: await ctx.db.query("syncState").collect(),
      jobs: await ctx.db.system.query("_scheduled_functions").collect(),
    }));
  const tick = async (ms: number) => {
    await vi.advanceTimersByTimeAsync(ms);
    await t.finishInProgressScheduledFunctions();
  };
  return { t, lookup, state, tick };
}

beforeEach(() => {
  vi.useFakeTimers({ now });
  vi.stubGlobal(
    "fetch",
    provider.mockReset().mockImplementation(async () => response([url("pepper")])),
  );
  vi.stubEnv(flag, "true");
  vi.stubEnv("TAVILY_API_KEY", key);
  vi.stubEnv("TAVILY_BASE_URL", undefined);
  vi.stubEnv("EVAL_FAKES", undefined);
  vi.stubEnv("ENVIRONMENT_NAME", "offline");
});
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("shared, optional topic search", () => {
  it.each([
    [flag, undefined],
    [flag, "1"],
    [flag, "false"],
    ["TAVILY_API_KEY", undefined],
    ["TAVILY_API_KEY", "   "],
    ["EVAL_FAKES", "1"],
    ["EVAL_FAKES", "true"],
    ["TAVILY_BASE_URL", "https://example.invalid"],
  ])("never reaches the provider or ledger when %s is %s", async (name, value) => {
    const f = setup();
    vi.stubEnv(name, value);
    expect(await f.lookup("food")).toEqual([]);
    expect(provider).not.toHaveBeenCalled();
    expect(await f.state()).toMatchObject({ cache: [], receipts: [], holds: [], jobs: [] });
  });

  it("refuses arbitrary input before any private text, mutation or provider request", async () => {
    const f = setup();
    for (const candidate of [marker, "Food", "__proto__", "constructor", "food " + marker])
      expect(await f.lookup(candidate as Topic)).toEqual([]);
    expect(provider).not.toHaveBeenCalled();
    expect((await f.state()).cache).toEqual([]);
  });

  it("coalesces 50 identities, stores only ordered reviewed keys and charges the shared ledger once", async () => {
    const f = setup();
    let signal!: () => void;
    let release!: (r: Response) => void;
    const started = new Promise<void>((done) => {
      signal = done;
    });
    const pending = new Promise<Response>((done) => {
      release = done;
    });
    provider.mockImplementationOnce(async () => {
      signal();
      return await pending;
    });
    const owner = f.lookup("food");
    await started;
    const others = Array.from({ length: 49 }, (_, i) => f.lookup("food", marker + i));
    await f.tick(120);
    expect(provider).toHaveBeenCalledTimes(1);
    release(response([url("pepper"), url("recime"), url("pepper"), "https://example.invalid/" + marker]));
    expect(await owner).toEqual(["pepper", "recime"]);
    await f.tick(1000);
    for (const result of await Promise.all(others)) expect(result).toEqual(["pepper", "recime"]);
    await f.tick(15_000);
    const state = await f.state();
    expect(state.cache).toHaveLength(1);
    expect(state.cache[0]).toMatchObject({ key: "food", params: {}, value: ["pepper", "recime"], credits: 1 });
    expect(state.cache[0].expiresAt - state.cache[0].fetchedAt!).toBe(DAY);
    expect(state.cache[0].token).toBeUndefined();
    expect(state.cache[0].creatorId).toBeUndefined();
    expect(state.receipts).toHaveLength(1);
    expect(state.receipts[0]).toMatchObject({
      vendor: "tavily",
      kind: "topic_search:search_basic",
      cohort: "shared",
      unit: "credits",
      units: 1,
      costUsd: 0.008,
      costSource: "tier_table",
      succeeded: true,
    });
    expect(state.receipts[0].creatorId).toBeUndefined();
    expect(state.budgets).toEqual([]);
    for (const secret of [marker, key, "https://", "@example.invalid"])
      expect(JSON.stringify(state)).not.toContain(secret);
    expect(provider).toHaveBeenCalledTimes(1);
    vi.stubEnv(flag, "false");
    expect(await f.lookup("food")).toEqual([]);
  });

  it("uses only eight fixed basic queries and the reviewed public domains across an entire month", async () => {
    const f = setup();
    const phrases = new Map<Topic, string>();
    for (let day = 0; day < 31; day++) {
      if (day) await f.tick(DAY);
      for (const topic of topics) {
        await f.lookup(topic, marker + day);
        await f.lookup(topic, marker + day + "-again");
        const [endpoint, init] = provider.mock.calls.at(-1)!;
        expect(endpoint).toBe("https://api.tavily.com/search");
        expect(init).toMatchObject({ method: "POST", redirect: "error" });
        expect(init?.headers).toEqual({ Authorization: "Bearer " + key, "Content-Type": "application/json" });
        expect(init?.signal).toBeTruthy();
        const body = JSON.parse(String(init?.body));
        expect(body).toEqual({
          query: expect.any(String),
          topic: "general",
          search_depth: "basic",
          auto_parameters: false,
          max_results: 10,
          include_answer: false,
          include_raw_content: false,
          include_images: false,
          include_usage: true,
          include_domains_mode: "restrict",
          include_domains: [...new Set(PROGRAMS.map((p) => new URL(p.url).hostname))],
        });
        expect(body.query).toMatch(/^US [A-Za-z ]+$/);
        expect(JSON.stringify(body)).not.toContain(marker);
        if (!day) phrases.set(topic, body.query);
        expect(body.query).toBe(phrases.get(topic));
      }
    }
    expect(new Set(phrases.values())).toHaveLength(8);
    expect(provider).toHaveBeenCalledTimes(248);
    const state = await f.state();
    expect(state.cache).toHaveLength(8);
    expect(state.receipts).toHaveLength(248);
    expect(state.receipts.reduce((sum, row) => sum + row.costUsd, 0)).toBeCloseTo(1.984, 9);
    expect(state.budgets).toEqual([]);
  }, 25_000);

  it("requires exact HTTPS URLs, including the reviewed path and trailing slash", async () => {
    const f = setup();
    const target = url("wobo");
    provider.mockResolvedValueOnce(
      response([
        target.slice(0, -1),
        target + "?utm_source=test",
        target + "#apply",
        target.replace("https:", "http:"),
        target.replace(".ai/", ".ai.example.invalid/"),
        target.replace(".ai/", ".ai:443/"),
        target.replace("www.", "id@www."),
        target.replace("/creators/", "/old/../creators/"),
        " " + target,
        target.toUpperCase(),
      ]),
    );
    expect(await f.lookup("video")).toEqual([]);
    expect(await f.lookup("video")).toEqual([]);
    expect(provider).toHaveBeenCalledTimes(1);
    await f.tick(DAY - 1);
    expect(await f.lookup("video")).toEqual([]);
    expect(provider).toHaveBeenCalledTimes(1);
    await f.tick(1);
    provider.mockResolvedValueOnce(response([target, url("twirl")]));
    expect(await f.lookup("video")).toEqual(["wobo", "twirl"]);
    expect(provider).toHaveBeenCalledTimes(2);
  });

  it("removes unknown or duplicated keys on every warm read and rejects private and fixture partitions", async () => {
    const f = setup();
    await f.lookup("food");
    const row = (await f.state()).cache[0];
    await f.t.run((ctx) => ctx.db.patch(row._id, { value: [marker, "recime", "recime", "https://example.invalid"] }));
    expect(await f.lookup("food")).toEqual(["recime"]);
    await f.t.run((ctx) => ctx.db.patch(row._id, { fixture: "recorded" }));
    expect(await f.lookup("food")).toEqual([]);
    await f.t.run(async (ctx) => {
      const creatorId = await seedCreator(ctx, "synthetic-private");
      await ctx.db.patch(row._id, { creatorId, fixture: undefined });
    });
    expect(await f.lookup("food")).toEqual([]);
    await f.tick(DAY);
    expect(await f.lookup("food")).toEqual([]);
    expect(provider).toHaveBeenCalledTimes(1);
  });
});

describe("owner-only publication and outage accounting", () => {
  it("grants one lease even when 40 workers race and refuses stale or replayed completions", async () => {
    const f = setup();
    const claims = await Promise.all(Array.from({ length: 40 }, () => f.t.mutation(refs.reserve, { topic: "video" })));
    const owners = claims.filter((claim) => claim.state === "owner");
    expect(owners).toHaveLength(1);
    expect(claims.filter((claim) => claim.state === "pending")).toHaveLength(39);
    const ticket = { topic: "video" as const, token: owners[0].token, keys: ["twirl"], credits: 1 };
    expect(await f.t.mutation(refs.finish, { ...ticket, token: "wrong" })).toEqual([]);
    expect(await f.t.mutation(refs.finish, { ...ticket, error: "abandoned" })).toEqual([]);
    expect((await f.state()).receipts).toHaveLength(0);
    expect(await f.t.mutation(refs.finish, ticket)).toEqual(["twirl"]);
    expect(await f.t.mutation(refs.finish, { ...ticket, keys: ["wobo"] })).toEqual([]);
    await f.tick(16_000);
    expect((await f.state()).receipts).toHaveLength(1);
    expect(await f.lookup("video")).toEqual(["twirl"]);
    expect(provider).not.toHaveBeenCalled();
  });

  it("retains the daily reservation after a lost worker and settles the abandoned receipt exactly once", async () => {
    const f = setup();
    const lease = await f.t.mutation(refs.reserve, { topic: "video" });
    if (lease.state !== "owner") throw Error("Expected the first claim");
    await f.tick(15_001);
    const late = { topic: "video" as const, token: lease.token, keys: ["twirl"], credits: 1 };
    expect(await f.t.mutation(refs.finish, late)).toEqual([]);
    const state = await f.state();
    expect(state.receipts).toHaveLength(1);
    expect(state.receipts[0]).toMatchObject({ succeeded: false, failureKind: "abandoned", costSource: "unknown" });
    expect(state.cache[0].token).toBeUndefined();
    expect(state.cache[0].value).toBeUndefined();
    expect(await f.lookup("video")).toEqual([]);
    expect(provider).not.toHaveBeenCalled();
    await f.tick(DAY);
    provider.mockResolvedValueOnce(response([url("wobo")]));
    expect(await f.lookup("video")).toEqual(["wobo"]);
    expect(await f.t.mutation(refs.finish, late)).toEqual([]);
    expect((await f.state()).receipts).toHaveLength(2);
  });

  it("rejects a late owner's keys even when its completion beats cleanup and reports paid usage", async () => {
    const f = setup();
    const lease = await f.t.mutation(refs.reserve, { topic: "video" });
    if (lease.state !== "owner") throw Error("Expected the first claim");
    vi.setSystemTime(lease.deadline);
    const late = { topic: "video" as const, token: lease.token, keys: ["twirl"], credits: 1 };
    expect(await f.t.mutation(refs.finish, late)).toEqual([]);
    expect(await f.lookup("video")).toEqual([]);
    expect((await f.state()).receipts).toMatchObject([
      { failureKind: "abandoned", succeeded: false, units: 1, costUsd: 0.008 },
    ]);
    expect(provider).not.toHaveBeenCalled();
  });

  it("preserves good cached results during an outage and avoids billing another creator for a retry", async () => {
    const f = setup();
    expect(await f.lookup("food")).toEqual(["pepper"]);
    provider.mockRejectedValueOnce(new Error(marker + key));
    expect(await f.lookup("home")).toEqual([]);
    expect(await f.lookup("fitness")).toEqual([]);
    expect(await f.lookup("food")).toEqual(["pepper"]);
    expect(provider).toHaveBeenCalledTimes(2);
    await f.tick(30 * 60_000);
    expect(await f.lookup("home")).toEqual([]);
    await f.lookup("fitness");
    expect(provider).toHaveBeenCalledTimes(3);
    const state = await f.state();
    expect(state.receipts[1]).toMatchObject({ vendor: "tavily", costSource: "unknown", failureKind: "network" });
    expect(JSON.stringify(state)).not.toContain(marker);
    expect(JSON.stringify(state)).not.toContain(key);
  });

  it("honors a provider limit for a day without parsing, logging or retrying the error body", async () => {
    const f = setup();
    provider.mockResolvedValueOnce(new Response(marker, { status: 429 }));
    for (const topic of topics) expect(await f.lookup(topic)).toEqual([]);
    await f.tick(DAY - 1);
    expect(await f.lookup("fitness")).toEqual([]);
    expect(provider).toHaveBeenCalledTimes(1);
    const state = await f.state();
    expect(state.receipts[0]).toMatchObject({ failureKind: "limit", costSource: "unknown", succeeded: false });
    expect(JSON.stringify(state)).not.toContain(marker);
    await f.tick(1);
    await f.lookup("fitness");
    expect(provider).toHaveBeenCalledTimes(2);
  });

  it("aborts a stalled provider and settles a single unknown charge", async () => {
    const f = setup();
    let signal!: () => void;
    const started = new Promise<void>((ready) => {
      signal = ready;
    });
    provider.mockImplementationOnce(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init!.signal!.addEventListener("abort", () => reject(new Error(marker)));
          signal();
        }),
    );
    const call = f.lookup("food");
    await started;
    await f.tick(4_001);
    expect(await call).toEqual([]);
    await f.tick(15_000);
    expect((await f.state()).receipts).toMatchObject([{ failureKind: "timeout", costSource: "unknown" }]);
    expect(provider).toHaveBeenCalledTimes(1);
  });

  it("also bounds a stalled body after the provider already returned headers", async () => {
    const f = setup();
    let send!: () => void;
    const arrived = new Promise<void>((done) => {
      send = done;
    });
    const cancel = vi.fn();
    provider.mockImplementationOnce(async () => {
      send();
      return new Response(new ReadableStream({ cancel }), { headers: { "content-type": "application/json" } });
    });
    const result = f.lookup("food");
    await arrived;
    await f.tick(4001);
    expect(await result).toEqual([]);
    expect(cancel).toHaveBeenCalledOnce();
    expect((await f.state()).receipts).toMatchObject([{ failureKind: "timeout", costSource: "unknown" }]);
  });

  it("discards hits if the feature is disabled while a paid request is in flight", async () => {
    const f = setup();
    provider.mockImplementationOnce(async () => {
      vi.stubEnv(flag, "false");
      return response([url("wobo")]);
    });
    expect(await f.lookup("video")).toEqual([]);
    const state = await f.state();
    expect(state.cache[0].value).toEqual([]);
    expect(state.receipts).toMatchObject([{ vendor: "tavily", units: 1, costUsd: 0.008 }]);
  });

  it("distinguishes explicit zero credits, basic fallback and unexpected paid usage", async () => {
    const f = setup();
    provider.mockResolvedValueOnce(response([url("twirl")], 0));
    expect(await f.lookup("video")).toEqual(["twirl"]);
    provider.mockResolvedValueOnce(Response.json({ results: [{ url: url("recime") }] }));
    expect(await f.lookup("food")).toEqual(["recime"]);
    provider.mockResolvedValueOnce(response([url("inkey")], 2));
    expect(await f.lookup("beauty")).toEqual([]);
    expect(await f.lookup("gaming")).toEqual([]);
    const { receipts } = await f.state();
    expect(receipts).toMatchObject([
      { units: 0, costUsd: 0, costSource: "tier_table", succeeded: true },
      { units: 1, costUsd: 0.008, succeeded: true },
      { units: 2, costUsd: 0.016, succeeded: false, failureKind: "usage" },
    ]);
    expect(provider).toHaveBeenCalledTimes(3);
  });

  it.each([
    ["HTML", () => new Response("<p>" + marker + "</p>")],
    ["bad JSON", () => new Response("{", { headers: { "content-type": "application/json" } })],
    ["malformed result", () => Response.json({ results: [{ url: url("twirl") }, { title: marker }] })],
    ["too many", () => response(Array(11).fill(url("twirl")))],
    ["oversize stream", () => response(["x".repeat(140_000)])],
    ["declared oversize", () => Response.json({ results: [] }, { headers: { "content-length": "140000" } })],
    ["invalid credits", () => Response.json({ results: [], usage: { credits: -1 } })],
    ["unexpected depth", () => Response.json({ results: [], auto_parameters: { search_depth: "advanced" } })],
    ["error with old results", () => Response.json({ results: [{ url: url("twirl") }], error: marker })],
    ["unexpected redirect", () => Response.redirect("https://example.invalid", 302)],
  ] as const)("suppresses and safely backs off after %s", async (_name, build) => {
    const f = setup();
    provider.mockResolvedValueOnce(build());
    expect(await f.lookup("video")).toEqual([]);
    expect(await f.lookup("video")).toEqual([]);
    const state = await f.state();
    expect(state.receipts).toHaveLength(1);
    expect(state.receipts[0].succeeded).toBe(false);
    expect(state.cache[0].value).toBeUndefined();
    expect(JSON.stringify(state)).not.toContain(marker);
    expect(provider).toHaveBeenCalledTimes(1);
  });
});
