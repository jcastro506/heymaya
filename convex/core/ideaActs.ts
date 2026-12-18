/**
 * I1: one function for every change to an idea's state, called by the app (ui.ts, taste/events)
 * AND by Maya's chat tools, so both write the same row and the same taste event (§1 rule 1:
 * everything in the app is possible in chat). The ownership check lives here, once.
 *
 * Awareness (M4): an app action is recorded in `userActions` so she can notice it. A chat action
 * isn't: she did it herself, in the conversation, and she already knows.
 */

import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { retireMootFor } from "../calendar/liveness";
import { internal } from "../_generated/api";
import { recordAction } from "./act";
import { applyEvent, featureKeys, WEIGHTS, type Affinity } from "../taste/affinities";
import { ensureSeparated, splitEvents } from "../taste/separation";
import { validSource, visiblePost } from "../taste/evidence";
import { refreshMemory } from "../agent/refreshMemory";
import { clip } from "../lib/clip";
import {observe} from "../lib/usage";

export const IDEA_ACTS = ["save", "unsave", "pass", "restore", "posted"] as const;
export type IdeaAct = (typeof IDEA_ACTS)[number];
export type Origin = "app" | "chat";

export const hookOf = (idea: Doc<"ideas">): string => (idea.version as { hook?: string } | undefined)?.hook ?? clip(idea.messageText, 60);

export async function applyIdeaAct(
  ctx: MutationCtx,
  creatorId: Id<"creators">,
  ideaId: Id<"ideas">,
  act: IdeaAct,
  opts: { origin: Origin; postUrl?: string; sourceMessageId?: Id<"messages"> },
): Promise<{ ok: boolean; reason?: string; hook?: string; changed?: boolean }> {
  const idea = (await ctx.db.get(ideaId)) as Doc<"ideas"> | null;
  // Cross-tenant: one guard for both surfaces.
  if (!idea || idea.creatorId !== creatorId) return { ok: false, reason: "not one of their ideas" };
  let creator = await ctx.db.get(creatorId);
  if (!creator || creator.plan.status === "deleting") return { ok: false, reason: "no creator" };
  if (opts.sourceMessageId) {
    const source = await ctx.db.get(opts.sourceMessageId);
    if (!validSource(creator, source) || source.ts < (idea.feedbackChangedAt ?? 0) ||
        (opts.postUrl && !sentPostLink(source.body, opts.postUrl))) return { ok: false, reason: "stale or missing request" };
    // The reply screener runs before tools. The creator explicitly acting on
    // this idea supersedes any weaker interpretation of the same text.
    const inferred = await ctx.db.query("tasteEvents").withIndex("by_creator_message", q =>
      q.eq("creatorId", creatorId).eq("messageId", source._id)).collect();
    if (inferred.some(row => row.ideaId === ideaId && ["reply_pos", "reply_neg"].includes(row.kind))) {
      await undoSignals(ctx, creator, idea, ["reply_pos", "reply_neg"], source._id);
      creator = (await ctx.db.get(creatorId))!;
    }
  }
  const hook = hookOf(idea);
  const aware = async (kind: string, verb: string) => {
    if (opts.origin === "app") await recordAction(ctx, { creatorId, kind, objectId: ideaId, summary: `${verb} your idea "${hook}"` });
  };

  if (act === "save") {
    if (idea.savedAt) return { ok: true, hook, changed: false };
    const result = await ctx.runMutation(internal.taste.events.record, { creatorId, kind: "save", ideaId, messageId: opts.sourceMessageId, direct: true });
    if (!result.ok) return { ok: false, reason: result.reason };
    await ctx.scheduler.runAfter(0, internal.agent.memory.index, { creatorId, kind: "swipe", refId: String(ideaId), text: `${(idea.version as { hook?: string } | undefined)?.hook ?? ""}\n${idea.messageText}` });
    await aware("idea.save", "saved");
    return { ok: true, hook, changed: true };
  }
  if (act === "unsave") {
    if (!idea.savedAt) return { ok: true, hook, changed: false };
    await ctx.db.patch(ideaId, { savedAt: undefined, feedbackChangedAt: Math.max(Date.now(), (idea.feedbackChangedAt ?? 0) + 1) });
    const swipes = await ctx.db.query("memories").withIndex("by_creator_ref", q =>
      q.eq("creatorId", creatorId).eq("refId", String(ideaId))).collect();
    for (const row of swipes) if (row.kind === "swipe") await ctx.db.delete(row._id);
    await undoSignals(ctx, creator, idea, ["save"]);
    await aware("idea.unsave", "unsaved");
    return { ok: true, hook, changed: true };
  }
  if (act === "pass") {
    if (idea.status === "posted") return { ok: false, reason: "already posted" };
    if (idea.status === "passed") return { ok: true, hook, changed: false };
    // Keep the taste event in this transaction. A delayed write could otherwise undo a restore.
    const result = await ctx.runMutation(internal.taste.events.record, { creatorId, kind: "notme", ideaId, messageId: opts.sourceMessageId, direct: true });
    if (!result.ok) return { ok: false, reason: result.reason };
    await retireMootFor(ctx, creatorId, ideaId);
    await aware("idea.pass", "passed on");
    return { ok: true, hook, changed: true };
  }
  if (act === "restore") {
    if (idea.status !== "passed" && idea.status !== "expired") return { ok: true, hook, changed: false };
    await ctx.db.patch(ideaId, { status: "sent", project: undefined, reaction: undefined,
      feedbackChangedAt: Math.max(Date.now(), (idea.feedbackChangedAt ?? 0) + 1) });
    await undoSignals(ctx, creator, idea, ["notme", "thumbs_down", "ignored"]);
    await aware("idea.restore", "brought back");
    return { ok: true, hook, changed: true };
  }

  // A creator can mark a project posted before any data exists and attach a
  // link later. Never turn a tentative suggestion into a confirmed link here.
  const linked = opts.postUrl ? await matchOwnPost(ctx, creator, opts.postUrl) : null;
  if (opts.postUrl && !linked) return { ok: false, reason: "I couldn't verify that exact post on your account." };
  const result = await confirmPosted(ctx, creator, idea, linked, opts.sourceMessageId);
  if (result.ok && result.changed) await aware("idea.posted", "marked as posted");
  return { ...result, hook };
}

async function undoSignals(ctx: MutationCtx, creator: Doc<"creators">, idea: Doc<"ideas">, kinds: string[], messageId?: Id<"messages">) {
  const rows = await ctx.db.query("tasteEvents").withIndex("by_creator_idea", q =>
    q.eq("creatorId", creator._id).eq("ideaId", idea._id)).collect();
  const undo = rows.filter(e => kinds.includes(e.kind) && (!messageId || e.messageId === messageId));
  if (!undo.length) return;
  const clean = await ensureSeparated(ctx, creator);
  for (const row of undo) await ctx.db.delete(row._id);
  const remaining = await ctx.db.query("tasteEvents").withIndex("by_creator", q =>
    q.eq("creatorId", creator._id)).collect();
  const { preferences } = splitEvents(remaining);
  await ctx.db.patch(clean._id, { affinities: preferences, updatedAt: Date.now() });
  // A queued profile or weekly dossier may already contain the old answer.
  // Only a repeated signal could have made it into the dossier's summary.
  const keys = new Set(undo.flatMap(e => e.features));
  if (clean.affinities.some(a => a.n >= 2 && keys.has(a.key))) {
    await refreshMemory(ctx, clean, "personal", 120_000);
  } else {
    await ctx.db.patch(clean._id, { taste: undefined, memoryEpoch: (clean.memoryEpoch ?? 0) + 1 });
  }
}

/** One creator decision, one posted vote, even on retries and late linking. */
export async function confirmPosted(
  ctx: MutationCtx, creator: Doc<"creators">, idea: Doc<"ideas">, linked: Doc<"ownPosts"> | null, sourceMessageId?: Id<"messages">,
): Promise<{ ok: boolean; reason?: string; changed?: boolean }> {
  const creatorId = creator._id;
  const ideaId = idea._id;
  const now = Date.now();
  if (creatorId !== idea.creatorId || creator.plan.status === "deleting") return { ok: false, reason: "invalid creator" };
  if (linked) {
    const existing = await ctx.db.query("ideas").withIndex("by_creator_matched", q =>
      q.eq("creatorId", creatorId).eq("matchedPostId", linked._id)).take(2);
    if (linked.creatorId !== creatorId || linked.createTime < (idea.sentAt ?? idea.createdAt) ||
        linked.createTime > now || existing.some(i => i._id !== ideaId) ||
        (idea.matchedPostId && idea.matchedPostId !== linked._id))
      return { ok: false, reason: "This link doesn’t match an available post." };
  }
  if (idea.status === "posted" && (!linked || idea.matchedPostId === linked._id))
    return { ok: true, changed: false };
  const current = await ensureSeparated(ctx, creator);
  const prior = await ctx.db.query("tasteEvents").withIndex("by_creator_idea", q =>
    q.eq("creatorId", creatorId).eq("ideaId", ideaId).eq("kind", "posted")).first();
  if (!prior && idea.status !== "posted") {
    const keys = featureKeys(idea.features);
    const weight = idea.newForYou ? WEIGHTS.posted * 2 : WEIGHTS.posted;
    await ctx.db.insert("tasteEvents", { creatorId, ideaId, messageId: sourceMessageId, kind: "posted", weight, features: keys, at: now });
    if (keys.length) await ctx.db.patch(creatorId, { affinities: applyEvent(current.affinities as Affinity[], keys, weight, now), updatedAt: now });
  }
  if (linked) {
    const suggestions = await ctx.db.query("ideas").withIndex("by_creator_suggested", q =>
      q.eq("creatorId", creatorId).eq("suggestedPostId", linked._id)).collect();
    for (const i of suggestions) {
      if (i._id !== ideaId) await ctx.db.patch(i._id, { suggestedPostId: undefined, matchConfidence: undefined });
    }
  }
  await ctx.db.patch(ideaId, {
    status: "posted", feedbackChangedAt: now, postedAt: linked?.createTime ?? idea.postedAt ?? now,
    ...(linked ? { matchedPostId: linked._id, matchConfidence: "certain", suggestedPostId: undefined } : {}),
  });
  if (idea.status !== "posted") await retireMootFor(ctx, creatorId, ideaId);
  const verified = linked && creator.ownership === "verified" && linked.platform === "tiktok" &&
    (linked.source === "zernio" || linked.source === "official" || !!linked.connected?.accountId);
  await observe(ctx.db, creatorId, [
    ...(idea.status !== "posted" ? ["posted" as const] : []),
    ...(verified ? ["linkedPost" as const] : []),
  ], now);
  return { ok: true, changed: true };
}

/** A tool can strip the tracking query, but cannot turn an ID prefix, a link
 * hidden inside another URL, or one of several links into a user decision. */
function sentPostLink(body: string, postUrl: string) {
  const links = body.match(/https?:\/\/\S+/gi);
  const path = (s: string) => s.trim().replace(/[.,!?)]+$/, "").split(/[?#]/)[0].replace(/\/$/, "");
  return links?.length === 1 && path(links[0]) === path(postUrl);
}

const TIKTOK_VIDEO = /^https:\/\/(?:www\.|m\.)?tiktok\.com\/@([\w.]+)\/video\/(\d+)\/?(?:[?#][^\s]*)?$/i;
const INSTAGRAM_POST = /^https:\/\/(?:www\.)?instagram\.com\/(?:p|reel|reels)\/([\w-]+)\/?(?:[?#][^\s]*)?$/i;

/** Match both the stored canonical URL and the full post ID. A prefix, a link
 * from another site or a URL that merely mentions the ID cannot attach. */
export async function matchOwnPost(ctx: Pick<QueryCtx, "db">, creator: Doc<"creators">, url: string): Promise<Doc<"ownPosts"> | null> {
  const tt = url.trim().match(TIKTOK_VIDEO);
  const id = tt?.[2] ?? (!creator.beta ? url.trim().match(INSTAGRAM_POST)?.[1] : undefined);
  if (!id) return null;
  const rows = await ctx.db.query("ownPosts").withIndex("by_creator_post", q =>
    q.eq("creatorId", creator._id).eq("platform", tt ? "tiktok" : "instagram").eq("postId", id)).take(2);
  if (rows.length !== 1) return null;
  if (!tt) return rows[0].url.match(INSTAGRAM_POST)?.[1] === id ? rows[0] : null;
  const post = (await visiblePost(ctx, creator))(rows[0]);
  const stored = post?.url.match(TIKTOK_VIDEO);
  return post && post.contentType === "video" && stored?.[2] === id && stored[1].toLowerCase() === tt[1].toLowerCase()
    ? post : null;
}
