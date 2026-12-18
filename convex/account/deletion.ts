/**
 * A confirmed settings action freezes the account before external work.
 * Revoke connections, purge the owner's files together with their records
 * in bounded batches, then remove the sign-in. Never contact a deleted
 * account. A previously verified phone can now belong to someone else.
 */

import { v } from "convex/values";
import { action, internalAction, internalQuery, query, type QueryCtx, type ActionCtx } from "../_generated/server";
import { internalMutation, mutation } from "../lib/functions";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { creatorForIdentity } from "../core/identity";
import { disconnectFor } from "../calendar/oauth";
import { disconnectFor as disconnectMailbox } from "../partnerships/mailbox";
import { getStripe } from "../billing/stripe";
import { disconnectFor as zernioDisconnectFor } from "../connections/zernio";

/** Every table with a creatorId, and the index that reaches it. Adding a table without listing it here fails the deletion test. */
export const TABLES_BY_CREATOR = [
  "pilotUsage",
  "partnershipProfiles",
  "partnershipOpportunities",
  "partnershipDrafts",
  "partnershipEvents",
  "partnershipResearch",
  "partnershipMailboxes",
  "mediaKits", // its uploaded photo is collected with the files below
  "kitVariants",
  "trackedAccounts",
  "readCache",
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
  "phoneReceipts",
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

/** Step 1: freeze. The plan row flips first, so every proactive and on-demand path refuses from here. */
export const requestDelete = mutation({
  args: { confirm: v.string() },
  handler: async (ctx, a): Promise<{ ok: boolean; reason?: string; creatorId?: Id<"creators"> }> => {
    const c = await creatorForIdentity(ctx);
    if (!c) return { ok: false, reason: "no account" };
    if (a.confirm.trim().toUpperCase() !== "DELETE") return { ok: false, reason: "type DELETE to confirm" };
    const now = Date.now();
    // Do not schedule competing purges on a repeated tap. A stalled job can
    // still be resumed with the same typed confirmation after a timeout.
    if (c.plan.status !== "deleting" || now - (c.updatedAt ?? 0) > 600_000) {
      await ctx.db.patch(c._id, {
        plan: { ...c.plan, status: "deleting" },
        updatedAt: now,
        messagingPausedAt: now,
        channel: { ...c.channel, paired: false },
        contactEpoch: (c.contactEpoch ?? 0) + 1,
        pairingToken: undefined,
        shareToken: undefined,
      });
      await ctx.scheduler.runAfter(0, internal.account.deletion.run, { creatorId: c._id });
    }
    return { ok: true, creatorId: c._id };
  },
});

/** Only creator-facing material belongs in a download. Keep this allowlist
 * independent of the deletion inventory. In particular, never export token
 * bundles, payment identifiers, vendor responses or another person's comments. */
const creatorFields = [
  "firstName lastName email phone handles niche timezone quietHours attentionPace messagingPausedAt messageConsentAt",
  "accountTypes creativePrefs discoveryRegion filmPrefs noEditBlock videoReplies textFirstPace preferredSendHour",
  "tone mode notes growthPlan taste affinities experiments lanes createdAt updatedAt usageConsent",
].join(" ");

const portable = {
  pilotUsage: "version since expiresAt alreadyPaired days useful feeling",
  ownPosts:
    "_id platform postId url promotedAt createTime contentType durationSec caption hashtags metrics metricsAsOf source multiple transcript",
  ownPostReads: "ownPostId card depth hypothesis createdAt",
  ideas:
    "_id evidenceLinks fit fitWhy version sentAt reaction postedAt matchedPostId matchConfidence status savedAt seenAt project effort shotList createdAt feedback",
  predictions: "confidence expectedMultiple opinion outcomeMultiple scoredAt createdAt",
  messages: "direction surface kind body deliveredAt draftIssue draftExpiresAt draftWatch reaction ts",
  directives: "kind verbatim active source createdAt",
  calendarBlocks: "kind start end title ideaId filmedAt missedAt status consentAt createdAt",
  calendarEvents: "start end allDay status updatedAt",
  tasteEvents: "ideaId kind weight at",
  personalRecords: "key kind text reason facts periodStart periodEnd active at",
  finishes: "createdAt captions sounds guide ideaId linkedAt expiresAt",
  memories: "kind text at",
  userActions: "kind source summary at",
  trackedAccounts: "platform handle addedBy why transfer lastPostedAt status createdAt",
  followerSnapshots: "platform day followers at gained lost",
  accountInsights: "platform kind status fromDate toDate metrics reachDaily audience audienceBase fetchedAt",
  postComments: "ownPostId text createdAt",
  partnershipProfiles: "data updatedAt",
  partnershipOpportunities: "brandDomain data updatedAt",
  partnershipDrafts: "data updatedAt",
  mediaKits: "oneLine showAudience contactEmail tiktokAudience updatedAt",
  kitVariants: "brand postUrls idea createdAt closedAt",
  partnershipEvents: "kind text at",
  partnershipMailboxes: "email updatedAt",
  connections: "provider status lastSyncedAt updatedAt",
} as const satisfies Partial<Record<(typeof TABLES_BY_CREATOR)[number], string>>;
type Section = keyof typeof portable;
const sections = Object.keys(portable) as Section[];
type DataRow = Record<string, unknown>;
const privateName =
  /token|secret|password|credential|authorization|signature|hash|^raw$|^embedding|^apiKey|^auth(?:entication)?$|cookie|^(?:chatId|creatorId|clerkUserId|slug|urlSignature|storageId|fileId|draftFileId|videoUrl|coverUrl|thumbnailUrl|fileUri)$/i;

function cleanValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(cleanValue);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value)
        .filter(([field]) => !privateName.test(field))
        .map(([field, item]) => [field, cleanValue(item)]),
    );
  if (typeof value === "string")
    return value.replace(/https?:\/\/[^\s<>"']+/gi, (link) => {
      // Keep public source attribution. Strip the query and fragment from
      // links, including shared links with an invitation or auth parameter.
      try {
        const parsed = new URL(link);
        if (
          parsed.username ||
          parsed.password ||
          /\/(?:pair|oauth|connect|auth|invite|storage|sso|authorize|payment|checkout)(?:\/|$)/i.test(parsed.pathname)
        )
          return "[private link]";
        return parsed.origin + parsed.pathname;
      } catch {
        return "[link]";
      }
    });
  return value;
}

function fields(row: DataRow, allowlist: string) {
  const result: DataRow = {};
  for (const k of allowlist.split(" ")) if (row[k] !== undefined) result[k] = cleanValue(row[k]);
  return result;
}
function creatorRecord(c: Doc<"creators">) {
  return {
    ...fields(c, creatorFields),
    nearbyEnabled: c.nearbyConsent?.enabled === true,
    membership: { status: c.plan.status, pilot: Boolean(c.beta), tier: c.plan.tier ?? null },
    paired: c.channel.paired,
  };
}
function portableRow(key: Section, row: DataRow) {
  if (key === "postComments" && !row.isOwner) return null;
  if (key === "messages" && (row.kind === "pairing" || row.withdrawnAt !== undefined || row.memoryExcludedAt !== undefined))
    return null;
  if (key === "personalRecords" && row.invalidatedAt !== undefined) return null;
  return fields(row, portable[key]);
}

/** Dynamic access is restricted to the sections above. An opaque cursor can
 * resume a scan but cannot supply the account for the indexed predicate. */
function ownerRows(ctx: QueryCtx, section: Section, creatorId: Id<"creators">) {
  type Reader = AsyncIterable<DataRow> & {
    paginate: (args: {
      numItems: number;
      cursor: string | null;
      maximumBytesRead: number;
    }) => Promise<{ isDone: boolean; continueCursor: string; page: DataRow[] }>;
  };
  const q = ctx.db.query(section) as unknown as {
    withIndex: (name: string, f: (q: { eq: (k: string, id: unknown) => unknown }) => unknown) => Reader;
  };
  return q.withIndex(PURGE_INDEX[section], (q) => q.eq("creatorId", creatorId));
}

type Chunk = { json: string; next: string | null; account: string };
/** One paged read per request. Do not mix accounts if the device signs out or
 * changes session between requests. Never return an incomplete file as done. */
export const exportPage = query({
  args: { after: v.optional(v.string()) },
  handler: async (ctx, { after }): Promise<Chunk | null> => {
    const c = await creatorForIdentity(ctx);
    if (!c || c.plan.status === "deleting") return null;
    const account = c._id;
    const from = (index: number, cursor: string | null = null) =>
      index < sections.length ? JSON.stringify([account, index, cursor]) : null;
    if (after === undefined)
      return {
        account,
        json: JSON.stringify({ section: "profile", records: [creatorRecord(c)], exportedAt: new Date().toISOString() }),
        next: from(0),
      };
    if (after.length > 65536) return null;
    let resume: unknown;
    try {
      resume = JSON.parse(after);
    } catch {
      return null;
    }
    if (
      !Array.isArray(resume) ||
      resume.length !== 3 ||
      resume[0] !== account ||
      !Number.isSafeInteger(resume[1]) ||
      resume[1] < 0 ||
      resume[1] >= sections.length ||
      (resume[2] !== null && typeof resume[2] !== "string")
    )
      return null;
    const [, index, cursor] = resume;
    const section = sections[index];
    const part = await ownerRows(ctx, section, account).paginate({ cursor, numItems: 96, maximumBytesRead: 340_000 });
    const records = part.page.map((row) => portableRow(section, row)).filter(Boolean);
    if (!part.isDone && part.continueCursor === cursor) throw Error("Export did not advance");
    return {
      account,
      json: JSON.stringify({ section, records }),
      next: part.isDone ? from(index + 1) : from(index, part.continueCursor),
    };
  },
});

/** Compatibility view for older clients. Full downloads use exportPage. */
export const exportMine = query({
  args: {},
  handler: async (ctx): Promise<Record<string, unknown> | null> => {
    const c = await creatorForIdentity(ctx);
    if (!c || c.plan.status === "deleting") return null;
    const result: DataRow = { exportedAt: new Date().toISOString(), creator: creatorRecord(c), truncated: false };
    let bytes = 0;
    const encoder = new TextEncoder();
    for (const section of sections) {
      const records: DataRow[] = [];
      result[section] = records;
      for await (const row of ownerRows(ctx, section, c._id)) {
        bytes += encoder.encode(JSON.stringify(row)).length;
        if (bytes >= 700_000 || records.length >= 500) return { ...result, truncated: true };
        const item = portableRow(section, row);
        if (item) records.push(item);
      }
    }
    return result;
  },
});

/** Only the freeze and vendor handles are needed. File IDs are consumed in
 * the same bounded transaction that removes each owner row. */
export const snapshot = internalQuery({
  args: { creatorId: v.id("creators") },
  handler: async (ctx, a) => {
    const c = await ctx.db.get(a.creatorId);
    return c && { clerkUserId: c.clerkUserId, plan: c.plan };
  },
});

/** Step 8: the Clerk user. A 404 is success (already gone); eval and sim creators have no real sign-in. */
export async function deleteClerkUser(clerkUserId: string, fetcher: typeof fetch = fetch): Promise<string> {
  const key = process.env.CLERK_SECRET_KEY;
  if (!/^user_[A-Za-z0-9]+$/.test(clerkUserId)) return "no sign-in to delete";
  if (!key) return "not configured; the sign-in remains";
  try {
    const r = await fetcher(`https://api.clerk.com/v1/users/${clerkUserId}`, {
      method: "DELETE",
      signal: AbortSignal.timeout(12_000),
      headers: { authorization: `Bearer ${key}` },
    });
    return r.ok ? "deleted" : r.status === 404 ? "already gone" : `delete failed: HTTP ${r.status}`;
  } catch {
    return "delete failed: unavailable";
  }
}

/** Vendor outages cannot stop the local purge. Retry using only the
 * relevant external reference, never a creator record or a message.
 * A missing Clerk key is a deployment configuration issue. */
const retryMinutes = [1, 5, 30, 120, 480, 1440] as const;
type Cleanup = { kind: "subscription" | "identity"; ref: string; attempt: number };
async function cleanup(ctx: ActionCtx, job: Cleanup): Promise<string> {
  if (job.kind === "identity") {
    const status = await deleteClerkUser(job.ref);
    if (!status.startsWith("delete failed")) return status;
  } else {
    try {
      const sub = await getStripe().subscriptions.cancel(job.ref);
      if (sub.status === "canceled") return "canceled";
    } catch (error) {
      const e = error as { code?: string; statusCode?: number };
      if (e?.statusCode === 404 && e.code === "resource_missing") return "already canceled";
    }
  }
  const delay = retryMinutes[job.attempt];
  if (delay) {
    await ctx.scheduler.runAfter(delay * 60_000, internal.account.deletion.retryExternal, {
      ...job,
      attempt: job.attempt + 1,
    });
    return "retry scheduled";
  }
  console.error("[deletion] vendor removal still pending", job.kind);
  return "removal incomplete";
}

export const retryExternal = internalAction({
  args: { kind: v.union(v.literal("subscription"), v.literal("identity")), ref: v.string(), attempt: v.number() },
  handler: async (ctx, a): Promise<string> => cleanup(ctx, a),
});

export const run = internalAction({
  args: { creatorId: v.id("creators"), skipCancellation: v.optional(v.boolean()) },
  handler: async (ctx, a): Promise<{ ok: boolean; steps: Record<string, string> }> => {
    const steps: Record<string, string> = {};
    const creator = await ctx.runQuery(internal.account.deletion.snapshot, { creatorId: a.creatorId });
    if (!creator) return { ok: true, steps: { rows: "already removed" } };
    if (creator.plan.status !== "deleting") return { ok: false, steps: { freeze: "not frozen; refusing" } };

    steps.stripe =
      creator.plan.stripeSubscriptionId && !a.skipCancellation
        ? await cleanup(ctx, { kind: "subscription", ref: creator.plan.stripeSubscriptionId, attempt: 0 })
        : "no cancellation needed";

    try {
      const result = await zernioDisconnectFor(ctx, a.creatorId);
      steps.zernio = result.includes("failed") ? "disconnect incomplete" : "cleared";
    } catch {
      steps.zernio = "disconnect incomplete";
    }
    try {
      await disconnectMailbox(ctx, a.creatorId);
      steps.mail = "cleared";
    } catch {
      steps.mail = "disconnect incomplete";
    }
    try {
      await disconnectFor(ctx, a.creatorId);
      steps.calendar = "cleared";
    } catch {
      steps.calendar = "disconnect incomplete";
    }

    // Account deletion never sends through a raw transport. Confirmation is
    // shown by the authenticated app or site that submitted the request.
    steps.contact = "disabled";

    // Each pass handles a bounded number of rows and files. Schedule a
    // continuation before discarding the final identity if more remain.
    let deleted = 0;
    for (let i = 0; i < 30; i++) {
      const batch = await ctx.runMutation(internal.account.deletion.purgeRows, { creatorId: a.creatorId });
      deleted += batch.deleted;
      if (batch.done) {
        steps.rows = deleted + " removed with files";
        steps.identity = await cleanup(ctx, { kind: "identity", ref: creator.clerkUserId, attempt: 0 });
        const problems = Object.keys(steps).filter((k) => /incomplete|not configured|retry scheduled/.test(steps[k]));
        const ok = problems.length === 0;
        if (!ok) console.warn("[deletion] external removal pending", problems);
        return { ok, steps };
      }
    }
    await ctx.scheduler.runAfter(0, internal.account.deletion.run, { creatorId: a.creatorId, skipCancellation: true });
    steps.rows = "continuing";
    return { ok: false, steps };
  },
});

/**
 * Each table's index that starts with creatorId, so the purge reads only their rows. A `.filter` scans
 * the whole table and hit Convex's 16 MB read limit on dev (2026-09-30), which would break Delete
 * account once there are many users. The type forces an entry for every table in TABLES_BY_CREATOR.
 */
export const PURGE_INDEX: Record<(typeof TABLES_BY_CREATOR)[number], string> = {
  pilotUsage: "by_creator",
  partnershipProfiles: "by_creator",
  partnershipOpportunities: "by_creator",
  partnershipDrafts: "by_creator",
  partnershipEvents: "by_creator",
  partnershipResearch: "by_creator",
  partnershipMailboxes: "by_creator",
  mediaKits: "by_creator",
  kitVariants: "by_creator",
  readCache: "by_creator",
  trackedAccounts: "by_creator",
  ownPosts: "by_creator",
  ownPostReads: "by_creator",
  signals: "by_creator",
  ideas: "by_creator",
  predictions: "by_creator",
  calendarBlocks: "by_creator",
  calendarEvents: "by_creator_start",
  localEvents: "by_creator_date",
  tasteEvents: "by_creator",
  oauthStates: "by_creator",
  connections: "by_creator",
  directives: "by_creator",
  messages: "by_creator",
  phoneReceipts: "by_creator",
  jobs: "by_creator",
  budgets: "by_creator_day",
  costEvents: "by_creator_at",
  memories: "by_creator_ref",
  personalRecords: "by_creator",
  finishes: "by_creator",
  laneReads: "by_token",
  followerSnapshots: "by_creator_day",
  accountInsights: "by_creator_kind",
  postComments: "by_creator",
  evalRuns: "by_creator",
  evalLabels: "by_creator",
  userActions: "by_creator_at",
  schedule: "by_creator",
  engageLinks: "by_creator",
};
export const PURGE_BATCH = 400;

type OwnerRow = {
  _id: never;
  fileId?: Id<"_storage">;
  frames?: { storageId: Id<"_storage"> }[];
  photo?: { storageId?: Id<"_storage"> };
};

/** Files are deleted transactionally with the rows that own them. A retry
 * cannot be stranded without the reference. Never follow arbitrary storage
 * IDs in model output, nested JSON or a public lookup. */
function ownedFiles(table: string, row: OwnerRow) {
  const ids: Id<"_storage">[] = [];
  if ((table === "messages" || table === "finishes") && row.fileId) ids.push(row.fileId);
  if (table === "messages" || table === "ideas") for (const frame of row.frames ?? []) ids.push(frame.storageId);
  if (table === "mediaKits" && row.photo?.storageId) ids.push(row.photo.storageId);
  return ids;
}

export const purgeRows = internalMutation({
  args: { creatorId: v.id("creators") },
  handler: async (ctx, a): Promise<{ deleted: number; done: boolean }> => {
    let deleted = 0,
      bytes = 0;
    const removed = new Set<Id<"_storage">>();
    const encoder = new TextEncoder();
    for (const table of TABLES_BY_CREATOR) {
      const q = ctx.db.query(table) as unknown as {
        withIndex: (name: string, f: (q: { eq: (k: string, id: unknown) => unknown }) => unknown) => AsyncIterable<OwnerRow>;
      };
      const rows = q.withIndex(PURGE_INDEX[table], (x) => x.eq("creatorId", a.creatorId));
      for await (const row of rows) {
        for (const id of ownedFiles(table, row)) {
          if (removed.has(id)) continue;
          if (await ctx.db.system.get(id)) await ctx.storage.delete(id);
          removed.add(id);
        }
        await ctx.db.delete(row._id);
        deleted++;
        bytes += encoder.encode(JSON.stringify(row)).length;
        if (deleted >= PURGE_BATCH || bytes >= 5_000_000 || removed.size >= 100) return { deleted, done: false };
      }
    }
    const c = await ctx.db.get(a.creatorId);
    if (c) {
      await ctx.db.delete(a.creatorId);
      deleted++;
    }
    return { deleted, done: true };
  },
});

/** Check only the authenticated subject. Never disclose whether a supplied
 * creator ID exists, even to an authenticated user with no existing account. */
export const sessionGone = internalQuery({
  args: {},
  handler: async (ctx) => Boolean(await ctx.auth.getUserIdentity()) && !(await creatorForIdentity(ctx)),
});
export const gone = action({
  args: { creatorId: v.id("creators") },
  handler: async (ctx): Promise<{ gone: boolean }> => ({
    gone: await ctx.runQuery(internal.account.deletion.sessionGone, {}),
  }),
});
