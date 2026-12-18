import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { applyEvent, type Affinity } from "./affinities";
import { refreshMemory } from "../agent/refreshMemory";

export const isOutcome = (kind: string) => kind === "outcome_win" || kind === "outcome_flop";

/** Replay the event ledger, not subtraction from rounded/decayed mixed scores. */
export function splitEvents(events: Pick<Doc<"tasteEvents">, "kind" | "features" | "weight" | "at">[]) {
  let preferences: Affinity[] = [];
  let performance: Affinity[] = [];
  for (const event of [...events].sort((a, b) => a.at - b.at)) {
    if (event.weight === 0 || event.kind === "ignored") continue;
    if (isOutcome(event.kind)) performance = applyEvent(performance, event.features, event.weight, event.at);
    else preferences = applyEvent(preferences, event.features, event.weight, event.at);
  }
  return { preferences, performance };
}

export async function separatedCreator(ctx: QueryCtx, creator: Doc<"creators">): Promise<Doc<"creators">> {
  if (creator.signalsSeparatedAt) return creator;
  const events = await ctx.db.query("tasteEvents").withIndex("by_creator", (q) => q.eq("creatorId", creator._id)).collect();
  const signals = splitEvents(events);
  return { ...creator, affinities: events.length ? signals.preferences : creator.affinities, performanceAffinities: signals.performance, taste: events.some((e) => isOutcome(e.kind)) ? undefined : creator.taste };
}

export async function ensureSeparated(ctx: MutationCtx, creator: Doc<"creators">): Promise<Doc<"creators">> {
  if (creator.signalsSeparatedAt) return creator;
  const clean = await separatedCreator(ctx, creator);
  const patch = { affinities: clean.affinities, performanceAffinities: clean.performanceAffinities ?? [], taste: clean.taste, signalsSeparatedAt: Date.now() };
  await ctx.db.patch(creator._id, patch);
  return { ...clean, ...patch };
}

/** A boost, deletion or disconnect invalidates a result in both the creator's
 * aggregate and individual idea history. Replay only the outcome ledger. A
 * creator's own saves, projects and stated preferences survive the correction.
 */
export async function retractOutcomes(
  ctx: MutationCtx, creator: Doc<"creators">, postIds: readonly Id<"ownPosts">[] | undefined,
  unlink: boolean,
): Promise<number> {
  if (postIds?.length === 0) return 0;
  const affected = new Set<Id<"ideas">>();
  const linked = (postId: Id<"ownPosts"> | undefined) => ctx.db.query("ideas").withIndex(
    "by_creator_matched", q => postId === undefined
      ? q.eq("creatorId", creator._id).gt("matchedPostId", undefined)
      : q.eq("creatorId", creator._id).eq("matchedPostId", postId),
  );
  for (const id of postIds ? new Set(postIds) : [undefined]) {
    const proposed = ctx.db.query("ideas").withIndex("by_creator_suggested", q => id === undefined
      ? q.eq("creatorId", creator._id).gt("suggestedPostId", undefined)
      : q.eq("creatorId", creator._id).eq("suggestedPostId", id));
    for await (const idea of proposed) {
      await ctx.db.patch(idea._id, { suggestedPostId: undefined, ...(idea.matchedPostId ? {} : { matchConfidence: undefined }) });
    }
    for await (const idea of linked(id)) {
      if (!idea.matchedPostId) continue;
      const post = await ctx.db.get(idea.matchedPostId);
      if (post && (post.creatorId !== creator._id || post.platform !== "tiktok")) continue;
      if (unlink && post && post.source !== "scrape" && post.source !== "zernio") continue;
      affected.add(idea._id);
      await ctx.db.patch(idea._id, {
        outcomeLearnedAt: undefined, outcomeMultiple: undefined,
        ...(unlink ? {matchedPostId: undefined, matchConfidence: undefined} : {}),
      });
    }
  }
  if (!affected.size && postIds) return 0;
  // Separate mixed legacy preferences before deleting any evidence.
  const clean = await ensureSeparated(ctx, creator);
  const retained: Doc<"tasteEvents">[] = [];
  let removed = 0;
  for (const kind of ["outcome_win", "outcome_flop"]) {
    for await (const row of ctx.db.query("tasteEvents").withIndex(
      "by_creator_kind", q => q.eq("creatorId", creator._id).eq("kind", kind),
    )) {
      let discard = !!row.ideaId && affected.has(row.ideaId);
      if (!discard && !postIds) {
        // Old ledgers can contain outcomes with deleted or untraceable sources.
        // A disconnect must not preserve those as private performance evidence.
        const idea = row.ideaId ? await ctx.db.get(row.ideaId) : null;
        const post = idea?.matchedPostId ? await ctx.db.get(idea.matchedPostId) : null;
        discard = !idea || idea.creatorId !== creator._id || !post || post.creatorId !== creator._id;
      }
      if (discard) {
        await ctx.db.delete(row._id);
        removed++;
      } else retained.push(row);
    }
  }
  if (removed || postIds === undefined) {
    await ctx.db.patch(clean._id, { performanceAffinities: splitEvents(retained).performance, updatedAt: Date.now() });
  }
  return removed;
}

/** Omit postIds when disconnecting. A delta delete supplies the exact affected
 * IDs and can safely rebuild from the rest after its transaction commits. */
export async function clearTikTokEvidence(
  ctx: MutationCtx, creatorId: Id<"creators">, postIds?: readonly Id<"ownPosts">[],
): Promise<void> {
  if (postIds?.length === 0) return;
  const creator = await ctx.db.get(creatorId);
  if (!creator || creator.plan.status === "deleting") return;
  await retractOutcomes(ctx, creator, postIds, true);
  await refreshMemory(ctx, creator, "performance", postIds ? 60_000 : null);
}
