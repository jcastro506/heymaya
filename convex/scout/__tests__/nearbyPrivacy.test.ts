import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { modules } from "../../../tests/_modules";
import { seedCreator } from "../../../tests/lib/creatorRow";
import { api, internal } from "../../_generated/api";
import schema from "../../schema";
import { LOCAL } from "../local";
import { buildPrefix } from "../../agent/context";

const NOW = Date.parse("2026-11-13T15:00:00Z");
const DAY = 86_400_000;
const city = "Austin, TX";
const pick = {
  date: "2026-11-16",
  title: "Market Festival",
  url: "https://events.example.org/market",
  quote: "Market Festival starts November 16",
  why: "A public demonstration",
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.stubEnv("OPENROUTER_API_KEY", "synthetic");
  vi.stubEnv("TAVILY_API_KEY", "synthetic");
  vi.stubGlobal(
    "fetch",
    vi.fn(() => {
      throw new Error("unexpected network call");
    }),
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function owner(subject: string) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("maya.owner.v1\n" + subject));
  return Array.from(new Uint8Array(bytes), (n) => n.toString(16).padStart(2, "0")).join("");
}

async function world() {
  const t = convexTest(schema, modules);
  const a = await t.run((ctx) =>
    seedCreator(ctx, "a", {
      channel: { paired: true },
      dossier: {
        keywords: ["cooking for user Jane at 123 secret rd"],
        persona: { world: "lives in a place called Old Town" },
      },
      niche: "easy recipes",
      notes: [{ id: "n1", text: "I live in Paris", kind: "fact", at: NOW }],
    }),
  );
  const b = await t.run((ctx) => seedCreator(ctx, "b", { channel: { paired: true } }));
  const me = t.withIdentity({ subject: "u_a" });
  const them = t.withIdentity({ subject: "u_b" });
  const who = await owner("u_a");
  const read = async () => (await t.run((ctx) => ctx.db.get(a)))!;
  const status = () => me.query(api.scout.local.nearbyStatus, { owner: who });
  const grant = async () => {
    const state = await status();
    const reply = await me.mutation(api.scout.local.enableNearby, { owner: who, revision: state!.revision });
    expect(reply.ok).toBe(true);
    return { owner: who, revision: reply.revision! };
  };
  const share = async () => {
    const key = await grant();
    const args = { ...key, measuredAt: Date.now(), place: city };
    expect(await me.mutation(api.scout.local.setWhereNow, args)).toEqual({ ok: true });
    const scope = (await read()).nearbyConsent!.scope!;
    return { key, scope, args };
  };
  const events = () =>
    t.run((ctx) =>
      ctx.db
        .query("localEvents")
        .withIndex("by_creator_date", (q) => q.eq("creatorId", a))
        .collect(),
    );
  const record = (scope: string) =>
    t.mutation(internal.scout.local.record, { creatorId: a, scope, now: Date.now(), reason: "found", picks: [pick] });
  return { t, a, b, me, them, who, status, grant, share, read, events, record };
}

describe("Nearby grants", () => {
  it("rejects anonymous callers, mismatched current identity and unbound older builds", async () => {
    const { t, b, me, them, who, read, share } = await world();
    const { key, args } = await share();
    expect(await t.query(api.scout.local.nearbyStatus, { owner: who })).toBeNull();
    expect(await them.query(api.scout.local.nearbyStatus, { owner: who })).toBeNull();
    for (const client of [t, them]) {
      expect((await client.mutation(api.scout.local.enableNearby, key)).ok).toBe(false);
      expect((await client.mutation(api.scout.local.clearWhereNow, key)).ok).toBe(false);
      expect((await client.mutation(api.scout.local.setWhereNow, args)).ok).toBe(false);
    }
    expect((await me.mutation(api.scout.local.clearWhereNow, {})).ok).toBe(false);
    expect((await me.mutation(api.scout.local.setWhereNow, { place: city })).ok).toBe(false);
    expect((await read()).whereNow?.place).toBe(city);
    expect((await t.run((ctx) => ctx.db.get(b)))?.nearbyConsent).toBeUndefined();
  });

  it("rejects stale enable, delayed withdrawal and uploads queued by a previous phone", async () => {
    const { me, share, grant, status, read } = await world();
    const original = await status();
    const { key, args } = await share();
    const renewed = await grant();
    expect(renewed.revision).not.toBe(key.revision);
    expect((await me.mutation(api.scout.local.enableNearby, { ...key, revision: original!.revision })).ok).toBe(false);
    expect(await me.mutation(api.scout.local.clearWhereNow, key)).toEqual({ ok: false, replaced: true });
    expect(await me.mutation(api.scout.local.setWhereNow, args)).toEqual({ ok: false, replaced: true });
    expect(await status()).toEqual({ revision: renewed.revision, enabled: true, canRefresh: true });
    expect((await read()).whereNow).toBeUndefined();
  });

  it("accepts a city and broad region only, rejects clock drift and limits refreshes on the server", async () => {
    const { me, grant, status, read } = await world();
    const link = await grant();
    const submit = (place: string, measuredAt?: number) =>
      me.mutation(api.scout.local.setWhereNow, { ...link, place, measuredAt });
    for (const value of [
      "42.32, -90.53",
      "1 Main St, TX",
      "Main Street, TX",
      "Somewhere, Road, TX",
      "Town\nor prompt, TX",
      "٠١٢, YM",
      "town",
      "О, 123",
      "a@b, IN",
    ]) {
      expect((await submit(value, NOW)).ok).toBe(false);
    }
    for (const when of [
      undefined,
      NOW - LOCAL.measurementSkewMs - 1,
      NOW + LOCAL.measurementSkewMs + 1,
      NaN,
      Infinity,
    ]) {
      expect((await submit(city, when)).ok).toBe(false);
    }
    expect((await read()).whereNow).toBeUndefined();
    expect((await submit("  São  Paulo, Brazil ", NOW)).ok).toBe(true);
    expect((await read()).whereNow).toEqual({ place: "São Paulo, Brazil", at: NOW });
    expect((await status())?.canRefresh).toBe(false);
    vi.setSystemTime(NOW + LOCAL.refreshMs - 1);
    expect((await submit(city, Date.now())).ok).toBe(false);
    vi.setSystemTime(NOW + LOCAL.refreshMs);
    expect((await status())?.canRefresh).toBe(true);
    expect((await submit(city, Date.now())).ok).toBe(true);
    expect((await read()).whereNow?.place).toBe(city);
  });

  it("omits automatic location data from personal exports and the ordinary conversation prompt", async () => {
    const { t, a, me, share, record, read } = await world();
    const { key, scope } = await share();
    await record(scope);
    await t.run((ctx) => ctx.db.patch(a, { localScout: { at: NOW, place: "legacy city", reason: city, found: 1 } }));
    const prefix = buildPrefix({ creator: await read(), directives: [], skill: "A synthetic conversation" });
    for (const value of [key.revision, scope, city, "legacy city", "localScout", "whereNow"])
      expect(prefix).not.toContain(value);
    const page = await me.query(api.account.deletion.exportPage, {});
    const preview = await me.query(api.account.deletion.exportMine, {});
    for (const payload of [page!.json, JSON.stringify(preview)]) {
      expect(payload).toContain('"nearbyEnabled":true');
      for (const value of [key.revision, scope, city, "legacy city", "localScout", "whereNow"])
        expect(payload).not.toContain(value);
    }
  });
});

describe("Derived data and delayed work", () => {
  it("replaces a city atomically, keeps a same-city refresh and rejects old event and model responses", async () => {
    const { t, a, me, share, read, record, events } = await world();
    const { args, scope } = await share();
    expect((await record(scope)).added).toBe(1);
    expect((await events())[0]).toMatchObject({ scope, title: pick.title });
    expect((await events())[0].place).toBeUndefined();
    expect((await read()).localScout?.place).toBeUndefined();
    vi.setSystemTime(NOW + DAY);
    expect((await me.mutation(api.scout.local.setWhereNow, { ...args, measuredAt: Date.now() })).ok).toBe(true);
    expect((await read()).nearbyConsent?.scope).toBe(scope);
    expect(await events()).toHaveLength(1);
    vi.setSystemTime(NOW + 2 * DAY);
    expect(
      (await me.mutation(api.scout.local.setWhereNow, { ...args, measuredAt: Date.now(), place: "Detroit, MI" })).ok,
    ).toBe(true);
    expect((await read()).nearbyConsent?.scope).not.toBe(scope);
    expect((await read()).localScout).toBeUndefined();
    expect(await events()).toEqual([]);
    expect(await record(scope)).toEqual({ added: 0, stale: true });
    const write = await t.mutation(internal.scout.stock.write, {
      creatorId: a,
      nearbyScope: scope,
      model: "synthetic",
      ideas: [{ hook: "Old city once more", why: "already withdrawn", shoot: "", link: pick.url, evidencePostIds: [] }],
    });
    expect(write.ideaIds).toEqual([]);
    expect((await read()).whereNow?.place).toBe("Detroit, MI");
  });

  it("expires the cached city and all local results with a single self-extending scheduled cleanup", async () => {
    const { t, me, share, read, events, record, status } = await world();
    const { args, scope } = await share();
    await record(scope);
    vi.advanceTimersByTime(2 * DAY);
    expect((await me.mutation(api.scout.local.setWhereNow, { ...args, measuredAt: Date.now() })).ok).toBe(true);
    vi.advanceTimersByTime(LOCAL.whereNowMs - 2 * DAY);
    await t.finishInProgressScheduledFunctions();
    expect((await read()).whereNow).toEqual({ place: city, at: NOW + 2 * DAY });
    expect(await events()).toHaveLength(1);
    vi.advanceTimersByTime(2 * DAY);
    await t.finishInProgressScheduledFunctions();
    const after = await read();
    expect(after.whereNow).toBeUndefined();
    expect(after.localScout).toBeUndefined();
    expect(after.nearbyConsent?.scope).toBeUndefined();
    expect((await status())?.canRefresh).toBe(true);
    expect(await events()).toEqual([]);
  });

  it("drops expired or legacy event matches from both idea suggestions and week planning, even before cleanup", async () => {
    const { t, a, share, record } = await world();
    const { scope } = await share();
    await record(scope);
    await t.run(async (ctx) => {
      await ctx.db.insert("ideas", {
        creatorId: a,
        status: "sent",
        createdAt: NOW,
        sentAt: NOW,
        version: { hook: "Visiting Market Festival", why: "test", about: pick.title },
        evidenceLinks: [pick.url],
        fit: "yes",
        fitWhy: "fit",
        messageText: "test",
        produced: { skillVersion: "test", model: "test", thresholdsVersion: "test" },
      } as never);
      await ctx.db.insert("localEvents", {
        creatorId: a,
        ...pick,
        title: "Legacy event",
        place: "Secret",
        foundAt: NOW,
      });
    });
    const stock = () => t.query(internal.scout.stock.inputs, { creatorId: a, now: NOW });
    const plan = () => t.query(internal.calendar.weekPlan.inputsFor, { creatorId: a, now: NOW });
    expect((await stock())?.local).toHaveLength(1);
    expect((await stock())?.soon).not.toContain("Legacy event");
    expect((await plan())?.ideas[0].due).toBe(pick.date);
    await t.run((ctx) => ctx.db.patch(a, { whereNow: { place: city, at: NOW - LOCAL.whereNowMs } }));
    expect((await stock())?.local).toEqual([]);
    expect((await plan())?.ideas[0].due).toBeNull();
    expect(await t.query(internal.scout.local.inputs, { creatorId: a, now: NOW })).toBeNull();
  });

  it("purges legacy cities in pages, preserving newer, tenant-scoped results and the creator's own notes", async () => {
    const { t, a, b, share, events, record } = await world();
    const { scope } = await share();
    await record(scope);
    await t.run(async (ctx) => {
      await ctx.db.patch(b, {
        whereNow: { place: "Old Town", at: NOW },
        localScout: { at: NOW, place: "Old Town", reason: "r", found: 70 },
      });
      for (let i = 0; i < 142; i++) {
        await ctx.db.insert("localEvents", { creatorId: b, place: "Old Town", foundAt: NOW, ...pick });
      }
      for (let i = 0; i < 22; i++) await seedCreator(ctx, "legacy" + i, { whereNow: { place: "Old Town", at: NOW } });
      const orphan = await seedCreator(ctx, "orphan");
      await ctx.db.insert("localEvents", { creatorId: orphan, place: "Orphaned", foundAt: NOW, ...pick });
    });
    const result = await t.mutation(internal.scout.local.purgeLegacyNearby, {});
    expect(result.more).toBe(true);
    // Do not advance the live city's seven-day scheduled expiry.
    for (let i = 0; i < 5; i++) {
      vi.advanceTimersByTime(10);
      await t.finishInProgressScheduledFunctions();
    }
    expect(
      (await t.run((ctx) => ctx.db.query("creators").collect())).filter((c) => c.whereNow).map((c) => c._id),
    ).toEqual([a]);
    expect(await t.run((ctx) => ctx.db.query("localEvents").collect())).toHaveLength(1);
    expect((await events())[0].scope).toBe(scope);
    expect((await t.run((ctx) => ctx.db.get(a)))?.notes[0].text).toBe("I live in Paris");
    expect((await t.run((ctx) => ctx.db.get(b)))?.localScout).toBeUndefined();
  });

  it.each([1, 2, 3])(
    "withdrawal at provider boundary %i stops subsequent calls and blocks delayed writes",
    async (withdrawAt) => {
      const { t, a, me, share, read, events } = await world();
      const { key } = await share();
      let calls = 0;
      const queries: string[] = [];
      vi.stubGlobal(
        "fetch",
        vi.fn(async (url: string, init?: { body?: string }) => {
          const q = JSON.parse(String(init?.body ?? "{}"));
          if (q.query) queries.push(q.query);
          calls++;
          if (calls === withdrawAt) await me.mutation(api.scout.local.clearWhereNow, key);
          if (String(url).includes("tavily"))
            return Response.json({ results: [{ title: pick.title, content: pick.quote, url: pick.url }] });
          return Response.json({
            choices: [{ message: { content: JSON.stringify({ events: [pick] }) } }],
            usage: { prompt_tokens: 10, completion_tokens: 10 },
          });
        }),
      );
      const result = await t.action(internal.scout.local.run, { creatorId: a });
      expect(result).toMatchObject({ place: null, added: 0, reason: "city or permission changed" });
      expect(calls).toBe(withdrawAt);
      expect(queries[0]).toContain(city);
      expect(queries.join(" ")).not.toMatch(/Jane|secret|Paris|Old Town/);
      const c = await read();
      expect(c.whereNow).toBeUndefined();
      expect(c.nearbyConsent?.enabled).toBe(false);
      expect(c.localScout).toBeUndefined();
      expect(await events()).toEqual([]);
      expect((await t.action(internal.scout.local.run, { creatorId: a, force: true })).searched).toBe(0);
      expect(calls).toBe(withdrawAt);
    },
  );

  it("rejects deleted accounts and blocks real-account bypasses through synthetic trip and debugging helpers", async () => {
    const { t, a, share, me, status, read, record } = await world();
    const { key, scope, args } = await share();
    await expect(t.mutation(internal.eval.localTrip.prepare, { creatorId: a, home: city, now: NOW })).rejects.toThrow(
      "synthetic",
    );
    await expect(t.mutation(internal.eval.localTrip.travel, { creatorId: a, place: city, at: NOW })).rejects.toThrow(
      "synthetic",
    );
    await expect(t.action(internal.eval.localTrip.why, { creatorId: a, place: city })).rejects.toThrow("synthetic");
    const c = await read();
    await t.run((ctx) => ctx.db.patch(a, { plan: { ...c.plan, status: "deleting" } }));
    expect(await status()).toBeNull();
    expect((await me.mutation(api.scout.local.setWhereNow, args)).ok).toBe(false);
    expect((await me.mutation(api.scout.local.enableNearby, key)).ok).toBe(false);
    expect((await record(scope)).added).toBe(0);
    expect((await t.action(internal.scout.local.run, { creatorId: a, force: true })).searched).toBe(0);
    expect(fetch).not.toHaveBeenCalled();
  });
});
