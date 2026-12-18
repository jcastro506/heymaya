/** Evidence-linked personal history. Helpers stay inside the caller's transaction. */
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { MESSAGE_DAYS } from "../core/retention";
import { recentOrganic, visiblePost } from "../taste/evidence";
import { styleFacts } from "./voice";
import { splitEvents } from "../taste/separation";
import { refreshMemory } from "./refreshMemory";
import { forgetPartnershipEvidence } from "../partnerships/privacy";
import { clip } from "../lib/clip";

export const normalizeMemory = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

export async function recordVisible(ctx: QueryCtx, r: Doc<"personalRecords">, creatorId: Id<"creators">): Promise<boolean> {
  if (r.creatorId !== creatorId || !r.active) return false;
  for (const id of r.sourceMessageIds) {
    const m = await ctx.db.get(id);
    if (!m || m.creatorId !== creatorId || m.direction !== "in" || m.memoryExcludedAt || m.withdrawnAt ||
        m.ts < Date.now() - MESSAGE_DAYS * 86_400_000) return false;
  }
  if (r.sourcePostIds.length) {
    const creator = await ctx.db.get(creatorId);
    if (!creator || creator.plan.status === "deleting") return false;
    const visible = await visiblePost(ctx, creator);
    for (const id of r.sourcePostIds) {
      const post = visible(await ctx.db.get(id));
      if (!post || post.promotedAt !== undefined) return false;
    }
  }
  if (r.sourceNoteIds.length) {
    const c = await ctx.db.get(creatorId);
    if (!c || r.sourceNoteIds.some((id) => !c.notes.some((n) => n.id === id && !n.tombstonedAt && (!n.expiresHint || n.expiresHint > Date.now())))) return false;
  }
  return true;
}

/** Dated, deterministic snapshots. No invented visual or personality claims. */
export async function captureStyle(ctx: MutationCtx, creatorId: Id<"creators">, now = Date.now()) {
  const creator = await ctx.db.get(creatorId);
  if (!creator) return;
  const posts = await recentOrganic(ctx, creator, 200, now);
  const end = now;
  const start = now - 30 * 86_400_000;
  const sample = posts.filter((p) => p.createTime >= start && p.createTime <= end).sort((a, b) => a.createTime - b.createTime);
  if (sample.length < 5) return;
  const key = `style:${Math.floor(now / (7 * 86_400_000))}`;
  const existing = await ctx.db.query("personalRecords").withIndex("by_creator_key", (q) => q.eq("creatorId", creatorId).eq("key", key)).first();
  // One frozen snapshot per week; changes later in the week appear in the next snapshot.
  if (existing) return;
  const facts = styleFacts(sample.map((p) => p.caption), sample.map((p) => p.hashtags.length));
  const examples = [sample[0], sample[Math.floor(sample.length / 2)], sample[sample.length - 1]];
  const reads = await ctx.db.query("ownPostReads").withIndex("by_creator", (q) => q.eq("creatorId", creatorId)).order("desc").take(200);
  const text = examples.map((p) => {
    const card = reads.find((r) => r.ownPostId === p._id)?.card as { signature?: string; them?: { humor?: string } } | undefined;
    return `${new Date(p.createTime).toISOString().slice(0, 10)}: “${clip(p.caption, 120)}” [post ${p._id}]${card?.signature ? `; observed: ${card.signature.slice(0, 180)}` : ""}${card?.them?.humor ? `; humour observed: ${card.them.humor.slice(0, 120)}` : ""}`;
  }).join("\n");
  await ctx.db.insert("personalRecords", { creatorId, key, kind: "style", text, sourceMessageIds: [], sourceNoteIds: [], sourcePostIds: sample.map((p) => p._id), facts, periodStart: start, periodEnd: end, active: true, at: now });
}

export async function personalHistoryFor(ctx: QueryCtx, creatorId: Id<"creators">): Promise<string> {
  const records = await ctx.db.query("personalRecords").withIndex("by_creator", (q) => q.eq("creatorId", creatorId)).order("desc").take(80);
  const live: Doc<"personalRecords">[] = [];
  for (const record of records) {
    if (record.kind !== "style" && record.kind !== "goal" && await recordVisible(ctx, record, creatorId)) live.push(record);
    if (live.length >= 20) break;
  }
  // Goals have their own bounded read so ordinary feedback cannot push them out of context.
  const goalRows = await ctx.db.query("personalRecords").withIndex("by_creator_kind", (q) => q.eq("creatorId", creatorId).eq("kind", "goal")).order("desc").take(20);
  const goals: Doc<"personalRecords">[] = [];
  for (const row of goalRows) if (await recordVisible(ctx, row, creatorId)) goals.push(row);
  // The getting-to-know-them answers have their own section (onboarding/knowThem); not twice.
  const aboutThem = new Set(["hesitation", "origin", "boundary", "audience", "proud"]);
  const current = [...goals.slice(0, 4), ...live.filter((r) => r.kind !== "style" && r.kind !== "goal" && !aboutThem.has(r.kind)).slice(0, 8)];
  const lines: string[] = [];
  for (const r of current) {
    let state = r.kind === "goal" ? "stated aspiration, not consent or a booked action; newest explicit correction wins" : r.kind === "commitment" ? "discussed; no linked scheduled action" : r.sourcePostIds.length ? "observed in one example, tentative" : "creator's words";
    if (r.blockId) {
      const block = await ctx.db.get(r.blockId);
      // A missed block is a fact of its own: "booked for" a past date read as done (live 2026-09-09: "yep, you made it").
      if (block?.creatorId === creatorId) state = block.status === "deleted" ? "cancelled" : block.filmedAt ? "filmed (recorded)" : block.missedAt ? `did not happen (marked missed; was booked for ${new Date(block.start).toISOString().slice(0, 10)})` : block.consentAt ? (block.end < Date.now() ? `booked for ${new Date(block.start).toISOString().slice(0, 10)}; no record it was filmed` : `booked for ${new Date(block.start).toISOString()}`) : "proposed, not booked";
    }
    lines.push(`- ${new Date(r.at).toISOString().slice(0, 10)} [${r.kind}; ${state}; source ${r.sourceMessageIds.join(",")}] ${r.text}${r.reason ? ` — reason: ${r.reason}` : ""}`);
  }
  const styleRows = await ctx.db.query("personalRecords").withIndex("by_creator_kind", (q) => q.eq("creatorId", creatorId).eq("kind", "style")).order("desc").take(12);
  const styles: Doc<"personalRecords">[] = [];
  for (const row of styleRows) {
    if (!row.facts || (styles.length && (row.periodEnd ?? row.at) > (styles[0].periodStart ?? styles[0].at))) continue;
    if (await recordVisible(ctx, row, creatorId)) styles.push(row);
    if (styles.length === 2) break;
  }
  styles.sort((a, b) => a.at - b.at);
  if (styles.length) {
    const latest = styles[styles.length - 1];
    // Compare non-overlapping observation windows, not two near-identical weekly samples.
    const previous = styles.findLast((s) => (s.periodEnd ?? s.at) <= (latest.periodStart ?? latest.at));
    for (const s of previous ? [previous, latest] : [latest]) lines.push(`- Style observed ${new Date(s.periodStart ?? s.at).toISOString().slice(0, 10)} to ${new Date(s.periodEnd ?? s.at).toISOString().slice(0, 10)}: ${JSON.stringify(s.facts)}\n${s.text}`);
  }
  return lines.length ? `# Personal history and style over time\n${lines.join("\n")}\nReasons are user evidence, not a license to generalize. Effort is not dislike. Compare dated samples before claiming a change. A commitment without a linked action is not scheduled. Follow up naturally only when relevant; never claim a reminder exists without an action record.` : "";
}

/** Invalidate descendants, repeated verbatim sources, and untraceable legacy summaries.
 * Operational calendar records remain authoritative; forgetting is not cancellation.
 */
export async function forgetEvidence(ctx: MutationCtx, creator: Doc<"creators">, note: Doc<"creators">["notes"][number], scope?: { sourceMessageIds: Set<Id<"messages">>; needles: string[]; allPartnerships: boolean }) {
  const now = Date.now();
  const source = note.sourceMessageId ? await ctx.db.get(note.sourceMessageId) : null;
  const needles = [...[note.text, source?.creatorId === creator._id ? source.body : ""].map(normalizeMemory).filter((s) => s.length >= 8), ...(scope?.needles ?? []).map(normalizeMemory).filter(s => s.length >= 3)];
  const messages = await ctx.db.query("messages").withIndex("by_creator", (q) => q.eq("creatorId", creator._id)).collect();
  const excluded = new Set<Id<"messages">>();
  const replyKeys = new Set([note.sourceMessageId, ...(scope?.sourceMessageIds ?? [])].filter(Boolean).flatMap(id => [`reply:${id}`, `reply:${id}:rest`]));
  for (const m of messages) {
    const matches = m._id === note.sourceMessageId || scope?.sourceMessageIds.has(m._id) || needles.some((n) => normalizeMemory(m.body).includes(n));
    if (matches || (m.answering && (m.answering === note.sourceMessageId || scope?.sourceMessageIds.has(m.answering))) ||
        (m.dedupeKey && replyKeys.has(m.dedupeKey))) { await ctx.db.patch(m._id, { memoryExcludedAt: now }); excluded.add(m._id); }
  }
  const records = await ctx.db.query("personalRecords").withIndex("by_creator", (q) => q.eq("creatorId", creator._id)).collect();
  await forgetPartnershipEvidence(ctx, creator._id, excluded, needles, scope?.allPartnerships);
  for (const r of records) if (String(r._id)===note.id || r.sourceNoteIds.includes(note.id) || r.sourceMessageIds.some((id) => excluded.has(id)) || needles.some((n) => normalizeMemory(`${r.text} ${r.reason ?? ""}`).includes(n))) await ctx.db.patch(r._id, { active: false, invalidatedAt: now });
  const notes = creator.notes.map((n) => n.id === note.id || (n.sourceMessageId && excluded.has(n.sourceMessageId)) || needles.some((needle) => normalizeMemory(n.text).includes(needle)) ? { ...n, tombstonedAt: now } : n);
  const memories = await ctx.db.query("memories").withIndex("by_creator_ref", (q) => q.eq("creatorId", creator._id)).collect();
  for (const m of memories) if (notes.some((n) => n.id === m.refId && n.tombstonedAt) || needles.some((n) => normalizeMemory(m.text).includes(n))) await ctx.db.delete(m._id);
  const directives = await ctx.db.query("directives").withIndex("by_creator_and_active", (q) => q.eq("creatorId", creator._id).eq("active", true)).collect();
  for (const rule of directives) if ((rule.sourceMessageId && excluded.has(rule.sourceMessageId)) || needles.some((n) => normalizeMemory(rule.verbatim).includes(n))) await ctx.db.patch(rule._id, { active: false, supersededAt: now });
  const events = await ctx.db.query("tasteEvents").withIndex("by_creator", (q) => q.eq("creatorId", creator._id)).collect();
  const remaining = [];
  for (const event of events) {
    if (event.messageId && excluded.has(event.messageId)) await ctx.db.delete(event._id);
    else remaining.push(event);
  }
  const signals = splitEvents(remaining);
  // Older app builds logged the quoted correction in userActions. Remove
  // those quotes too, so a recent app action can't put it back in context.
  const recent=await ctx.db.query("userActions").withIndex("by_creator_at",q=>q.eq("creatorId",creator._id)
    .gte("at",now-14*86_400_000)).order("desc").take(200);
  for(const r of recent) if (r.kind==="correction.add" || r.kind==="rule.revoke")
    await ctx.db.patch(r._id,{summary:"updated instructions"});
  const film = creator.filmPrefs;
  const dropFilmTime = film && messages.some(m => excluded.has(m._id) && m.ts === film.at && normalizeMemory(m.body).includes(normalizeMemory(film.said)));
  await ctx.db.patch(creator._id, {
    notes, affinities: signals.preferences, performanceAffinities: signals.performance,
    ...(dropFilmTime ? { filmPrefs: undefined } : {}),
    signalsSeparatedAt: now, updatedAt: now,
  });
  await refreshMemory(ctx,creator,"personal");
}

/** Revoke an active rule and its source in the same transaction. */
export async function revokeMemoryRule(ctx: MutationCtx,c:Doc<"creators">,r:Doc<"directives">) {
  if (r.creatorId!==c._id || !r.active || c.plan.status==="deleting") return false;
  await ctx.db.patch(r._id,{active:false,supersededAt:Date.now()});
  await forgetEvidence(ctx,c,{id:String(r._id),text:r.verbatim,at:r.createdAt,kind:"fact",sourceMessageId:r.sourceMessageId});
  return true;
}
