/** Synthetic public videos and phones. Only the providers' HTTP responses are fake. */
import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";
import schema from "../../schema";
import { api, internal } from "../../_generated/api";
import { modules } from "../../../tests/_modules";
import { seedCreator } from "../../../tests/lib/creatorRow";
import { resetDefaultClient } from "../../integrations/scrapeCreators/client";
import { signWebhook } from "../../integrations/linq/client";
import { CRAFT_PROMPT, PUBLIC_WATCH } from "../../agent/publicWatch";
import { DAY, HOUR } from "../../reads/policy";
import { VIEWER_SKILL } from "../viewer";

const now = Date.UTC(2026, 11, 10, 17);
const secret = "whsec_" + btoa("test-only-public-example");
const { sweep, scout, gate, viewer } = internal.scout;
const { editor, telegram } = internal.core;
const people = [
  {
    phone: "+12025550161",
    niche: "bento lunches with panda rice balls wrapped in seaweed",
    keyword: "meal-prep",
    item: "rice ball",
    first: "Cover the rice ball with a seaweed sheet.",
    payoff: "Fold back the sheet to show a panda face.",
  },
  {
    phone: "+12025550162",
    niche: "fruit snacks with star-cut kiwi",
    keyword: "mealprep",
    item: "kiwi",
    first: "Hold the kiwi halves together.",
    payoff: "Turn one half to show the star cut.",
  },
];
// Ranked by views per hour. The second source has the useful reveal. The
// third has a click-worthy caption but is outside the daily viewing limit.
const clips = [
  {
    id: "7500000000000000011",
    author: "soupbench",
    views: 9000,
    opening: "A ladle lifts.",
    change: "Broth runs through the holes.",
    ending: "A carrot stays in the spoon.",
  },
  {
    id: "7500000000000000022",
    author: "lidstudy",
    views: 6000,
    opening: "A lid covers the plate.",
    change: "The lid slides away.",
    ending: "A stack of dumplings appears.",
  },
  {
    id: "7500000000000000033",
    author: "thirdresult",
    views: 500,
    opening: "An untouched bowl.",
    change: "A spoon arrives.",
    ending: "The bowl tips.",
  },
];
const link = (n: number) => "https://www.tiktok.com/@" + clips[n].author + "/video/" + clips[n].id;
const media = (n: number) => "https://media.invalid/movie/" + n;
const token = (n: number) => "test-video-" + n;
const failures = {
  "other clip": "no supported moment and shoot",
  unseen: "unknown pick",
  "caption only": "no usable watched examples",
  unreviewed: "unreviewed example",
  rejected: "dropped by the critic: off_voice",
  "extra link": "extra link",
  "writer's own source link": "extra link",
} as const;
type Scenario = "ok" | keyof typeof failures;

function vendor(n: number, playable: boolean) {
  const c = clips[n];
  return {
    aweme_id: c.id,
    desc: "caption-only secret recipe",
    share_url: link(n) + "?ref=tracking",
    create_time: (now - HOUR) / 1000,
    author: { unique_id: c.author, secret: 0 },
    status: { private_status: 0, is_delete: false, is_prohibited: false },
    statistics: { play_count: c.views, digg_count: 50, share_count: 4, comment_count: 1 },
    video: { duration: 12, ...(playable ? { play_addr: { url_list: [media(n)] } } : {}) },
  };
}

function transport(scenario: Scenario) {
  const blocked: string[] = [],
    searches: string[] = [],
    details: string[] = [],
    downloads: number[] = [],
    watches: string[] = [];
  const writers: { user: string; system: string; tools?: unknown }[] = [],
    critics: string[] = [];
  const sent: { to: string; body: string; id: string }[] = [];
  const reject = (reason: string) => {
    blocked.push(reason);
    return Response.json({}, { status: 400 });
  };
  const answer = (result: unknown) =>
    Response.json({
      choices: [{ finish_reason: "stop", message: { content: JSON.stringify(result) } }],
      usage: { prompt_tokens: 20, completion_tokens: 10, cost: 0.0001 },
    });
  const fetch: typeof globalThis.fetch = async (request, init) => {
    if (typeof request !== "string") return reject("unexpected transport");
    const url = new URL(request);
    if (url.origin === "https://scrape.invalid" && init?.method === "GET") {
      if (url.pathname === "/v1/tiktok/search/keyword") {
        searches.push(url.search);
        return Response.json({ credits_charged: 1, data: clips.map((_, i) => ({ aweme_info: vendor(i, false) })) });
      }
      if (url.pathname === "/v2/tiktok/video") {
        const n = clips.findIndex((_, i) => link(i) === url.searchParams.get("url"));
        if (n < 0) return reject("unexpected public link");
        details.push(link(n));
        return Response.json({ credits_charged: 1, aweme_detail: vendor(n, scenario !== "caption only") });
      }
    }
    const n = clips.findIndex((_, i) => media(i) === request);
    if (n >= 0) {
      downloads.push(n);
      return new Response(token(n), { headers: { "content-type": "video/mp4" } });
    }
    if (init?.method !== "POST") return reject(url.pathname);
    const data = JSON.parse(String(init.body ?? "{}"));
    if (url.origin === "https://generativelanguage.googleapis.com" && url.pathname.endsWith(":batchEmbedContents")) {
      return Response.json({
        embeddings: data.requests.map(() => ({ values: Array(768).fill(0.1) })),
        usageMetadata: { promptTokenCount: 20 },
      });
    }
    if (url.origin === "https://generativelanguage.googleapis.com" && url.pathname.endsWith(":generateContent")) {
      const [packet, prompt] = data.contents[0].parts;
      const clip = clips.find((_, i) => btoa(token(i)) === packet.inlineData.data);
      if (!clip || prompt.text !== CRAFT_PROMPT) return reject("unexpected watch");
      watches.push(String(init.body));
      const text = JSON.stringify({
        firstSecond: clip.opening,
        firstThree: clip.change,
        beats: [
          { atSec: 2, what: clip.change },
          { atSec: 5, what: "@never_shared" },
        ],
        payoff: { atSec: 10, visible: clip.ending },
        privateNotes: "never_shared",
      });
      return Response.json({
        candidates: [{ content: { parts: [{ text }] } }],
        usageMetadata: { promptTokenCount: 20, candidatesTokenCount: 10 },
      });
    }
    if (request === "https://openrouter.ai/api/v1/chat/completions") {
      const [system, user] = data.messages.map((m: { content: string | { text: string }[] }) =>
        typeof m.content === "string" ? m.content : m.content.map((part) => part.text).join("\n"),
      );
      if (user.startsWith("Kind: scout")) {
        critics.push(user);
        if (scenario === "rejected") return answer({ pass: false, problems: ["off_voice"], note: "Try a shorter version." });
        return answer(scenario === "unreviewed" ? {} : { pass: true, problems: [], note: "" });
      }
      const person = people.find((p) => system.includes(p.niche));
      if (!person) return reject("no creator context");
      if (system.includes(VIEWER_SKILL)) {
        const injected =
          scenario === "extra link"
            ? " https://source.invalid/forged"
            : scenario === "writer's own source link"
              ? " " + link(1)
              : "";
        writers.push({ system, user, tools: data.tools });
        return answer({
          pick: {
            postId: clips[scenario === "unseen" ? 2 : 1].id,
            notable: true,
            fit: "yes",
            fitWhy: "Your " + person.item + " can hide the surprise.",
            message:
              "The lid slides away to reveal dumplings. For yours, " +
              person.first[0].toLowerCase() +
              person.first.slice(1) +
              " " +
              person.payoff +
              injected,
            version: {
              hook: "What’s inside this " + person.item + "?",
              first: person.first,
              payoff: person.payoff,
              sourceMoment: scenario === "other clip" ? "ladle lifts" : "lid slides away",
            },
          },
        });
      }
      if (user.includes("What you noticed (best first)"))
        return answer({
          pick: user.match(/- id: (\S+)/)?.[1],
          why: "One practical reveal.",
          text: "The editor must not replace a reviewed example.",
        });
    }
    if (request === "https://phone.invalid/v3/messages" && people.some((p) => p.phone === data.to?.[0])) {
      const id = "local-" + sent.length;
      sent.push({ to: data.to[0], id, body: data.message.parts.map((p: { value: string }) => p.value).join(" ") });
      return Response.json({ message: { id, service: "iMessage" }, chat_id: "chat-" + data.to[0] });
    }
    return reject(url.pathname);
  };
  vi.stubGlobal("fetch", fetch);
  return { blocked, searches, details, downloads, watches, writers, critics, sent };
}

async function world(scenario: Scenario) {
  vi.useFakeTimers({ now });
  for (const [key, value] of Object.entries({
    ENVIRONMENT_NAME: "test",
    SCRAPE_FIXTURES: "",
    SCRAPE_CREATORS_API_KEY: "test",
    SCRAPE_CREATORS_BASE_URL: "https://scrape.invalid",
    MODEL_FAKE: "0",
    OPENROUTER_API_KEY: "test",
    GOOGLE_API_KEY: "test",
    GEMINI_API_KEY: "test",
    LINQ_API_KEY: "test",
    LINQ_WEBHOOK_SECRET: secret,
    LINQ_BASE_URL: "https://phone.invalid",
    LINQ_LINE_NUMBER: "+12025550163",
    CLAW_API_KEY: "",
    PART_GAP_SCALE: "0",
  }))
    vi.stubEnv(key, value);
  resetDefaultClient();
  const io = transport(scenario);
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) =>
    Promise.all(
      people.map((p, i) =>
        seedCreator(ctx, "viewer" + i, {
          phone: p.phone,
          niche: p.niche,
          dossier: { keywords: [p.keyword] },
          discoveryRegion: "US",
          ownership: "verified",
          beta: { slot: i + 1, adultConfirmedAt: now - 30 * DAY, joinedAt: now - 30 * DAY },
          plan: { status: "comped", founding: true },
          phoneVerifiedAt: now - 30 * DAY,
          messageConsentAt: now - 30 * DAY,
          channel: { kind: "imessage", paired: true, pairedAt: now - 30 * DAY, cardSharedAt: now },
        }),
      ),
    ),
  );
  const result = await t.action(sweep.run, {});
  expect(result, io.blocked.join()).toMatchObject({
    keywords: 1,
    signals: 6,
    failed: 0,
    counts: { subscriptions: 2, upstream: 1 },
  });
  expect(io.searches).toHaveLength(1);
  expect(new URLSearchParams(io.searches[0]).get("query")).toBe("meal prep");
  expect((await t.action(sweep.run, {})).signals).toBe(0);
  expect(io.searches).toHaveLength(1);
  return { t, io, ids };
}

afterEach(() => {
  resetDefaultClient();
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("public discovery through a pilot's phone", () => {
  it("shares a watch, adapts the actual selected clip per creator, and attributes one signed reaction", async () => {
    const { t, io, ids } = await world("ok");
    for (const [i, creatorId] of ids.entries()) {
      const timed = { creatorId, now };
      const g = await t.query(gate.railsFor, timed);
      expect(g?.rails.ok).toBe(true);
      expect(g?.candidates.map((c) => c.sourcePostIds[0])).toEqual(clips.map((c) => c.id));
      // The URL and signal must both belong to the creator before spending a slot.
      const signalId = g!.candidates[0]._id;
      expect(await t.mutation(viewer.reserve, { creatorId: ids[1 - i], signalId, url: link(0) })).toBe(false);
      expect(await t.mutation(viewer.reserve, { creatorId, signalId, url: link(1) })).toBe(false);
      const result = await t.action(scout.run, { creatorId });
      expect(result, JSON.stringify({ result, blocked: io.blocked })).toMatchObject({ sent: true });
      const writer = io.writers[i];
      expect(writer.tools).toBeUndefined();
      expect(writer.user).toContain("0 tool calls, 0 credits");
      expect(writer.user).toContain(clips[1].ending);
      expect(writer.user).not.toMatch(/tracking|caption-only|never_shared/);
      expect(writer.user).not.toContain(clips[2].id);
      expect(writer.system).not.toContain(people[1 - i].niche);
      // A writer's proposed shoot must not be offered as evidence of what
      // happens in the reference, or what the creator has available.
      const [facts, plan] = io.critics[i]
        .split("Evidence the message may cite:\n")[1]
        .split("\n\nProposed shoot to check, unverified:\n");
      expect(JSON.parse(facts)).toEqual({
        url: link(1),
        creatorFacts: { niche: people[i].niche },
        referenceOnly: { opening: clips[1].opening, changes: [clips[1].change, clips[1].ending], ending: clips[1].ending },
      });
      expect(JSON.parse(plan.split("\n\nMessage:")[0])).toMatchObject({ first: people[i].first, payoff: people[i].payoff });
      expect(io.critics[i]).not.toContain(clips[0].opening);
      const idea = (await t.run((ctx) =>
        ctx.db
          .query("ideas")
          .withIndex("by_creator", (q) => q.eq("creatorId", creatorId))
          .unique(),
      ))!;
      expect(idea).toMatchObject({
        signalId: g!.candidates[1]._id,
        evidenceLinks: [link(1)],
        shotList: people[i].first + "\n" + people[i].payoff,
        version: { sourceMoment: "lid slides away" },
      });
      expect((await t.query(editor.inputs, timed))?.cands).toHaveLength(1);
      const chosen = await t.action(editor.pick, timed);
      expect(chosen, chosen.reason).toMatchObject({ sent: true, picked: "idea:" + idea._id });
      const messageId = (await t.run((ctx) => ctx.db.get(idea._id)))!.messageId!;
      expect(await t.action(telegram.deliverMessage, { messageId })).toMatchObject({ delivered: true });
      expect(await t.action(telegram.deliverMessage, { messageId })).toMatchObject({ delivered: true });
      expect(io.sent[i]).toMatchObject({ to: people[i].phone, body: expect.stringContaining(people[i].item) });
      expect(io.sent[i].body.match(/https?:\/\/[^\s]+/g)).toEqual([link(1)]);
      expect(io.sent[i].body).not.toContain(people[1 - i].item);
      expect(io.sent[i].body).not.toMatch(/tracking|caption-only|never_shared|editor must not/i);
      const view = (n: number) => t.withIdentity({ subject: "u_viewer" + n }).query(api.ui.idea, { id: idea._id });
      expect(await view(i)).toMatchObject({ evidenceLinks: [link(1)], shotList: idea.shotList });
      expect(await view(1 - i)).toBeNull();
      const third = g!.candidates[2]._id;
      expect((await t.run((ctx) => ctx.db.get(third)))?.verdict).toBe("pending");
      expect(await t.mutation(viewer.reserve, { creatorId, signalId: third, url: link(2) })).toBe(false);
    }
    expect(io.sent).toHaveLength(2);
    expect(io.details).toEqual([link(0), link(1)]);
    expect(io.downloads).toEqual([0, 1]);
    expect(io.watches).toHaveLength(2);
    const rows = await t.run((ctx) => ctx.db.query("readCache").collect());
    const shared = rows.filter((r) => r.kind === PUBLIC_WATCH);
    expect(shared).toHaveLength(2);
    for (const row of shared) {
      expect(row).toMatchObject({ params: {}, fetchedAt: now, expiresAt: now + DAY });
      expect(row.creatorId).toBeUndefined();
    }
    expect(JSON.stringify([...shared, ...io.watches])).not.toMatch(
      /never_shared|caption-only|bento lunches|fruit snacks|tt_viewer/,
    );
    const paid = await t.run((ctx) => ctx.db.query("costEvents").collect());
    expect(paid.filter((c) => c.vendor === "scrapecreators")).toHaveLength(3);
    const watches = paid.filter((c) => c.vendor === "gemini");
    expect(watches).toHaveLength(2);
    for (const c of watches) {
      expect(c.kind).toMatch(/^watch_public:/);
      expect(c.creatorId).toBeUndefined();
    }
    expect((await t.run((ctx) => ctx.db.query("budgets").collect())).map((b) => b.publicReviews)).toEqual([2, 2]);

    const { to, id } = io.sent[0];
    const reaction = JSON.stringify({
      event_id: "rx",
      event_type: "reaction.added",
      data: {
        from: to,
        chat_id: "chat-" + to,
        message_id: id,
        reaction_type: "love",
      },
    });
    const ts = now / 1000;
    const headers = {
      "webhook-id": "rx",
      "webhook-timestamp": String(ts),
      "webhook-signature": await signWebhook(secret, "rx", ts, reaction),
    };
    expect((await t.fetch("/linq/webhook", { method: "POST", headers, body: reaction + " " })).status).toBe(401);
    for (let i = 0; i < 2; i++)
      expect((await t.fetch("/linq/webhook", { method: "POST", headers, body: reaction })).status).toBe(200);
    await t.finishAllScheduledFunctions(() => vi.runAllTimers());
    const inbound = (await t.run((ctx) => ctx.db.query("messages").collect())).filter((m) => m.kind === "reaction");
    expect(inbound).toHaveLength(1);
    const taste = await t.run((ctx) => ctx.db.query("tasteEvents").collect());
    const firstIdea = await t.run((ctx) =>
      ctx.db
        .query("ideas")
        .withIndex("by_creator", (q) => q.eq("creatorId", ids[0]))
        .unique(),
    );
    expect(taste.filter((row) => row.kind === "heart")).toMatchObject([
      { creatorId: ids[0], ideaId: firstIdea!._id, messageId: inbound[0]._id },
    ]);
    expect(io.sent).toHaveLength(2);
    expect(io.blocked).toEqual([]);
  });

  it.each(Object.keys(failures) as (keyof typeof failures)[])("withholds an unsupported idea (%s)", async (scenario) => {
    const {
      t,
      io,
      ids: [creatorId],
    } = await world(scenario);
    const first = await t.action(scout.run, { creatorId });
    expect(first).toMatchObject({ sent: false, reason: failures[scenario] });
    // A second pass must not spend another slot, rewrite a rejected example,
    // or find an unreviewed fallback in the third signal.
    expect(await t.action(scout.run, { creatorId })).toMatchObject({ sent: false });
    expect(io.critics).toHaveLength(scenario === "unreviewed" || scenario === "rejected" ? 1 : 0);
    expect(io.writers).toHaveLength(scenario === "caption only" ? 0 : 1);
    expect(io.watches).toHaveLength(scenario === "caption only" ? 0 : 2);
    expect(io.details).toEqual([link(0), link(1)]);
    expect(await t.run((ctx) => ctx.db.query("ideas").collect())).toEqual([]);
    expect((await t.query(editor.inputs, { creatorId, now }))?.cands).toEqual([]);
    expect(io.blocked).toEqual([]);
    expect(io.sent).toEqual([]);
  });
});
