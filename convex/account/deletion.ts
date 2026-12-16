import { clip } from "../lib/clip";
/**
 * Deletion is everything, in one procedure, in this order (plan §16.5). Triggered
 * from Settings after a typed confirmation and the offer of an export; never from a
 * single message. Freeze first, so nothing new can start; the final message before
 * the pairing goes; the rows last, by one mutation that walks every table keyed by
 * creatorId; then files. Identity (Clerk) is deleted by the web route that called
 * this, once it returns. Stripe and Zernio steps run when those rows exist.
 */

import { v } from "convex/values";
import { action, internalAction, internalQuery, query } from "../_generated/server";
import { internalMutation, mutation } from "../lib/functions";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { creatorForIdentity } from "../core/identity";
import { disconnectFor } from "../calendar/oauth";
import { disconnectFor as disconnectMailbox } from "../partnerships/mailbox";
import { resolveTelegramBotIdentity, sendTelegramMessage } from "../integrations/telegram/client";
import { getStripe } from "../billing/stripe";
import { disconnectFor as zernioDisconnectFor } from "../connections/zernio";

/** Every table with a creatorId, and the index that reaches it. Adding a table without listing it here fails the deletion test. */
export const TABLES_BY_CREATOR = [
  "partnershipProfiles", "partnershipOpportunities", "partnershipDrafts", "partnershipEvents", "partnershipResearch", "partnershipMailboxes",
  "mediaKits", // its uploaded photo is collected with the files below
  "kitVariants",
  "trackedAccounts", "readCache",
  "ownPosts",
  "ownPostReads",
  "signals",
  "ideas",
  "predictions",
  "calendarBlocks",
  "calendarEvents",
  "localEvents",
  "tasteEvents",
  "oauthStates",
  "connections",
  "directives",
  "messages",
  "jobs",
  "budgets",
  "costEvents",
  "memories",
  "personalRecords",
  "finishes", // its fileId is the draft message's file, deleted with the messages
  "laneReads",
  "followerSnapshots",
  "accountInsights",
  "postComments",
  "evalRuns",
  "evalLabels",
  "userActions",
  "schedule",
  "engageLinks",
] as const;

export const FINAL_MESSAGE = "deleting everything now: your posts as i read them, every idea, every message, your calendar fields, your notes. this chat unpairs after this text. take care out there.";

/** Step 1: freeze. The plan row flips first, so every proactive and on-demand path refuses from here. */
export const requestDelete = mutation({
  args: { confirm: v.string() },
  handler: async (ctx, a): Promise<{ ok: boolean; reason?: string; creatorId?: Id<"creators"> }> => {
    const c = await creatorForIdentity(ctx);
    if (!c) return { ok: false, reason: "no account" };
    if (a.confirm.trim().toUpperCase() !== "DELETE") return { ok: false, reason: "type DELETE to confirm" };
    if (c.plan.status !== "deleting") await ctx.db.patch(c._id, { plan: { ...c.plan, status: "deleting" }, updatedAt: Date.now() });
    await ctx.scheduler.runAfter(0, internal.account.deletion.run, { creatorId: c._id });
    return { ok: true, creatorId: c._id };
  },
});

/** The export offered before deletion: their rows, as JSON, nothing derived from other people's posts. */
export const exportMine = query({
  args: {},
  handler: async (ctx): Promise<Record<string, unknown> | null> => {
    const c = await creatorForIdentity(ctx);
    if (!c) return null;
    const pick = async (table: (typeof TABLES_BY_CREATOR)[number]) => (await ctx.db.query(table).filter((q) => q.eq(q.field("creatorId"), c._id)).take(2000)) as Doc<typeof table>[];
    const { tokenRef: _t, pairingToken: _p, ...creator } = c as Doc<"creators"> & { tokenRef?: string };
    void _t; void _p;
    return {
      exportedAt: new Date().toISOString(),
      creator,
      ownPosts: await pick("ownPosts"),
      ownPostReads: await pick("ownPostReads"),
      ideas: await pick("ideas"),
      predictions: await pick("predictions"),
      messages: await pick("messages"),
      directives: await pick("directives"),
      calendarBlocks: await pick("calendarBlocks"),
      tasteEvents: await pick("tasteEvents"),
      personalRecords: await pick("personalRecords"),
      finishes: (await pick("finishes")).map(r => ({ createdAt: "createdAt" in r ? r.createdAt : null, captions: "captions" in r ? r.captions : [], sounds: "sounds" in r ? r.sounds : [], guide: "guide" in r ? r.guide : null, ideaId: "ideaId" in r ? r.ideaId : null })),
      memories: await pick("memories"),
      userActions: await pick("userActions"),
      trackedAccounts: await pick("trackedAccounts"),
      followerSnapshots: await pick("followerSnapshots"),
      accountInsights: await pick("accountInsights"),
      postComments: await pick("postComments"),
      partnershipProfiles: await pick("partnershipProfiles"),
      partnershipOpportunities: await pick("partnershipOpportunities"),
      partnershipDrafts: await pick("partnershipDrafts"),
      mediaKits: (await pick("mediaKits") as Doc<"mediaKits">[]).map(({ photo, ...r }) => ({ ...r, photo: photo ? { source: photo.source, at: photo.at } : null })),
      kitVariants: await pick("kitVariants"),
      partnershipEvents: await pick("partnershipEvents"),
      partnershipResearch: await pick("partnershipResearch"),
      partnershipMailboxes: (await pick("partnershipMailboxes")).map(r => ({ email: "email" in r ? r.email : null, updatedAt: "updatedAt" in r ? r.updatedAt : null })),
    };
  },
});

export const snapshot = internalQuery({
  args: { creatorId: v.id("creators") },
  handler: async (ctx, a): Promise<{ creator: Doc<"creators">; fileIds: Id<"_storage">[]; zernio: Doc<"connections"> | null } | null> => {
    const creator = (await ctx.db.get(a.creatorId)) as Doc<"creators"> | null;
    if (!creator) return null;
    const messages = (await ctx.db.query("messages").withIndex("by_creator_and_ts", (q) => q.eq("creatorId", a.creatorId)).collect()) as Doc<"messages">[];
    const fileIds = messages.map((m) => m.fileId).filter((x): x is Id<"_storage"> => Boolean(x));
    // §22: the frames she drew for them are files too; DELETE wipes them with everything else.
    const ideas = (await ctx.db.query("ideas").withIndex("by_creator", (q) => q.eq("creatorId", a.creatorId)).collect()) as Doc<"ideas">[];
    for (const idea of ideas) for (const f of idea.frames ?? []) fileIds.push(f.storageId);
    // K1: a kit photo they sent is its own stored copy (message files age out; the kit's must not).
    const kit = (await ctx.db.query("mediaKits").withIndex("by_creator", (q) => q.eq("creatorId", a.creatorId)).first()) as Doc<"mediaKits"> | null;
    if (kit?.photo?.storageId) fileIds.push(kit.photo.storageId);
    const zernio = (await ctx.db.query("connections").withIndex("by_creator", (q) => q.eq("creatorId", a.creatorId).eq("provider", "zernio")).first()) as Doc<"connections"> | null;
    return { creator, fileIds, zernio };
  },
});

/** Step 8: the Clerk user. A 404 is success (already gone); eval and sim creators have no real sign-in. */
export async function deleteClerkUser(clerkUserId: string, fetcher: typeof fetch = fetch): Promise<string> {
  const key = process.env.CLERK_SECRET_KEY;
  if (!/^user_[A-Za-z0-9]+$/.test(clerkUserId)) return "no sign-in to delete";
  if (!key) return "not configured; the sign-in remains";
  try {
    const r = await fetcher(`https://api.clerk.com/v1/users/${clerkUserId}`, { method: "DELETE", headers: { authorization: `Bearer ${key}` } });
    return r.ok ? "deleted" : r.status === 404 ? "already gone" : `delete failed: HTTP ${r.status}`;
  } catch (e) {
    return `delete failed: ${e instanceof Error ? clip(e.message, 80) : "error"}`;
  }
}

/** Steps 2–8, in order. Each step is logged on its own so a partial run is visible. */
export const run = internalAction({
  args: { creatorId: v.id("creators") },
  handler: async (ctx, a): Promise<{ ok: boolean; steps: Record<string, string> }> => {
    const steps: Record<string, string> = {};
    const snap = await ctx.runQuery(internal.account.deletion.snapshot, { creatorId: a.creatorId });
    if (!snap) return { ok: false, steps: { snapshot: "creator not found" } };
    const { creator } = snap;
    if (creator.plan.status !== "deleting") return { ok: false, steps: { freeze: "not frozen; refusing" } };

    // 2. Stripe: cancel now; the customer and invoices are retained (tax law, and the privacy policy says so).
    if (creator.plan.stripeSubscriptionId && process.env.STRIPE_SECRET_KEY) {
      try {
        const sub = await getStripe().subscriptions.cancel(creator.plan.stripeSubscriptionId);
        steps.stripe = `subscription ${sub.status}`;
      } catch (e) {
        steps.stripe = `cancel failed: ${e instanceof Error ? clip(e.message, 80) : "error"}`;
      }
    } else steps.stripe = "no subscription";

    // 3. Zernio: every account, then the profile (400 while any account remains, so the order is enforced).
    try {
      steps.zernio = await zernioDisconnectFor(ctx, a.creatorId);
    } catch (e) {
      steps.zernio = `disconnect failed: ${e instanceof Error ? clip(e.message, 80) : "error"}; rows purged below`;
    }

    await disconnectMailbox(ctx, a.creatorId);
    // 4. Calendar: revoke at Google, drop the bundle and every stored event.
    try {
      await disconnectFor(ctx, a.creatorId);
      steps.calendar = "revoked and purged";
    } catch (e) {
      steps.calendar = `revoke failed: ${e instanceof Error ? clip(e.message, 80) : "error"}; rows purged below`;
    }

    // 5. Telegram: the final message BEFORE the pairing goes.
    const identity = resolveTelegramBotIdentity();
    if (creator.channel.kind === "imessage" && creator.phone && creator.channel.paired) {
      // §23: the final text goes to their number, outside the log that is about to be purged.
      const r = await ctx.runAction(internal.core.imessage.sendRaw, { to: creator.phone, text: FINAL_MESSAGE }).catch(() => ({ ok: false }));
      steps.telegram = r.ok ? "final text sent to their phone, pairing removed" : "final text failed, pairing removed";
    } else if (creator.telegramChatId && identity) {
      const r = await sendTelegramMessage(identity, { chatId: creator.telegramChatId, text: FINAL_MESSAGE }).catch(() => null);
      steps.telegram = r && r.ok ? "final message sent, pairing removed" : "final message failed, pairing removed";
    } else steps.telegram = "not paired";

    // 6. Rows, in batches.
    let deleted = 0;
    let remaining = true;
    for (let i = 0; i < 500; i++) {
      const b = await ctx.runMutation(internal.account.deletion.purgeRows, { creatorId: a.creatorId });
      deleted += b.deleted;
      if (b.done) { remaining = false; break; }
    }
    steps.rows = remaining ? `${deleted} rows deleted; more remain (rerun)` : `${deleted} rows across ${TABLES_BY_CREATOR.length} tables, creator row gone`;

    // 7. Files.
    let files = 0;
    for (const id of snap.fileIds) {
      try {
        await ctx.storage.delete(id);
        files++;
      } catch {
        /* already gone */
      }
    }
    steps.files = `${files} of ${snap.fileIds.length}`;

    // 8. The sign-in, last, so signing in again can't find a half-deleted account. The app has no web
    // session to do this from, so the server does it (the web route's own delete then finds it gone).
    steps.identity = await deleteClerkUser(creator.clerkUserId);
    console.log(`[deletion] ${a.creatorId}: ${JSON.stringify(steps)}`);
    return { ok: true, steps };
  },
});

/**
 * Each table's index that starts with creatorId, so the purge reads only their rows. A `.filter` scans
 * the whole table and hit Convex's 16 MB read limit on dev (2026-09-30), which would break Delete
 * account once there are many users. The type forces an entry for every table in TABLES_BY_CREATOR.
 */
export const PURGE_INDEX: Record<(typeof TABLES_BY_CREATOR)[number], string> = {
  partnershipProfiles: "by_creator", partnershipOpportunities: "by_creator", partnershipDrafts: "by_creator", partnershipEvents: "by_creator", partnershipResearch: "by_creator", partnershipMailboxes: "by_creator",
  mediaKits: "by_creator", kitVariants: "by_creator",
  readCache: "by_creator", trackedAccounts: "by_creator", ownPosts: "by_creator", ownPostReads: "by_creator", signals: "by_creator", ideas: "by_creator", predictions: "by_creator",
  calendarBlocks: "by_creator", calendarEvents: "by_creator_start", localEvents: "by_creator_date", tasteEvents: "by_creator", oauthStates: "by_creator", connections: "by_creator", directives: "by_creator",
  messages: "by_creator", jobs: "by_creator", budgets: "by_creator_day", costEvents: "by_creator_at", memories: "by_creator_ref", personalRecords: "by_creator",
  finishes: "by_creator", laneReads: "by_token", followerSnapshots: "by_creator_day", accountInsights: "by_creator_kind", postComments: "by_creator", evalRuns: "by_creator", evalLabels: "by_creator",
  userActions: "by_creator_at", schedule: "by_creator", engageLinks: "by_creator",
};
export const PURGE_BATCH = 400;

/**
 * Step 6, one batch: up to PURGE_BATCH of their rows, table by table through PURGE_INDEX. When every
 * table is empty, the creator row itself (notes, affinities, dossier, tokens and the pairing live on
 * it) and `done`. The caller loops; each batch stays far under Convex's per-mutation limits.
 */
export const purgeRows = internalMutation({
  args: { creatorId: v.id("creators") },
  handler: async (ctx, a): Promise<{ deleted: number; done: boolean }> => {
    let deleted = 0;
    for (const table of TABLES_BY_CREATOR) {
      const q = ctx.db.query(table) as unknown as { withIndex: (i: string, f: (q: { eq: (f: string, v: unknown) => unknown }) => unknown) => { take: (n: number) => Promise<Array<{ _id: never }>> } };
      const room=table==="readCache" ? Math.min(6, PURGE_BATCH-deleted) : PURGE_BATCH-deleted;
      const rows = await q.withIndex(PURGE_INDEX[table], (x) => x.eq("creatorId", a.creatorId)).take(room);
      for (const r of rows) {
        await ctx.db.delete(r._id);
        deleted++;
      }
      if (deleted >= PURGE_BATCH || (table==="readCache" && rows.length===room)) return { deleted, done: false };
    }
    const c = await ctx.db.get(a.creatorId);
    if (c) {
      await ctx.db.delete(a.creatorId);
      deleted++;
    }
    return { deleted, done: true };
  },
});

/** For the web route: is the purge done, so Clerk can be deleted? */
export const gone = action({
  args: { creatorId: v.id("creators") },
  handler: async (ctx, a): Promise<{ gone: boolean }> => {
    const snap = await ctx.runQuery(internal.account.deletion.snapshot, { creatorId: a.creatorId });
    return { gone: snap === null };
  },
});
