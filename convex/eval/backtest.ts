/**
 * Is she genuinely good, without a thousand users? (operator, 2026-12-01) Two questions, on real creators' real
 * histories from the read cache (replay: no vendor credits):
 *
 *   1. Backtest. Hide everything a creator posted after a cutoff; shift the rest so the cutoff is "now". Maya forms
 *      her view from those posts only (the real dossier synthesis) and writes the ideas she'd give (the real
 *      first-plan skill). Then: do her ideas point at what that creator actually posted next, and at what worked?
 *   2. Against a plain chatbot. The same posts, the prompt anyone would type ("here are my TikToks, give me ideas"),
 *      the same model. A judge (two model families, both orders) says which set a seasoned strategist would
 *      have this creator film. If she doesn't clearly win, the product's edge isn't where we think it is.
 *
 * Limits, said plainly: she normally watches videos and reads transcripts; here she has captions and numbers only,
 * so this understates her. The judge is a model, not a person. The outcome check matches ideas to posts by
 * meaning, strictly; a creator's next posts are one future, not the only good one.
 *
 *   npx convex run eval/backtest:start '{"limit":30}'
 *   npx convex run eval/backtest:report '{"runId":"bt-..."}'
 */
import { v } from "convex/values";
import { internalAction, internalQuery } from "../_generated/server";
import { internalMutation } from "../lib/functions";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { callModel } from "../core/llm";
import { REGISTRY } from "../agent/registry";
import { armReplay, cacheKeyFor } from "./replay";
import { tiktok } from "../integrations/scrapeCreators/platforms/tiktok";

const D = 86_400_000;
/** Backtests use public accounts only: a tester's account is never a subject (testers are small). */
export const PUBLIC_MIN_FOLLOWERS = 20_000;

export interface BtPost { postId: string; url: string; caption: string; at: number; views: number; likes: number; comments: number; shares: number; saves: number | null }

/** Pure: a cached account.posts page as posts, times in ms. */
export function postsOf(value: unknown): BtPost[] {
  const rows = (Array.isArray(value) ? value : []) as Array<{ postId?: string; url?: string | null; caption?: string | null; postedAt?: number | null; mediaType?: string; metrics?: { viewCount?: number | null; likeCount?: number | null; commentCount?: number | null; shareCount?: number | null; saveCount?: number | null } }>;
  return rows
    .filter((r) => r.postId && r.postedAt && (r.metrics?.viewCount ?? 0) > 0)
    .map((r) => ({
      postId: String(r.postId), url: r.url ?? "", caption: (r.caption ?? "").slice(0, 300),
      at: (r.postedAt as number) < 1e12 ? (r.postedAt as number) * 1000 : (r.postedAt as number),
      views: r.metrics?.viewCount ?? 0, likes: r.metrics?.likeCount ?? 0, comments: r.metrics?.commentCount ?? 0, shares: r.metrics?.shareCount ?? 0, saves: r.metrics?.saveCount ?? null,
    }));
}

/** Pure: where to cut. The last ~30% (6–12 posts) is the future; at least 12 posts before it, else no cut. */
export function cutOf(posts: BtPost[]): { before: BtPost[]; after: BtPost[] } | null {
  const sorted = [...new Map(posts.map((p) => [p.postId, p])).values()].sort((a, b) => a.at - b.at);
  const k = Math.max(6, Math.min(12, Math.round(sorted.length * 0.25)));
  if (sorted.length - k < 15) return null;
  return { before: sorted.slice(0, sorted.length - k), after: sorted.slice(sorted.length - k) };
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : 0;
}

/** Pure: the future, each post with how it did against the usual before the cut. Winners: 1.5× the usual or more. */
export function futureOf(cut: { before: BtPost[]; after: BtPost[] }): Array<{ n: number; caption: string; views: number; multiple: number; winner: boolean }> {
  const usual = Math.max(1, median(cut.before.slice(-20).map((p) => p.views)));
  return cut.after.map((p, i) => { const m = Math.round((p.views / usual) * 10) / 10; return { n: i + 1, caption: p.caption, views: p.views, multiple: m, winner: m >= 1.5 }; });
}

/** Pure: their history, as anyone would paste it into a chatbot. */
export function historyText(before: BtPost[]): string {
  return before.slice(-25).map((p) => `- "${p.caption.replace(/\s+/g, " ").slice(0, 160)}" (${p.views.toLocaleString("en-US")} views)`).join("\n");
}

export const CHATBOT_PROMPT = (history: string) => `I'm a TikTok creator. Here are my recent TikToks with their views:\n${history}\n\nGive me 5 ideas for my next videos. Reply with JSON only: {"ideas":[{"hook":"...","why":"..."}]}`;

export const OUTCOME_JUDGE = `You compare a list of video ideas with the videos a TikTok creator actually posted next. For each idea, name the number of the posted video that is essentially the SAME video: the same subject AND the same kind of video (format). Be strict: the same broad niche, or a loosely related topic, is not a match. Output ONLY JSON: {"matches":[number or null, one per idea, in order]}.`;

export const PREFERENCE_JUDGE = `You are a seasoned TikTok strategist who has grown many creators. Below are a creator's recent videos with views, and two sets of ideas for what they should make next (Set A and Set B, from two different sources). Judge which set you would rather this creator film next week. Score each set from 1 to 10 on: specific (could only be for this creator, not anyone in their niche), perform (likely to do well for THIS creator given what has worked for them), filmable (they could make it this week with what they have). Output ONLY JSON: {"better":"A"|"B"|"tie","A":{"specific":n,"perform":n,"filmable":n},"B":{"specific":n,"perform":n,"filmable":n},"why":"one sentence"}.`;

function jsonOf(raw: string): Record<string, unknown> | null {
  try { return JSON.parse(raw.match(/\{[\s\S]*\}/)?.[0] ?? "") as Record<string, unknown>; } catch { return null; }
}

const key = (runId: string, i?: number) => (i === undefined ? `backtest:${runId}` : `backtest:${runId}:${String(i).padStart(2, "0")}`);

export const write = internalMutation({
  args: { k: v.string(), value: v.string() },
  handler: async (ctx, a): Promise<null> => {
    const row = await ctx.db.query("syncState").withIndex("by_key", (q) => q.eq("key", a.k)).first();
    if (row) await ctx.db.patch(row._id, { value: a.value, updatedAt: Date.now() });
    else await ctx.db.insert("syncState", { key: a.k, value: a.value, updatedAt: Date.now() });
    return null;
  },
});

export const cachedPosts = internalQuery({
  args: { handle: v.string() },
  handler: async (ctx, a): Promise<unknown[]> => {
    const hist = await ctx.db.query("syncState").withIndex("by_key", (q) => q.eq("key", `backtest:history:${a.handle}`)).first();
    if (hist) return JSON.parse(hist.value) as unknown[];
    const out: unknown[] = [];
    for (const sort of ["popular", "latest"]) {
      const row = (await ctx.db.query("readCache").withIndex("by_key", (q) => q.eq("kind", "account.posts").eq("key", cacheKeyFor("account.posts", { platform: "tiktok", handle: a.handle, sort, slot: "onboarding" }))).first()) as Doc<"readCache"> | null;
      if (Array.isArray(row?.value)) out.push(...(row!.value as unknown[]));
    }
    return out;
  },
});

/** A creator for one backtest: their posts up to the cut, shifted so the cut is now. Replay is armed with it, so no read can reach a vendor. */
export const seed = internalMutation({
  args: { runId: v.string(), i: v.number(), handle: v.string(), posts: v.any(), shift: v.number() },
  handler: async (ctx, a): Promise<Id<"creators">> => {
    const now = Date.now();
    const id = await ctx.db.insert("creators", {
      clerkUserId: `eval-run:${a.runId}:${a.i}`, email: `${a.runId}-${a.i}@eval.invalid`, handles: { tiktok: `bt_${a.runId.slice(-6)}_${a.i}` }, ownership: "unverified",
      timezone: "America/New_York", quietHours: { start: "22:00", end: "07:00" }, tone: "friend", mode: "full",
      dossierVersion: 0, notes: [], affinities: [], experiments: [], channel: { paired: false, kind: "imessage" }, plan: { status: "comped", founding: true }, createdAt: now,
    } as never);
    const armed = await armReplay(ctx, [id], a.runId, 2 * 3_600_000);
    if (!armed.ok) throw new Error(`replay refused: ${armed.reason}`);
    for (const p of a.posts as BtPost[]) {
      await ctx.db.insert("ownPosts", {
        creatorId: id, platform: "tiktok", postId: `bt${p.postId}`, url: p.url, createTime: p.at + a.shift, contentType: "video", caption: p.caption,
        hashtags: Array.from(p.caption.matchAll(/#([\p{L}\p{N}_]+)/gu)).map((m) => m[1].toLowerCase()),
        metrics: { views: p.views, likes: p.likes, comments: p.comments, shares: p.shares, ...(p.saves !== null ? { saves: p.saves } : {}) }, metricsAsOf: now, source: "scrape",
      } as never);
    }
    return id;
  },
});

export const ideasOf = internalQuery({
  args: { creatorId: v.id("creators") },
  handler: async (ctx, a): Promise<Array<{ hook: string; why: string }>> =>
    ((await ctx.db.query("ideas").withIndex("by_creator", (q) => q.eq("creatorId", a.creatorId)).collect()) as Doc<"ideas">[])
      .map((i) => ({ hook: String((i.version as { hook?: string } | undefined)?.hook ?? i.messageText), why: String((i.version as { why?: string } | undefined)?.why ?? i.fitWhy ?? "") })),
});

/** One creator, start to verdict. Its result lands under backtest:<run>:<i>. */
export const one = internalAction({
  args: { runId: v.string(), i: v.number(), handle: v.string() },
  handler: async (ctx, a): Promise<null> => {
    const save = (r: Record<string, unknown>) => ctx.runMutation(internal.eval.backtest.write, { k: key(a.runId, a.i), value: JSON.stringify({ handle: a.handle, ...r }) });
    try {
      const cut = cutOf(postsOf(await ctx.runQuery(internal.eval.backtest.cachedPosts, { handle: a.handle })));
      if (!cut) { await save({ skipped: "too few posts to cut" }); return null; }
      const shift = Date.now() - (cut.after[0].at - 1);
      const creatorId = await ctx.runMutation(internal.eval.backtest.seed, { runId: a.runId, i: a.i, handle: a.handle, posts: cut.before, shift });
      await ctx.runMutation(internal.onboarding.ingest.computeMultiples, { creatorId });
      const synth = await ctx.runAction(internal.onboarding.ingest.synthesize, { creatorId, reason: "onboarding" });
      if (!synth.ok) { await save({ skipped: `her read failed: ${synth.reason}` }); return null; }
      await ctx.runAction(internal.calendar.firstIdeas.seed, { creatorId, n: 5 });
      const maya = (await ctx.runQuery(internal.eval.backtest.ideasOf, { creatorId })).slice(0, 5);
      // The chatbot: the same model as her writer, so the difference is what she knows and how she's told to think.
      const spec = REGISTRY.writer;
      const history = historyText(cut.before);
      const bot = await callModel(ctx, { creatorId, purpose: "backtest_chatbot", model: spec.primary, temperature: 0.7, maxTokens: 900, apiKey: process.env.OPENROUTER_API_KEY ?? "", messages: [{ role: "user", content: CHATBOT_PROMPT(history) }] });
      const chatbot = ((jsonOf(bot.ok ? bot.content : "")?.ideas as Array<{ hook?: string; why?: string }> | undefined) ?? []).slice(0, 5).map((x) => ({ hook: String(x.hook ?? ""), why: String(x.why ?? "") })).filter((x) => x.hook);
      if (maya.length === 0 || chatbot.length === 0) { await save({ skipped: `no ideas (maya ${maya.length}, chatbot ${chatbot.length})` }); return null; }
      const future = futureOf(cut);
      const judges = [REGISTRY.critic.primary, REGISTRY.critic.fallback];
      // 1. Outcome: which of their real next posts each idea is.
      const outcome = async (ideas: Array<{ hook: string }>) => {
        const r = await callModel(ctx, { creatorId, purpose: "backtest_outcome", model: judges[0], temperature: 0, maxTokens: 400, apiKey: process.env.OPENROUTER_API_KEY ?? "", messages: [{ role: "system", content: OUTCOME_JUDGE }, { role: "user", content: `Ideas:\n${ideas.map((x, k) => `${k + 1}. ${x.hook}`).join("\n")}\n\nWhat they actually posted next:\n${future.map((f) => `${f.n}. "${f.caption.replace(/\s+/g, " ").slice(0, 160)}" (${f.multiple}× their usual)`).join("\n")}` }] });
        const m = ((jsonOf(r.ok ? r.content : "")?.matches as Array<number | null> | undefined) ?? []).slice(0, ideas.length);
        const hit = m.filter((x) => typeof x === "number" && future[x - 1]);
        return { matched: hit.length, matchedWinners: hit.filter((x) => future[(x as number) - 1].winner).length, ideas: ideas.length };
      };
      // 2. Blind preference: both orders, two judge families.
      const prefs: Array<{ judge: string; mayaWas: "A" | "B"; better: string; maya: Record<string, number>; chatbot: Record<string, number>; why: string }> = [];
      const fmt = (ideas: Array<{ hook: string; why: string }>) => ideas.map((x, k) => `${k + 1}. ${x.hook}${x.why ? ` (${x.why})` : ""}`).join("\n");
      for (const model of judges) for (const mayaWas of ["A", "B"] as const) {
        const [A, B] = mayaWas === "A" ? [maya, chatbot] : [chatbot, maya];
        const r = await callModel(ctx, { creatorId, purpose: "backtest_preference", model, temperature: 0, maxTokens: 500, apiKey: process.env.OPENROUTER_API_KEY ?? "", messages: [{ role: "system", content: PREFERENCE_JUDGE }, { role: "user", content: `Their recent videos:\n${history}\n\nSet A:\n${fmt(A)}\n\nSet B:\n${fmt(B)}` }] });
        const j = jsonOf(r.ok ? r.content : "");
        if (!j) continue;
        const better = String(j.better ?? "tie");
        prefs.push({ judge: model, mayaWas, better: better === "tie" ? "tie" : better === mayaWas ? "maya" : "chatbot", maya: (j[mayaWas] ?? {}) as Record<string, number>, chatbot: (j[mayaWas === "A" ? "B" : "A"] ?? {}) as Record<string, number>, why: String(j.why ?? "").slice(0, 240) });
      }
      await save({ posts: { before: cut.before.length, after: cut.after.length, winners: future.filter((f) => f.winner).length }, maya, chatbot, outcome: { maya: await outcome(maya), chatbot: await outcome(chatbot) }, prefs, future: future.map((f) => ({ caption: f.caption.slice(0, 100), multiple: f.multiple })) });
    } catch (e) {
      await save({ skipped: `error: ${e instanceof Error ? e.message.slice(0, 200) : String(e)}` });
    }
    return null;
  },
});

export const start = internalAction({
  args: { limit: v.optional(v.number()), handles: v.optional(v.array(v.string())) },
  handler: async (ctx, a): Promise<{ runId: string; creators: number }> => {
    const runId = `bt-${Date.now().toString(36)}`;
    // Public accounts only (20K+ followers): never a tester's account, whatever the cache holds.
    const handles = a.handles?.length ? a.handles : [...new Set((await ctx.runQuery(internal.eval.replay.candidates, { limit: 200 })).filter((c) => c.platform === "tiktok" && (c.followers ?? 0) >= PUBLIC_MIN_FOLLOWERS).map((c) => c.handle))];
    const picked = handles.slice(0, Math.max(1, Math.min(40, a.limit ?? 30)));
    await ctx.runMutation(internal.eval.backtest.write, { k: key(runId), value: JSON.stringify({ startedAt: Date.now(), handles: picked }) });
    // Spaced, so the writer and judges aren't hit thirty at once.
    for (const [i, handle] of picked.entries()) await ctx.scheduler.runAfter(i * 20_000, internal.eval.backtest.one, { runId, i, handle });
    return { runId, creators: picked.length };
  },
});

/**
 * Their longer history, fetched once and kept (the read cache holds one page, ~10 posts: too few to cut). One
 * ScrapeCreators credit a page; `pages` bounds it. Stored as posts only, no raw payloads.
 */
export const fetchHistory = internalAction({
  args: { handles: v.array(v.string()), pages: v.optional(v.number()) },
  handler: async (ctx, a): Promise<Array<{ handle: string; posts: number; pages: number; error?: string }>> => {
    if (!process.env.ENVIRONMENT_NAME || /prod/i.test(process.env.ENVIRONMENT_NAME)) throw new Error("dev only");
    const out: Array<{ handle: string; posts: number; pages: number; error?: string }> = [];
    for (const handle of a.handles) {
      const all: Array<Record<string, unknown>> = [];
      let cursor: string | null = null, pages = 0;
      try {
        do {
          const page = await tiktok.postsPage(handle, cursor);
          pages++;
          await ctx.runMutation(internal.core.costs.record, { vendor: "scrapecreators", resource: "/v3/tiktok/profile/videos", purpose: "backtest_history", costUsd: 0.002, costSource: "tier_table" });
          for (const p of page.posts as Array<{ postId?: string; url?: string | null; caption?: string | null; postedAt?: number | null; metrics?: unknown; mediaType?: string }>) all.push({ postId: p.postId, url: p.url, caption: p.caption, postedAt: p.postedAt, metrics: p.metrics, mediaType: p.mediaType });
          cursor = page.hasMore ? page.nextCursor : null;
        } while (cursor && pages < Math.max(1, Math.min(10, a.pages ?? 6)));
        await ctx.runMutation(internal.eval.backtest.write, { k: `backtest:history:${handle}`, value: JSON.stringify(all) });
        out.push({ handle, posts: all.length, pages });
      } catch (e) {
        out.push({ handle, posts: all.length, pages, error: e instanceof Error ? e.message.slice(0, 120) : String(e) });
      }
    }
    return out;
  },
});

/** The verdict across creators: outcome hits and blind preference, Maya against the chatbot. */
export const report = internalQuery({
  args: { runId: v.string() },
  handler: async (ctx, a) => {
    const rows = (await ctx.db.query("syncState").withIndex("by_key", (q) => q.gte("key", `${key(a.runId)}:`).lt("key", `${key(a.runId)}:~`)).collect()) as Doc<"syncState">[];
    const all = rows.map((r) => JSON.parse(r.value) as Record<string, unknown>);
    const done = all.filter((r) => !r.skipped) as Array<{ handle: string; outcome: { maya: { matched: number; matchedWinners: number; ideas: number }; chatbot: { matched: number; matchedWinners: number; ideas: number } }; prefs: Array<{ better: string; maya: Record<string, number>; chatbot: Record<string, number> }>; posts: { winners: number } }>;
    const sum = (f: (r: (typeof done)[number]) => number) => done.reduce((s, r) => s + f(r), 0);
    const prefs = done.flatMap((r) => r.prefs);
    const avg = (who: "maya" | "chatbot", k: string) => { const xs = prefs.map((p) => Number(p[who]?.[k])).filter((x) => Number.isFinite(x)); return xs.length ? Math.round((xs.reduce((s, x) => s + x, 0) / xs.length) * 10) / 10 : null; };
    return {
      creators: all.length, judged: done.length,
      skipped: all.filter((r) => r.skipped).map((r) => `${String(r.handle)}: ${String(r.skipped)}`),
      outcome: {
        maya: { ideas: sum((r) => r.outcome.maya.ideas), matchedTheirNextPosts: sum((r) => r.outcome.maya.matched), matchedAWinner: sum((r) => r.outcome.maya.matchedWinners) },
        chatbot: { ideas: sum((r) => r.outcome.chatbot.ideas), matchedTheirNextPosts: sum((r) => r.outcome.chatbot.matched), matchedAWinner: sum((r) => r.outcome.chatbot.matchedWinners) },
        winnersInTheFuture: sum((r) => r.posts.winners),
      },
      preference: {
        verdicts: prefs.length, maya: prefs.filter((p) => p.better === "maya").length, chatbot: prefs.filter((p) => p.better === "chatbot").length, tie: prefs.filter((p) => p.better === "tie").length,
        scores: Object.fromEntries(["specific", "perform", "filmable"].map((k) => [k, { maya: avg("maya", k), chatbot: avg("chatbot", k) }])),
      },
      perCreator: done.map((r) => ({ handle: r.handle, mayaMatched: r.outcome.maya.matched, chatbotMatched: r.outcome.chatbot.matched, mayaWon: r.prefs.filter((p) => p.better === "maya").length, chatbotWon: r.prefs.filter((p) => p.better === "chatbot").length })),
    };
  },
});

/** One creator's full record: both idea sets, the future, every judge's reason. */
export const detail = internalQuery({
  args: { runId: v.string(), i: v.number() },
  handler: async (ctx, a) => {
    const row = await ctx.db.query("syncState").withIndex("by_key", (q) => q.eq("key", key(a.runId, a.i))).first();
    return row ? JSON.parse(row.value) : null;
  },
});
