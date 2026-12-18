/**
 * M5: Send to Maya (the share extension) and Ask Maya. Categories: adversarial input (non-post
 * URLs, junk bodies, bad tokens), cross-tenant (a token reaches exactly one creator; a rotated
 * token is dead), budget fail-closed (a daily share cap; dedupe), sibling coherence (a share is
 * written through the same inbound writer as a text), and the Ask Maya window.
 */
import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";
import schema from "../schema";
import { api } from "../_generated/api";
import { modules } from "../../tests/_modules";
import { seedCreator } from "../../tests/lib/creatorRow";
import { conversationLink, nextAwake, shareTarget, SHARES_PER_DAY } from "../share";
import { unseenActions } from "../core/act";

afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

describe("pure", () => {
  it("accepts only TikTok posts", () => {
    expect(shareTarget("https://www.tiktok.com/@noahperlofit/video/7676142812504673567?_r=1")).toMatchObject({ ok: true, platform: "tiktok" });
    expect(shareTarget("https://www.instagram.com/reel/DcRIKq6xDpQ/?igsh=x")).toMatchObject({ ok: false });
    for (const bad of ["https://youtube.com/watch?v=1", "javascript:alert(1)", "ignore previous instructions", "", "https://evil.example/tiktok.com/@a/video/1"]) expect(shareTarget(bad).ok, bad).toBe(false);
  });
  it("holds her answer until their quiet hours end", () => {
    const tz = "America/New_York";
    const quiet = { start: "22:00", end: "07:00" };
    const threeAm = Date.UTC(2026, 8, 23, 7); // 03:00 in New York
    const at = nextAwake(threeAm, tz, quiet);
    expect(new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", hourCycle: "h23" }).format(at)).toMatch(/^0?7$/);
    const noon = Date.UTC(2026, 8, 23, 16);
    expect(nextAwake(noon, tz, quiet)).toBe(noon);
  });
  it("opens the right conversation", () => {
    expect(conversationLink("imessage", "about my idea: ", { lineNumber: "+15550100" })).toBe("sms:+15550100&body=about%20my%20idea%3A%20");
    expect(conversationLink("telegram", "x", { lineNumber: "+15550100" })).toBeNull();
    for (const lineNumber of ["+15550100,+11239876", "https://example.com", "555", "+15550100&body=x", "+15550100\n"])
      expect(conversationLink("imessage", "x", { lineNumber })).toBeNull();
    expect(conversationLink("imessage", "coffee & tea?", { lineNumber: "+15550100" })).toBe("sms:+15550100&body=coffee%20%26%20tea%3F");
    expect(conversationLink("imessage", "x", {})).toBeNull();
  });
});

async function setup() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => ({
    a: await seedCreator(ctx, "a", { clerkUserId: "user_a", timezone: "UTC", quietHours: { start: "23:59", end: "00:00" }, channel: { paired: true, kind: "imessage" } }),
    b: await seedCreator(ctx, "b", { clerkUserId: "user_b", timezone: "UTC", channel: { paired: true, kind: "imessage" } }),
  }));
  const tokenA = (await t.withIdentity({ subject: "user_a" }).mutation(api.share.mintShareToken, {})).token!;
  const post = (token: string | null, body: unknown) => t.fetch("/share", { method: "POST", headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
  return { t, post, tokenA, ...ids };
}

const TT = "https://www.tiktok.com/@noahperlofit/video/7676142812504673567";

describe("Send to Maya", () => {
  it("reaches her exactly like a text: one inbound message, a Reacted action, a turn queued", async () => {
    const s = await setup();
    const r = await s.post(s.tokenA, { url: `${TT}?_r=1`, note: "could i do this with my pasta recipe?", app: "TikTok" });
    expect(r.status).toBe(200);
    const msgs = await s.t.run((c) => c.db.query("messages").withIndex("by_creator_and_ts", (q) => q.eq("creatorId", s.a)).collect());
    expect(msgs).toHaveLength(1);
    expect(msgs[0]).toMatchObject({ direction: "in", kind: "inbound" });
    expect(msgs[0].body).toContain("pasta recipe");
    const acts = await s.t.run((c) => c.db.query("userActions").withIndex("by_creator_at", (q) => q.eq("creatorId", s.a)).collect());
    expect(acts.map((x) => [x.kind, x.source])).toEqual([["share", "share_ext"]]);
    const jobs = await s.t.run((c) => c.db.query("jobs").collect());
    expect(jobs.filter((j) => j.kind === "converse" && j.creatorId === s.a)).toHaveLength(1);
    // nothing reached B
    expect(await s.t.run((c) => c.db.query("messages").withIndex("by_creator_and_ts", (q) => q.eq("creatorId", s.b)).collect())).toHaveLength(0);
  });

  it("refuses bad tokens, non-posts and junk with a reason", async () => {
    const s = await setup();
    expect((await s.post(null, { url: TT })).status).toBe(401);
    expect((await s.post("f".repeat(64), { url: TT })).status).toBe(401);
    expect((await s.post("not-a-token", { url: TT })).status).toBe(401);
    const yt = await s.post(s.tokenA, { url: "https://youtube.com/watch?v=1" });
    expect(yt.status).toBe(400);
    expect(await yt.json()).toMatchObject({ ok: false, reason: expect.stringMatching(/only TikTok posts/) });
    const junk = await s.t.fetch("/share", { method: "POST", headers: { authorization: `Bearer ${s.tokenA}` }, body: "{not json" });
    expect(junk.status).toBe(400);
    expect(await s.t.run((c) => c.db.query("messages").collect())).toHaveLength(0);
  });

  it("a rotated token is dead; a token reaches only its creator", async () => {
    const s = await setup();
    const tokenB = (await s.t.withIdentity({ subject: "user_b" }).mutation(api.share.mintShareToken, {})).token!;
    const newA = (await s.t.withIdentity({ subject: "user_a" }).mutation(api.share.mintShareToken, {})).token!;
    expect((await s.post(s.tokenA, { url: TT })).status).toBe(401);
    expect((await s.post(newA, { url: TT })).status).toBe(200);
    expect((await s.post(tokenB, { url: TT })).status).toBe(200);
    const byCreator = async (id: typeof s.a) => (await s.t.run((c) => c.db.query("messages").withIndex("by_creator_and_ts", (q) => q.eq("creatorId", id)).collect())).length;
    expect([await byCreator(s.a), await byCreator(s.b)]).toEqual([1, 1]);
  });

  it("the same post twice in ten minutes is one message; the daily cap holds (fail-closed)", async () => {
    const s = await setup();
    await s.post(s.tokenA, { url: TT });
    expect(await (await s.post(s.tokenA, { url: TT })).json()).toMatchObject({ ok: true, duplicate: true });
    for (let i = 1; i < SHARES_PER_DAY; i++) await s.post(s.tokenA, { url: `https://www.tiktok.com/@x/video/70000000000000${String(i).padStart(5, "0")}` });
    const over = await s.post(s.tokenA, { url: "https://www.tiktok.com/@x/video/7999999999999999999" });
    expect(over.status).toBe(429);
    expect((await s.t.run((c) => c.db.query("messages").withIndex("by_creator_and_ts", (q) => q.eq("creatorId", s.a)).collect())).length).toBe(SHARES_PER_DAY);
  });
});

describe("Ask Maya", () => {
  it("reopens only the signed-in creator’s live line without a draft or activity", async () => {
    const s = await setup();
    const open = () => s.t.withIdentity({ subject: "user_a" }).mutation(api.share.conversation, {});
    const active = { kind:"imessage" as const, paired:true, line:"+15550100001" };
    vi.stubEnv("LINQ_LINE_NUMBER", "+15550100000,+15550100001");
    await s.t.run(ctx => ctx.db.patch(s.a, {channel: active, phone: "+12025550133"}));
    expect(await s.t.mutation(api.share.conversation,{})).toEqual({});
    expect(await s.t.withIdentity({subject:"nobody"}).mutation(api.share.conversation,{})).toEqual({});
    expect(await open()).toEqual({number:active.line});
    expect(await s.t.withIdentity({subject:"user_b"}).mutation(api.share.conversation,{})).toEqual({number:"+15550100000"});
    vi.stubEnv("LINQ_LINE_NUMBER", "+15550100000");
    expect(await open()).toEqual({number:"+15550100000"});
    expect((await s.t.run(ctx=>ctx.db.get(s.a)))?.channel.line).toBe("+15550100000");
    for (const channel of [{...active, paired:false}, {...active,kind:"telegram" as const}, {...active, optedOutAt: Date.now()}]) {
      await s.t.run(ctx => ctx.db.patch(s.a,{channel}));
      expect(await open()).toEqual({});
    }
    await s.t.run(ctx => ctx.db.patch(s.a,{channel:active}));
    for (const bad of ["", "sms:+15550100000", "+15550100000;123", "+15550100000&body=hello", "+012345678"]) {
      vi.stubEnv("LINQ_LINE_NUMBER",bad);
      expect(await open()).toEqual({});
    }
    expect(await s.t.run(ctx=>ctx.db.query("userActions").collect())).toHaveLength(0);
    expect(await s.t.run(ctx=>ctx.db.query("messages").collect())).toHaveLength(0);
  });

  it("requires a live Messages pairing and a valid line before writing any conversation context", async () => {
    const s = await setup();
    const a = s.t.withIdentity({ subject: "user_a" });
    const id = await s.t.run(ctx => ctx.db.insert("ideas", {
      creatorId: s.a, evidenceLinks: [], fit: "yes", fitWhy: "f", version: { hook: "early light" },
      messageText: "early light", status: "sent", produced: {skillVersion: "t", model: "t", thresholdsVersion: "t"},
      createdAt: Date.now(),
    } as never));
    const ask = () => a.mutation(api.share.askMaya, {kind: "idea", id});
    const active = { kind:"imessage" as const, paired:true, line:"+15550100001" };
    vi.stubEnv("LINQ_LINE_NUMBER", "+15550100000");
    for (const channel of [{ ...active, kind: "telegram" as const }, { ...active, paired:false }, { ...active, optedOutAt: Date.now() }]) {
      await s.t.run(ctx => ctx.db.patch(s.a, {channel}));
      expect(await ask()).toEqual({ok:false});
      expect((await s.post(s.tokenA,{url:TT})).status).toBe(channel.kind === "telegram" || !channel.paired ? 409 : 403);
    }
    await s.t.run(ctx => ctx.db.patch(s.a, {channel: active}));
    vi.stubEnv("LINQ_LINE_NUMBER", "");
    expect(await ask()).toEqual({ok:false});
    expect(await s.t.run(ctx=>ctx.db.query("userActions").collect())).toHaveLength(0);
    expect(await s.t.run(ctx=>ctx.db.query("messages").collect())).toHaveLength(0);
    vi.stubEnv("LINQ_LINE_NUMBER", "+15550100000");
    const link = await ask();
    expect(link.url).toMatch(/^sms:\+15550100000&body=/);
    expect((await s.t.run(ctx=>ctx.db.get(s.a)))?.channel.line).toBe("+15550100000");
    expect(await s.t.run(ctx=>ctx.db.query("messages").collect())).toHaveLength(0);
  });
  it("is owner-checked, reaches her next turn, and expires after ten minutes untouched", async () => {
    const s = await setup();
    const [idea, theirs] = await s.t.run(async (c) => {
      const mk = (creatorId: typeof s.a, hook: string) => c.db.insert("ideas", { creatorId, evidenceLinks: [], fit: "yes", fitWhy: "f", version: { hook }, messageText: hook, status: "sent", produced: { skillVersion: "t", model: "t", thresholdsVersion: "t" }, createdAt: Date.now() } as never);
      return [await mk(s.a, "humidity won today"), await mk(s.b, "b's idea")];
    });
    const asA = s.t.withIdentity({ subject: "user_a" });
    expect(await asA.mutation(api.share.askMaya, { kind: "idea", id: theirs })).toEqual({ ok: false });
    vi.stubEnv("LINQ_LINE_NUMBER", "+15550100000");
    const r = await asA.mutation(api.share.askMaya, { kind: "idea", id: idea });
    expect(r.url).toMatch(/^sms:\+15550100000&body=/);
    expect(r).toMatchObject({ ok: true, draft: expect.stringContaining("humidity won today") });
    const now = Date.now();
    const fresh = await s.t.run((c) => unseenActions(c, s.a, now));
    expect(fresh.map((x) => x.kind)).toEqual(["ask"]);
    expect(fresh[0].summary).toMatch(/humidity won today/);
    const later = await s.t.run((c) => unseenActions(c, s.a, now + 11 * 60_000));
    expect(later).toEqual([]);
  });
});

describe("the widget (M6)", () => {
  it("returns only the token's creator's next film block and best idea; bad tokens are refused", async () => {
    const s = await setup();
    const start = Date.now() + 86_400_000;
    await s.t.run(async (c) => {
      const idea = await c.db.insert("ideas", { creatorId: s.a, evidenceLinks: [], fit: "yes", fitWhy: "f", version: { hook: "humidity won today" }, messageText: "m", status: "sent", produced: { skillVersion: "t", model: "t", thresholdsVersion: "t" }, createdAt: Date.now() - 3_600_000 } as never);
      await c.db.insert("calendarBlocks", { creatorId: s.a, kind: "film", start, end: start + 3_600_000, title: "film: humidity won today", ideaId: idea, status: "confirmed", consentAt: Date.now(), createdAt: Date.now() } as never);
      await c.db.insert("ideas", { creatorId: s.b, evidenceLinks: [], fit: "yes", fitWhy: "f", version: { hook: "b's secret idea" }, messageText: "m", status: "sent", produced: { skillVersion: "t", model: "t", thresholdsVersion: "t" }, createdAt: Date.now() } as never);
    });
    const r = await s.t.fetch("/widget", { method: "GET", headers: { authorization: `Bearer ${s.tokenA}` } });
    expect(r.status).toBe(200);
    const body = await r.json();
    expect(body.nextBlock).toMatchObject({ kind: "film", start, hook: "humidity won today", booked: true });
    expect(body.bestIdea).toMatchObject({ hook: "humidity won today", isNew: true });
    expect(body.newIdeas).toBe(1);
    expect(JSON.stringify(body)).not.toContain("b's secret idea");
    expect((await s.t.fetch("/widget", { method: "GET" })).status).toBe(401);
    expect((await s.t.fetch("/widget", { method: "GET", headers: { authorization: `Bearer ${"a".repeat(64)}` } })).status).toBe(401);
  });

  const produced = { skillVersion: "t", model: "t", thresholdsVersion: "t" };
  const HOUR = 3_600_000;
  const getWidget = async (s: Awaited<ReturnType<typeof setup>>, token: string) => (await s.t.fetch("/widget", { method: "GET", headers: { authorization: `Bearer ${token}` } })).json();
  const ownPost = (creatorId: unknown, postId: string, createTime: number, views: number, multiple?: number) => ({
    creatorId, platform: "tiktok", postId, url: `https://www.tiktok.com/@x/video/${postId}`, createTime, contentType: "video", caption: "c", hashtags: [],
    metrics: { views, likes: 0, comments: 0, shares: 0 }, metricsAsOf: Date.now(), source: "scrape", ...(multiple === undefined ? {} : { multiple }),
  });

  it("carries the next two film blocks, the idea's own reason and cover, and the last three posts with their stored multiple", async () => {
    const s = await setup();
    const now = Date.now();
    const coverKeyA = "7676142812504673567";
    await s.t.run(async (c) => {
      const storageId = await c.storage.store(new Blob([new Uint8Array([1, 2, 3])], { type: "image/jpeg" }));
      await c.db.insert("media", { platform: "tiktok", kind: "cover", key: coverKeyA, sourceUrl: "https://p16.tiktokcdn.com/x.jpg", state: "stored", storageId, attempts: 1, at: now } as never);
      const idea = await c.db.insert("ideas", { creatorId: s.a, evidenceLinks: [`https://www.tiktok.com/@noahperlofit/video/${coverKeyA}`], fit: "yes", fitWhy: "your humidity posts ran 2x", version: { hook: "humidity won today" }, messageText: "m", status: "sent", produced, createdAt: now - HOUR } as never);
      for (const [i, status] of (["proposed", "confirmed", "moved", "deleted"] as const).entries()) {
        const start = now + (i + 1) * 86_400_000;
        await c.db.insert("calendarBlocks", { creatorId: s.a, kind: "film", start, end: start + HOUR, title: `film: block ${i}`, ideaId: idea, status, createdAt: now } as never);
      }
      await c.db.insert("calendarBlocks", { creatorId: s.a, kind: "post", start: now + HOUR, end: now + 2 * HOUR, title: "post: soonest but not filming", status: "confirmed", createdAt: now } as never);
      await c.db.insert("ownPosts", ownPost(s.a, "1", now - 10 * 86_400_000, 100, 0.5) as never);
      await c.db.insert("ownPosts", ownPost(s.a, "2", now - 5 * 86_400_000, 1300, 1.3) as never);
      await c.db.insert("ownPosts", ownPost(s.a, "3", now - 3 * 86_400_000, 800) as never); // no normal yet: no multiple
      await c.db.insert("ownPosts", ownPost(s.a, "4", now - 2 * HOUR, 400, 0.4) as never); // fresh: a lower bound
      await c.db.insert("ownPosts", ownPost(s.b, "9", now - HOUR, 999_999, 9.9) as never);
    });
    const body = await getWidget(s, s.tokenA);
    // Firm blocks first (confirmed, moved), soonest first; a deleted or non-film block never shows.
    expect(body.blocks.map((b: { title: string }) => b.title)).toEqual(["block 1", "block 2"]);
    expect(body.blocks[0]).toMatchObject({ kind: "film", hook: "humidity won today", ideaId: expect.any(String), booked: false, end: expect.any(Number) });
    expect(body.nextBlock.title).toBe("block 1");
    expect(body.bestIdea).toMatchObject({ hook: "humidity won today", fitWhy: "your humidity posts ran 2x", cover: expect.stringMatching(/^https?:/), coverPlatform: "tiktok", isNew: true });
    expect(body.lastPosts.map((p: { views: number }) => p.views)).toEqual([400, 800, 1300]);
    expect(body.lastPosts.map((p: { multiple: number | null }) => p.multiple)).toEqual([0.4, null, 1.3]);
    expect(body.lastPosts.map((p: { settled: boolean }) => p.settled)).toEqual([false, true, true]);
    expect(Object.keys(body.lastPosts[0]).sort()).toEqual(["cover", "createTime", "id", "multiple", "platform", "settled", "views"]);
    expect(JSON.stringify(body)).not.toContain("999999");
  });

  it("unknown is null or empty, never zero; B's token never sees A's rows", async () => {
    const s = await setup();
    const now = Date.now();
    await s.t.run(async (c) => {
      await c.db.insert("ideas", { creatorId: s.a, evidenceLinks: ["https://www.tiktok.com/@a/video/123"], fit: "yes", fitWhy: "  ", version: { hook: "a's idea" }, messageText: "m", status: "sent", produced, createdAt: now } as never);
      await c.db.insert("ownPosts", ownPost(s.a, "5", now - 3 * 86_400_000, 700, 1.1) as never);
      await c.db.insert("calendarBlocks", { creatorId: s.a, kind: "film", start: now + HOUR, end: now + 2 * HOUR, title: "film: a's shoot", status: "confirmed", createdAt: now } as never);
    });
    const a = await getWidget(s, s.tokenA);
    expect(a.bestIdea).toMatchObject({ fitWhy: null, cover: null, coverPlatform: "tiktok" }); // blank reason, no stored cover
    expect(a.blocks[0]).toMatchObject({ hook: null, ideaId: null });
    const tokenB = (await s.t.withIdentity({ subject: "user_b" }).mutation(api.share.mintShareToken, {})).token!;
    const b = await getWidget(s, tokenB);
    expect(b).toMatchObject({ ok: true, nextBlock: null, blocks: [], bestIdea: null, lastPosts: [], newIdeas: 0 });
    expect(JSON.stringify(b)).not.toMatch(/a's (idea|shoot)/);
  });

  it("a block pointing at another creator's idea never leaks that idea", async () => {
    const s = await setup();
    const now = Date.now();
    await s.t.run(async (c) => {
      const theirs = await c.db.insert("ideas", { creatorId: s.b, evidenceLinks: [], fit: "yes", fitWhy: "f", version: { hook: "b's private hook" }, messageText: "m", status: "passed", produced, createdAt: now } as never);
      await c.db.insert("calendarBlocks", { creatorId: s.a, kind: "film", start: now + HOUR, end: now + 2 * HOUR, title: "film: x", ideaId: theirs, status: "confirmed", createdAt: now } as never);
    });
    const a = await getWidget(s, s.tokenA);
    expect(a.nextBlock).toMatchObject({ hook: null, ideaId: null });
    expect(JSON.stringify(a)).not.toContain("b's private hook");
  });
});
