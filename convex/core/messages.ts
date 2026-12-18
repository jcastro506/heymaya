import { betaPermission } from "./aiConsent";
/**
 * The message log (§3.2) — one table both surfaces read.
 *
 * Every message persists here: inbound from the founder, outbound proactive,
 * cron receipts. Recent history is injected into her context on every turn.
 * Without this she repeats herself and invents things she never sent — both
 * have happened live, which is why this is a table and not a context window.
 *
 * Two of the nine data-model invariants are enforced here, and they're
 * enforced in the WRITE PATH rather than by convention:
 *
 *   5. At most one open question to the founder at a time.
 *   6. Every outbound message has a dedupe key.
 *
 * Invariant 6 is the reason `send` takes a required `dedupeKey`: a retry, a
 * double-fired cron, and a watcher racing a heartbeat all produce the same
 * logical message, and saying it twice is how she stops sounding like an
 * employee. The key is the contract; the table enforces it.
 */

import { reachOutHold } from "./reachOut";
import { attentionHold, isSetup, liveStarts, paceOf, validHours, type Contact } from "./attention";
import { postSource, requestedContact } from "../lib/contact";
import { handleOf } from "../connections/access";
import { pausedByThem } from "./paused";
import { v } from "convex/values";
import { markActionsSeen } from "./act";
import { markOffered } from "./unseen";
import { internalQuery } from "../_generated/server";
import { internalMutation } from "../lib/functions";
import { internal } from "../_generated/api";
import { claimsVideoWork, splitParts, unwrapModelEnvelope, VIDEO_ADVICE_ONLY } from "./envelope";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
// ⚠️ Static. Convex MUTATIONS cannot do dynamic imports — only actions can, and
// the failure is a runtime `dynamic module import unsupported`, not a compile
// error, so it surfaces the first time the mutation actually runs.
import { dayKeyInZone } from "./cadence";
import { checkPlainLanguage } from "./plainLanguage";
import { dayScanFloor, isSameDayInZone } from "./cadence";
import { applyBump, emptyDay } from "./budgets";
import { THRESHOLDS } from "../config/thresholds";
import { clip } from "../lib/clip";
import { phoneRailHold } from "./phoneRail";
import { currentReadback, inQuietHours } from "../scout/gate";
import { pilotWeeklyHold } from "../review/weekly";
import { hushed, interruptedReply, replySuperseded } from "./burst";

/** A proactive text may go in quiet hours only into a conversation this live (they wrote this recently). */
export const QUIET_LIVE_MS = 30 * 60_000;

/**
 * S0: the ONE definition of what spends the daily allowance of interruptions. Used by the rails,
 * the counter, and the hold inside `send`. Reminders about a block THEY booked and status notes
 * don't count (reminders have their own per-block budget). The gate used to count reminders and
 * the counter didn't: two definitions of one promise.
 */
export function countsTowardCap(m: Pick<Doc<"messages">, "direction" | "proactive" | "kind">): boolean {
  return m.direction === "out" && m.proactive === true && m.kind !== "reminder" && m.kind !== "status";
}

const SURFACE = v.union(
  v.literal("telegram"),
  v.literal("imessage"),
  v.literal("web"),
  v.literal("system"),
);

async function getMessage(
  ctx: QueryCtx | MutationCtx,
  id: Id<"messages">,
): Promise<Doc<"messages"> | null> {
  // The schema is at TypeScript's instantiation ceiling, so `db.get` returns a
  // union of every table's doc type instead of narrowing.
  return (await ctx.db.get(id)) as Doc<"messages"> | null;
}

/** Record something the founder said. Inbound is never deduped — if they sent
 *  it twice, they meant it twice, and swallowing one would lose a directive. */
/** Every inbound door writes through here (Telegram, iMessage, the web/dev door, the share extension), so they can't disagree. */
export async function writeInbound(ctx: MutationCtx, args: { creatorId: Id<"creators">; surface: Doc<"messages">["surface"]; body: string; turnId?: string; ts?: number }): Promise<{ messageId: Id<"messages"> }> {
    const owner = await ctx.db.get(args.creatorId);
    const messageId = await ctx.db.insert("messages", {
      creatorId: args.creatorId,
      contactEpoch: owner?.contactEpoch,
      direction: "in",
      surface: args.surface,
      body: args.body,
      turnId: args.turnId,
      // 2026-09-06: the Telegram door writes kind "inbound" and the warm-reply read keys on
      // it; this door wrote none, so a reply through the web or dev never counted as warm.
      kind: "inbound",
      ts: args.ts ?? Date.now(),
    });
    /**
     * ⚠️ An inbound message answers whatever was outstanding — the SAME rule the Telegram
     * door applies. This door did not, so anything arriving through it (the web surface,
     * dev, tests) left the question open and the scout blocked behind the open-question
     * rail until the nightly expiry. Two inbound doors must not disagree about this.
     */
    const open = (await ctx.db
      .query("messages")
      .withIndex("by_creator_and_awaiting", (q) => q.eq("creatorId", args.creatorId).eq("awaitingAnswer", true))
      .collect()) as Doc<"messages">[];
    for (const row of open) await ctx.db.patch(row._id, { awaitingAnswer: false });
    return { messageId };
}

export const recordInbound = internalMutation({
  args: {
    creatorId: v.id("creators"),
    surface: SURFACE,
    body: v.string(),
    turnId: v.optional(v.string()),
    ts: v.optional(v.number()),
  },
  handler: async (ctx, args): Promise<{ messageId: Id<"messages"> }> => await writeInbound(ctx, args),
});

/**
 * Send something outbound — idempotently.
 *
 * `dedupeKey` is required, not optional. Returns `sent: false` with the
 * original id when the key has already been used, so a caller retrying after a
 * timeout re-sends nothing and can't tell the difference.
 *
 * Scope the key to the thing it's about, not to the moment: `brief:<date>`,
 * not `brief:<timestamp>`.
 */

/**
 * ⭐ THE ONE WRITER. Every outbound message goes through here.
 *
 * Two things must happen for a message to actually reach a founder, and both
 * were previously duplicated in `send` and simply missing from `askFounder`:
 *
 *  1. **The plain-language guard** — the last thing between her machinery and
 *     their chat. It catches the class the prompt structurally cannot: strings
 *     she never wrote, interpolated by code. `ingestFromTelegram` returned
 *     `error.message` and `telegramFiles` put it straight into a body, so an
 *     R2 failure would have reached a founder as "The specified bucket does
 *     not exist". Redacted, never dropped (§2.5) — the LOG keeps the original
 *     so an operator can find the source instead of guessing.
 *
 *  2. **The delivery job** — delivery is a JOB, not a side effect of writing.
 *     Sending inline would mean a transient Telegram 502 silently loses a
 *     brief; through the queue it retries with backoff and, failing that,
 *     lands in the dead-letter view where someone can see it.
 *
 * A second write path that skips either one is not a shortcut, it is a message
 * that never arrives. That is precisely what `askFounder` was.
 */


/**
 * No em dashes in her texts (2026-10-01). A friend texting doesn't type "—"; it is the plainest tell
 * that a model wrote the message, the prompt rule wasn't holding (her first read on staging had one),
 * and the operator flagged the symbols. Pure; an en dash in a range ("2–3") is left alone.
 */
export function plainDashes(body: string): string {
  return body.replace(/\s*—\s*(?=\S)/g, ", ").replace(/\s*—\s*$/gm, "").replace(/^, /gm, "");
}

/**
 * Normal capitalization (operator, 2026-10-12: "she could write normally"): each line and each sentence starts with
 * a capital, and "i" is "I". Links, emails, @handles and #hashtags are never touched. Applied here, in the one
 * writer, so a fixed line in code and a model's line read the same. Pure.
 */
export function normalCase(body: string): string {
  const untouchable = (word: string) => /:\/\/|@|^www\.|^[a-z0-9-]+(\.[a-z0-9-]+)+(\/|$)/i.test(word);
  const capAt = (s: string, i: number) => {
    const word = s.slice(i).split(/\s/)[0];
    return untouchable(word) ? s : s.slice(0, i) + s[i].toUpperCase() + s.slice(i + 1);
  };
  return body.split("\n").map((line) => {
    let out = line.replace(/(^|\s)i(?=('|’)(m|ll|ve|d)\b|\s|[,.!?]|$)/g, "$1I");
    const first = out.search(/[A-Za-z]/);
    if (first >= 0 && /^[^A-Za-z@#]*$/.test(out.slice(0, first)) && !/["“(]/.test(out.slice(0, first))) out = capAt(out, first);
    // After a sentence end: ". x" → ". X". A dot inside a link or a domain has no space after it, so it never matches.
    return out.replace(/([.!?]["”)]?\s+)([a-z][^\s]*)/g, (all, gap: string, word: string) => (untouchable(word) ? all : gap + word[0].toUpperCase() + word.slice(1)));
  }).join("\n");
}

async function writeOutbound(
  ctx: MutationCtx,
  row: {
    creatorId: Id<"creators">;
    surface: "telegram" | "imessage" | "web" | "system";
    body: string;
    dedupeKey: string;
    proactive?: boolean;
    request?: Doc<"messages">["request"];
    postSource?: Doc<"messages">["postSource"];
    awaitingAnswer?: boolean;
    turnId?: string;
    answering?: Id<"messages">;
    ts: number;
    kind?: string;
    produced?: { skillVersion: string; model: string; thresholdsVersion: string };
    buttons?: Array<{ id: string; label: string }>;
    links?: string[];
    frames?: Array<{ storageId: Id<"_storage">; caption: string }>;
    criticSkipped?: boolean;
  },
): Promise<Id<"messages">> {
  /**
   * ⚠️ The founder's own product name is passed in so the denylist cannot eat
   * it. See `checkPlainLanguage` — "Creatify" is on that list as our video
   * vendor, and the creator whose product IS creatify.ai had their name
   * deleted from every message.
   */
  const creator = (await ctx.db.get(row.creatorId)) as Doc<"creators"> | null;
  // The carve-out is the creator's own handle: it must never be redacted as a "vendor".
  const ownName: string | undefined = creator?.handles?.tiktok ?? creator?.handles?.instagram;

  const plain = checkPlainLanguage(row.body, ownName);
  if (!plain.ok) {
    console.error(
      `[messages] redacted ${plain.redacted.join(", ")} from outbound ${row.kind ?? "message"}`,
    );
  }

  /**
   * ⭐ NOTICE WHEN A DRAFT IS ACTUALLY SHOWN.
   *
   * ⚠️ A draft on a `show_me_first` channel is inventory until the founder can
   * read it, and nothing recorded whether they ever could. Live 2026-08-22: a
   * draft was written at 16:43, she asked for a screen recording in the same
   * minute, never sent the text, and it expired unseen 24h later. Placements
   * that week: zero. Nothing could tell a draft the founder ignored from one
   * they were never shown.
   *
   * ⚠️ OBSERVED, NOT SELF-REPORTED. The obvious design is a `markShown` tool
   * she calls after sending — a second step depending on the same memory that
   * already failed once. Reading her own outbound words cannot be forgotten.
   */
  const messageId = await ctx.db.insert("messages", {
    creatorId: row.creatorId,
    direction: "out",
    surface: row.surface,
    // A pitch review stays exactly as drafted: its approval is checked word for word against the draft.
    body: row.dedupeKey.startsWith("partner-review:") ? plainDashes(plain.clean) : normalCase(plainDashes(plain.clean)),
    kind: row.kind,
    produced: row.produced,
    buttons: row.buttons,
    links: row.links,
    frames: row.frames,
    criticSkipped: row.criticSkipped,
    dedupeKey: row.dedupeKey,
    proactive: row.proactive,
    request: row.request,
    postSource: row.postSource,
    contactEpoch: creator?.contactEpoch,
    awaitingAnswer: row.awaitingAnswer,
    turnId: row.turnId,
    answering: row.answering,
    ts: row.ts,
  });

  // Reserve before queueing. A later delivery moves the timestamp forward and a held send releases it.
  if (creator && row.proactive && !row.request && !isSetup(row.kind) && (row.surface === "telegram" || row.surface === "imessage")) {
    const starts = await liveStarts(ctx, creator);
    await ctx.db.patch(creator._id, { attentionStarts: [...starts.slice(-7), { id: messageId, ts: row.ts }] });
  }

  // §3 budgets: a proactive message counts on the creator's day; a reply never does.
  if (row.proactive) {
    const day = dayKeyInZone(row.ts ?? Date.now(), creator?.timezone ?? "UTC");
    const b = (await ctx.db.query("budgets").withIndex("by_creator_day", (q) => q.eq("creatorId", row.creatorId).eq("day", day)).first()) as Doc<"budgets"> | null;
    const next = applyBump(b ?? emptyDay(row.creatorId, day), "message", 0, 0);
    if (b) await ctx.db.patch(b._id, { messages: next.messages });
    else await ctx.db.insert("budgets", next);
  }

  // An eval clone is unpaired by construction; queueing its delivery only clogs the queue.
  // Load-test creators (`eval-load:`) run the fleet jobs like real users but are never delivered to either.
  const isEvalPersona = /^eval(-run|-load)?:/.test(creator?.clerkUserId ?? "");
  if ((row.surface === "telegram" || row.surface === "imessage") && !isEvalPersona) {
    await ctx.runMutation(internal.core.jobs.enqueue, {
      kind: "deliver_message",
      idempotencyKey: `deliver:${messageId}`,
      creatorId: row.creatorId,
      payloadJson: JSON.stringify({ messageId }),
    });
  }

  return messageId;
}

function legacyDealsMessage(m: {proactive?:boolean;kind?:string;dedupeKey?:string}): boolean {
  return (!!m.proactive && (m.kind === "deal" || m.kind === "partnership"))
    || /^(?:partner-review|partner-preflight|partner-send-result|gmail-connected):/.test(m.dedupeKey ?? "");
}

/** The writer or the phone queue may have waited for hours. Recheck the
 * exact observation without reading a vendor or storing account details. */
async function currentPost(ctx:MutationCtx,c:Doc<"creators">,
  m:Pick<Doc<"messages">,"kind"|"postSource"|"links"|"answering"|"ideaId"|"dedupeKey">) {
  const source=m.postSource;
  if (!source) {
    if (!c.beta) return true;
    if (m.kind==="explain") return false;
    // The category alone is also used for generic check-ins. The editor
    // always attaches its daily pick key and the exact linked post.
    if (m.kind==="post_read" && (m.links?.length || m.dedupeKey?.startsWith("pick:"))) return false;
    // A pre-rollout Scout idea can be unrelated to their own TikTok.
    if (m.kind==="scout" && m.ideaId) {
      const idea=await ctx.db.get(m.ideaId);
      if (!idea || idea.creatorId!==c._id || idea.features?.source==="win") return false;
      if (idea.signalId && !idea.features?.source) {
        const signal=await ctx.db.get(idea.signalId);
        if (!signal || signal.creatorId!==c._id || signal.kind==="win") return false;
      }
    }
    return true;
  }
  if (m.kind==="explain") {
    const handle=handleOf(c.handles.tiktok);
    if (!handle || !m.answering) return false;
    const state=await ctx.runQuery(internal.agent.opinion.verifyOwner,{request:{
      creatorId:c._id,messageId:m.answering,postId:source.postId,
      url:"https://www.tiktok.com/@"+handle+"/video/"+source.postId,
    }});
    return !!state?.pilot && state.revision===source.revision;
  }
  if ((m.kind!=="scout" && m.kind!=="post_read") || m.links?.length!==1) return false;
  return currentReadback(ctx,c,source,m.kind==="scout"?"win":"post_read",m.links[0]);
}

export const send = internalMutation({
  args: {
    creatorId: v.id("creators"),
    surface: SURFACE,
    body: v.string(),
    dedupeKey: v.string(),
    proactive: v.optional(v.boolean()),
    request: v.optional(requestedContact),
    postSource: v.optional(postSource),
    /**
     * ⭐ Marks this as the one outstanding question. `receiveInbound` closes it
     * on the founder's next message — and, for the weekly report, reads their
     * answer as a self-reported signup count (§14.45 rung 4).
     */
    awaitingAnswer: v.optional(v.boolean()),
    turnId: v.optional(v.string()),
    ts: v.optional(v.number()),
    kind: v.optional(v.string()),
    produced: v.optional(v.object({ skillVersion: v.string(), model: v.string(), thresholdsVersion: v.string() })),
    buttons: v.optional(v.array(v.object({ id: v.string(), label: v.string() }))),
    links: v.optional(v.array(v.string())),
    frames: v.optional(v.array(v.object({ storageId: v.id("_storage"), caption: v.string() }))),
    criticSkipped: v.optional(v.boolean()),
    /**
     * S0: a discretionary interruption (an idea, a check-in, a morning line). The daily cap is
     * enforced HERE, inside the transaction, so two jobs in the same hour can't both read "0 sent"
     * and both send. A held message returns `held` with the reason; nothing is written.
     */
    capped: v.optional(v.boolean()),
    /**
     * The inbound this reply answers. If they've written again since (a fresh burst), the reply is held:
     * the newer turn answers everything (core/burst). Passed by every turn's main reply.
     */
    answering: v.optional(v.id("messages")),
  },
  handler: async (
    ctx,
    args,
  ): Promise<{ messageId: Id<"messages"> | null; sent: boolean; held?: string }> => {
    // Scoped to the creator. `brief:2026-07-31` is the same string for every
    // creator in the fleet, so a global dedupe lookup silently suppressed
    // everyone's brief after the first — found by the fleet sweep, invisible
    // to any single-creator test.
    const existing = await ctx.db
      .query("messages")
      .withIndex("by_creator_and_dedupe", (q) =>
        q.eq("creatorId", args.creatorId).eq("dedupeKey", args.dedupeKey),
      )
      .first();
    if (existing) return { messageId: existing._id, sent: false };
    // Pilot searches live in Deals. Only direct answers go through Messages.
    if (legacyDealsMessage(args) && (await ctx.db.get(args.creatorId))?.beta) {
      return { messageId: null, sent: false, held: "pilot opportunities are in the app" };
    }
    if (args.answering && !args.proactive && (await replySuperseded(ctx, args.answering, args.ts ?? Date.now()))) {
      console.log(`[messages] held ${args.kind ?? "reply"} for ${args.creatorId}: they wrote again; the newer turn answers the burst`);
      return { messageId: null, sent: false, held: "superseded by their newer message" };
    }
    if (!args.proactive && args.surface !== "system" && args.surface !== "web") {
      const owner = await ctx.db.get(args.creatorId);
      if (!owner || owner.plan.status === "deleting") return { messageId: null, sent: false, held: "account unavailable" };
      if (owner.channel.optedOutAt !== undefined && args.kind !== "reply") return { messageId: null, sent: false, held: "they opted out" };
      if (args.answering) {
        const input = await ctx.db.get(args.answering);
        if (!input || input.creatorId !== args.creatorId || input.direction !== "in" || input.withdrawnAt ||
          (input.surface === "imessage" && (input.contactEpoch ?? 0) !== (owner.contactEpoch ?? 0)))
          return { messageId: null, sent: false, held: "reply no longer current" };
      }
    }
    if (args.capped && args.proactive) {
      const now = args.ts ?? Date.now();
      const tz = ((await ctx.db.get(args.creatorId)) as Doc<"creators"> | null)?.timezone ?? "UTC";
      const today = (await ctx.db.query("messages").withIndex("by_creator_and_ts", (q) => q.eq("creatorId", args.creatorId).gte("ts", dayScanFloor(now))).collect()) as Doc<"messages">[];
      const spent = today.filter((m) => !m.withdrawnAt && countsTowardCap(m) && isSameDayInZone(m.ts, now, tz)).length;
      if (spent >= THRESHOLDS.dailyMessageCap) {
        console.warn(`[messages] held ${args.kind ?? "message"} for ${args.creatorId}: daily cap (${THRESHOLDS.dailyMessageCap}) reached`);
        return { messageId: null, sent: false, held: `daily cap (${THRESHOLDS.dailyMessageCap}) reached` };
      }
    }
    // §8.3: one partnerships text a day across all their brands, held HERE (in the transaction) so neither
    // a path that forgot to ask (the close notice) nor two brands' workers racing can send a second one.
    // Deals sim 2026-09-28: "heard back from Cadence?" and "closed Northline" went out on the same day.
    if (args.proactive && args.kind === "partnership") {
      const now = args.ts ?? Date.now();
      const tz = ((await ctx.db.get(args.creatorId)) as Doc<"creators"> | null)?.timezone ?? "UTC";
      const recent = (await ctx.db.query("messages").withIndex("by_creator_and_ts", (q) => q.eq("creatorId", args.creatorId).gte("ts", dayScanFloor(now))).collect()) as Doc<"messages">[];
      if (recent.some((m) => m.direction === "out" && m.proactive && !m.withdrawnAt && m.kind === "partnership" && isSameDayInZone(m.ts, now, tz))) {
        return { messageId: null, sent: false, held: "one partnerships text a day" };
      }
    }
    if (args.proactive && args.surface !== "system" && args.surface !== "web") {
      const c = await ctx.db.get(args.creatorId);
      const held = c ? await startRule(ctx, c, args, args.ts ?? Date.now()) : "creator not found";
      if (held) return { messageId: null, sent: false, held };
    }
    // A person never receives a JSON envelope. Unwrapped here, or refused loudly.
    const envelope = unwrapModelEnvelope(args.body);
    if (envelope.unwrapped) console.error(`[messages] unwrapped a JSON envelope for ${args.kind ?? "message"} ${args.dedupeKey}; the caller sent the raw model output`);
    const promisesAnEdit = claimsVideoWork(envelope.text);
    if (promisesAnEdit && args.proactive) return { messageId:null, sent:false, held:"unavailable video action" };
    const body = promisesAnEdit ? VIDEO_ADVICE_ONLY : envelope.text;

    // ⭐ One writer — the plain-language guard and the delivery job both live
    // in `writeOutbound`. `askFounder` skipped this block entirely when it was
    // inline here, and its questions were never delivered.
    /**
     * §23: the row's surface is the creator's channel, whatever the caller said. Thirty call
     * sites write "telegram" meaning "their messenger"; this is the one place that resolves
     * it, so a creator on a phone number never gets a row that claims Telegram.
     */
    const owner = (await ctx.db.get(args.creatorId)) as Doc<"creators"> | null;
    if ((args.postSource || (owner?.beta && (args.kind==="post_read" || args.kind==="explain"))) &&
        (!owner || !await currentPost(ctx,owner,args))) {
      return {messageId:null,sent:false,held:"post access changed"};
    }
    const surface = args.surface === "system" || args.surface === "web" ? args.surface : owner?.channel.kind === "imessage" ? "imessage" : "telegram";
    const messageId = await writeOutbound(ctx, {
      creatorId: args.creatorId,
      surface,
      body,
      dedupeKey: args.dedupeKey,
      proactive: args.proactive,
      request: args.request,
      postSource: args.postSource,
      awaitingAnswer: args.awaitingAnswer,
      turnId: args.turnId,
      answering: args.answering,
      ts: args.ts ?? Date.now(),
      // Found by the simulated-day test: these five were accepted and dropped, so every
      // scout message was stored with no kind, no buttons and no links.
      kind: args.kind,
      produced: args.produced,
      buttons: args.buttons,
      links: args.links,
      frames: args.frames,
      criticSkipped: args.criticSkipped,
    });
    // M4 core: a model-written message means she had a turn with the app actions in her context.
    // Code-written confirmations carry no `produced` stamp and leave them unseen for her next turn.
    if (args.produced) await markActionsSeen(ctx, args.creatorId, Date.now());
    // N1: a reply she wrote had the new-ideas section in front of her; each batch is offered once.
    // Proactive texts don't count here: the scout marks what its "+N more" actually offered.
    if (args.produced && !args.proactive) await markOffered(ctx, args.creatorId, Date.now());

    /**
     * ⭐ Delivery latency is the CALLER's call, not this function's.
     *
     * `drainJobs` had exactly one caller — a 5-minute interval cron — so every
     * message sat in the queue an average of two and a half minutes,
     * including her replies. Anything with a human waiting calls
     * `deliverNow()` (scheduler.ts) straight after this, which drains inline
     * and returns once the message is actually out. Batch work — a brief, a
     * recap — just lets the cron pick it up.
     */

    return { messageId, sent: true };
  },
});

/**
 * Would a text she starts be held right now, and why (null: it would go)? The same holds `send` applies, read
 * without writing, so a job can skip its model call when nothing could go out anyway (core/editor).
 */
export const startHeld = internalQuery({
  args: { creatorId: v.id("creators"), kind: v.string(), now: v.number() },
  handler: async (ctx, a): Promise<string | null> => {
    const c = (await ctx.db.get(a.creatorId)) as Doc<"creators"> | null;
    return c ? await startRule(ctx, c, a, a.now) : "creator not found";
  },
});

/** One decision at preview, admission, and right before an external send. */
async function startRule(ctx: QueryCtx, c: Doc<"creators">, a: Contact, now: number, dispatching?: Doc<"messages">) {
  if (c.channel.optedOutAt !== undefined) return "phone rail: they opted out until an explicit resume";
  if (pausedByThem(c)) return "they asked her to stop texting first";
  if (c.plan.status === "deleting") return "deleting";
  if (paceOf(c) && !validHours(c.quietHours, c.timezone)) return "check quiet hours";
  if (c.hushedAt) {
    const last = await ctx.db.query("messages").withIndex("by_creator_and_ts", q => q.eq("creatorId", c._id).gt("ts", c.hushedAt!))
      .filter(q => q.and(q.eq(q.field("direction"), "in"), q.or(q.eq(q.field("kind"), "inbound"), q.eq(q.field("kind"), "file")))).first();
    if (hushed(c, last?.ts ?? null, now)) return "they said hold on";
  }
  if ((await quietFor(ctx, c._id, now)).quiet) return "quiet hours";
  const phone = await phoneHold(ctx, c._id, a.kind, now, dispatching?._id);
  if (phone) return "phone rail: " + phone;
  if (paceOf(c)) return await attentionHold(ctx, c, a, now, dispatching);
  if (dispatching) return null; // Legacy cadence already charged its slot at admission.
  const recent = await ctx.db.query("messages").withIndex("by_creator_and_ts", q => q.eq("creatorId", c._id).gte("ts", now - 21 * 86_400_000)).collect();
  const sent = recent.filter(m => m.direction === "out" && m.proactive === true && !m.withdrawnAt);
  const lastIn = recent.filter(m => m.direction === "in" && m.kind !== "optout").at(-1)?.ts;
  return reachOutHold({ kind: a.kind, now, timezone: c.timezone, pairedAt: c.channel.pairedAt, pace: c.textFirstPace, sent, lastInboundAt: lastIn });
}

/**
 * Run at the transport for each bubble or album, including retries. A hold is terminal. Never send
 * missed check-ins in a batch after a pause. An acknowledged external request cannot be recalled.
 */
export const beforePart = internalMutation({
  args: { messageId: v.id("messages"), phone: v.optional(v.string()), chatId: v.optional(v.string()), partial: v.boolean(), sentTextCount: v.optional(v.number()) },
  handler: async (ctx, a): Promise<string | null> => {
    const m = await ctx.db.get(a.messageId);
    if (!m || m.direction !== "out" || m.deliveredAt !== undefined || m.withdrawnAt !== undefined || m.failedReceiptAt !== undefined) return "already handled";
    const c = await ctx.db.get(m.creatorId);
    const now = Date.now();
    const reason = !c || c.plan.status === "deleting" ? "account unavailable"
      : !betaPermission(c) ? "assistant permission paused"
      : c.beta && legacyDealsMessage(m) ? "pilot opportunities are in the app"
      : (m.contactEpoch ?? 0) !== (c.contactEpoch ?? 0) ? "contact permission changed"
      : a.phone && (c.phone !== a.phone || !c.channel.paired || c.channel.kind !== "imessage") ? "phone pairing changed"
      : a.chatId && c.telegramChatId !== a.chatId ? "chat pairing changed"
      : c.beta && m.kind === "hello" && !m.proactive && await staleFirstText(ctx, c, m, now) ? "opening has passed"
      : await interruptedReply(ctx, m) ? "a newer message interrupted this reply"
      : m.postSource && c.channel.optedOutAt!==undefined ? "they opted out"
      : !await currentPost(ctx,c,m) ? "post access changed"
      : c.beta && m.kind === "review" ? (await pilotWeeklyHold(ctx, c, m, now)) ?? (await startRule(ctx, c, m, now, m))
      : m.proactive ? await startRule(ctx, c, m, now, m) : null;
    if (reason) {
      // Preserve the evidence of a previous ambiguous transport failure. When the
      // first bubble did land, keep only its real text in history and future prompts.
      const delivered = a.partial && ((m.answering && m.kind === "reply") || m.postSource) && (a.sentTextCount ?? 0) > 0
        ? splitParts(m.body).slice(0, a.sentTextCount).join("\n")
        : null;
      await ctx.db.patch(m._id, {
        heldReason: reason, awaitingAnswer: false,
        ...(a.partial ? { deliveredAt: now, deliveryError: undefined } : { withdrawnAt: now }),
        ...(delivered && delivered !== m.body ? { body: delivered, buttons: undefined } : {}),
        ...(m.postSource && reason==="post access changed" ? {memoryExcludedAt:now,links:undefined,buttons:undefined} : {}),
      });
    }
    return reason;
  },
});

/** Is it their quiet hours, with no live conversation? And when do they end. One definition, used by send and by callers that must wait for morning. */
export async function quietFor(ctx: QueryCtx | MutationCtx, creatorId: Id<"creators">, now: number): Promise<{ quiet: boolean; endsAt: number }> {
  const c = (await ctx.db.get(creatorId)) as Doc<"creators"> | null;
  if (!c || !inQuietHours(now, c.timezone, c.quietHours)) return { quiet: false, endsAt: now };
  let endsAt = now;
  while (inQuietHours(endsAt, c.timezone, c.quietHours) && endsAt - now < 26 * 3_600_000) endsAt += 5 * 60_000;
  const lastIn = await ctx.db.query("messages").withIndex("by_creator_and_ts", (q) => q.eq("creatorId", creatorId).gte("ts", now - QUIET_LIVE_MS)).filter((q) => q.eq(q.field("direction"), "in")).first();
  // Their START counts as writing: the pairing text is recorded just after her hello goes.
  const justPaired = c.channel.pairedAt !== undefined && now - c.channel.pairedAt < QUIET_LIVE_MS;
  return { quiet: !lastIn && !justPaired, endsAt };
}

export const quietNow = internalQuery({
  args: { creatorId: v.id("creators"), now: v.number() },
  handler: async (ctx, a): Promise<{ quiet: boolean; endsAt: number }> => await quietFor(ctx, a.creatorId, a.now),
});

async function phoneHold(ctx: QueryCtx, creatorId: Id<"creators">, kind: string | undefined, now: number, exclude?: Id<"messages">): Promise<string | null> {
  const c = (await ctx.db.get(creatorId)) as Doc<"creators"> | null;
  if (!c || c.channel.kind !== "imessage") return null;
  const rows = (await ctx.db.query("messages").withIndex("by_creator_and_ts", (q) => q.eq("creatorId", creatorId).gte("ts", dayScanFloor(now))).collect()) as Doc<"messages">[];
  const proactiveToday = rows.filter((m) => m._id !== exclude && !m.withdrawnAt && m.direction === "out" && m.proactive && isSameDayInZone(m.ts, now, c.timezone)).length;
  const lineRow = c.channel.line ? await ctx.db.query("syncState").withIndex("by_key", (q) => q.eq("key", `linq:line:${c.channel.line}`)).unique() : null;
  const lineState = lineRow ? (JSON.parse(lineRow.value) as { status: string | null; reputation: string | null }) : null;
  return phoneRailHold({ now, kind, health: c.channel.health, lineState, optedOutAt: c.channel.optedOutAt, proactiveToday });
}

/**
 * Ask the founder something, enforcing invariant 5: at most one open question
 * at a time.
 *
 * If a question is already open, this does NOT send. Two open questions is how
 * a conversation turns into a form — and worse, the answer to the second gets
 * applied to the first. The caller gets the existing question back so it can
 * decide whether to wait or supersede.
 *
 * `supersede: true` closes the outstanding question first, for the case where
 * the new one genuinely matters more. That's a deliberate act with a name, not
 * a side effect.
 */
export const askFounder = internalMutation({
  args: {
    creatorId: v.id("creators"),
    surface: SURFACE,
    body: v.string(),
    dedupeKey: v.string(),
    supersede: v.optional(v.boolean()),
    ts: v.optional(v.number()),
  },
  handler: async (
    ctx,
    args,
  ): Promise<{
    messageId: Id<"messages"> | null;
    asked: boolean;
    blockedBy?: Id<"messages">;
  }> => {
    const open = await ctx.db
      .query("messages")
      .withIndex("by_creator_and_awaiting", (q) =>
        q.eq("creatorId", args.creatorId).eq("awaitingAnswer", true),
      )
      .first();

    if (open && !args.supersede) {
      return { messageId: null, asked: false, blockedBy: open._id };
    }

    // Still deduped: an unanswered question that gets re-triggered by a cron
    // must not be asked twice.
    const existing = await ctx.db
      .query("messages")
      .withIndex("by_creator_and_dedupe", (q) =>
        q.eq("creatorId", args.creatorId).eq("dedupeKey", args.dedupeKey),
      )
      .first();
    if (existing) return { messageId: existing._id, asked: false };

    const r = await ctx.runMutation(internal.core.messages.send, {
      creatorId: args.creatorId, surface: args.surface, body: args.body, dedupeKey: args.dedupeKey,
      proactive: true, awaitingAnswer: true, ts: args.ts ?? Date.now(),
    });
    if (r.sent && open && args.supersede) await ctx.db.patch(open._id, { awaitingAnswer: false });
    return { messageId: r.messageId, asked: r.sent };
  },
});

/**
 * ⭐ Close the question about ONE thing, by its key.
 *
 * `closeOpenQuestion` closes whatever happens to be open. This closes a
 * specific one, which is what a publish needs: the founder should not be left
 * holding *"want this to go out?"* for something that went out a minute ago —
 * and while that question stays open, invariant 5 means the NEXT draft can
 * never reach them.
 *
 * That exact chain stalled a day of the seven-day run on 2026-08-07.
 *
 * Silent when nothing is open under that key: publishing on `just_go` never
 * asked anything, and treating that as a failure would make the normal path
 * noisy.
 */
export const closeQuestionFor = internalMutation({
  args: { creatorId: v.id("creators"), dedupeKey: v.string() },
  handler: async (ctx, args): Promise<{ closed: boolean }> => {
    const row = (await ctx.db
      .query("messages")
      .withIndex("by_creator_and_dedupe", (q) =>
        q.eq("creatorId", args.creatorId).eq("dedupeKey", args.dedupeKey),
      )
      .first()) as Doc<"messages"> | null;
    if (!row?.awaitingAnswer) return { closed: false };
    await ctx.db.patch(row._id, { awaitingAnswer: false });
    return { closed: true };
  },
});

/**
 * Close whatever question is open, because a more urgent one is about to be asked. Used by
 * the week plan and the block check-in (Sprint 4b): this afternoon beats this morning's idea.
 */
export const closeOpen = internalMutation({
  args: { creatorId: v.id("creators") },
  handler: async (ctx, a): Promise<{ closed: number }> => {
    const open = (await ctx.db.query("messages").withIndex("by_creator_and_awaiting", (q) => q.eq("creatorId", a.creatorId).eq("awaitingAnswer", true)).collect()) as Doc<"messages">[];
    for (const m of open) await ctx.db.patch(m._id, { awaitingAnswer: false });
    return { closed: open.length };
  },
});

/** Close one open question by its dedupe key (a question that became moot), leaving any other open. */
export const closeOpenByKey = internalMutation({
  args: { creatorId: v.id("creators"), dedupeKey: v.string() },
  handler: async (ctx, a): Promise<{ closed: number }> => {
    const open = (await ctx.db.query("messages").withIndex("by_creator_and_awaiting", (q) => q.eq("creatorId", a.creatorId).eq("awaitingAnswer", true)).collect()) as Doc<"messages">[];
    const moot = open.filter((m) => m.dedupeKey === a.dedupeKey);
    for (const m of moot) await ctx.db.patch(m._id, { awaitingAnswer: false });
    return { closed: moot.length };
  },
});

/** The one open question, if there is one. */
export const openQuestion = internalQuery({
  args: { creatorId: v.id("creators") },
  handler: async (ctx, args): Promise<Doc<"messages"> | null> =>
    await ctx.db
      .query("messages")
      .withIndex("by_creator_and_awaiting", (q) =>
        q.eq("creatorId", args.creatorId).eq("awaitingAnswer", true),
      )
      .first(),
});

/**
 * Recent history, newest last — the shape a context block wants.
 *
 * Both surfaces read this. The web transcript and the Telegram thread are the
 * same rows, so they can never disagree about what she said.
 */
export const recentHistory = internalQuery({
  args: { creatorId: v.id("creators"), limit: v.optional(v.number()) },
  handler: async (ctx, args): Promise<Doc<"messages">[]> => {
    const rows = await ctx.db
      .query("messages")
      .withIndex("by_creator_and_ts", (q) =>
        q.eq("creatorId", args.creatorId),
      )
      .order("desc")
      .take(args.limit ?? 50);
    return rows.reverse();
  },
});

/**
 * How many proactive messages went out today — the counter behind
 * `proactiveMessagesPerDay`.
 *
 * Counts real rows rather than a tally, for the same reason the post budget
 * does: a lost decrement shouldn't quietly grant her another interruption.
 */
export const proactiveSentToday = internalQuery({
  args: { creatorId: v.id("creators"), now: v.optional(v.number()) },
  handler: async (ctx, args): Promise<number> => {
    const now = args.now ?? Date.now();
    // ⚠️ The founder's day, not UTC. On the old boundary her daily allowance
    // reset at 20:00 local, so she could spend it during the evening and then
    // spend it again two hours later — the budget silently doubled on exactly
    // the evenings she is most active.
    const creator = (await ctx.db.get(
      args.creatorId,
    )) as Doc<"creators"> | null;
    const timezone = creator?.timezone ?? "UTC";
    const rows = await ctx.db
      .query("messages")
      .withIndex("by_creator_and_ts", (q) =>
        q.eq("creatorId", args.creatorId).gte("ts", dayScanFloor(now)),
      )
      .collect();
    return rows.filter((row) => countsTowardCap(row) && isSameDayInZone(row.ts, now, timezone)).length;
  },
});

/** Re-exported for tests and callers that need to read one row back. */
export { getMessage };

/**
 * ⭐ An unanswered question must not block her forever.
 *
 * ⚠️ **This is the bug that broke the cadence.** Measured 2026-08-10: a
 * question asked on 08-08 — *"Do you want to publish the pending draft…?"* —
 * was never answered. `askFounder` refuses a second question while one is
 * outstanding, so every ask for the next two days returned
 * `{asked: false, blockedBy}`. She woke up, sent her brief, and could not offer
 * anything. Two zero-placement days, and nothing said why.
 *
 * The invariant was already written down. `closeOpenQuestion`'s own comment
 * says: *"Invariant 8: an open question is a non-terminal state, so something
 * has to be able to end it other than an answer that may never come."* The
 * function existed. **Nothing called it.**
 *
 * ## Expiry is by the founder's DAY, not by a fixed number of hours
 *
 * The question she asks is *"shall I post this today"*, and it stops being
 * askable when today ends. A fixed TTL would either expire mid-afternoon —
 * cutting off an answer that was still coming — or survive into a day where the
 * draft it names is already stale.
 *
 * ⚠️ **Expiring is not approval.** The draft stays `pending` and unpublished.
 * All this restores is her ability to ask about something else, which is the
 * thing that was actually broken.
 */
async function expireFor(ctx: MutationCtx, creatorId: Id<"creators">, now: number): Promise<{ expired: number; question?: string }> {
  // S0: the timezone from the slim schedule row, so the fleet sweep never loads full creator documents.
  const creator = ((await ctx.db.query("schedule").withIndex("by_creator", (q) => q.eq("creatorId", creatorId)).first()) as { timezone: string } | null)
    ?? ((await ctx.db.get(creatorId)) as Doc<"creators"> | null);
  if (!creator) return { expired: 0 };
  const today = dayKeyInZone(now, creator.timezone ?? "UTC");

  const open = (await ctx.db
    .query("messages")
    .withIndex("by_creator_and_awaiting", (q) =>
      q.eq("creatorId", creatorId).eq("awaitingAnswer", true),
    )
    .collect()) as Doc<"messages">[];

  let expired = 0;
  let question: string | undefined;
  for (const row of open) {
    // Asked today, in their timezone — still live, leave it alone.
    if (dayKeyInZone(row.ts, creator.timezone ?? "UTC") === today) continue;

    await ctx.db.patch(row._id, { awaitingAnswer: false });
    expired += 1;
    question ??= row.body === undefined ? undefined : clip(row.body, 120);

    /**
     * Logged, not silent. An expiry that leaves no trace makes "she never
     * asked" and "they never answered" indistinguishable afterwards — and
     * those need different fixes.
     */
    console.warn(
      `[messages] expired an unanswered question from ${dayKeyInZone(
        row.ts,
        creator.timezone ?? "UTC",
      )} for ${creatorId} — she was blocked from asking anything else`,
    );
  }

  return { expired, question };
}

export const expireStaleQuestions = internalMutation({
  args: { creatorId: v.id("creators"), now: v.optional(v.number()) },
  handler: async (ctx, args): Promise<{ expired: number; question?: string }> =>
    await expireFor(ctx, args.creatorId, args.now ?? Date.now()),
});

/**
 * The fleet sweep — the half that was missing.
 *
 * ⚠️ `expireStaleQuestions` was written, documented and tested, and had ZERO CALLERS. So
 * an unanswered question stayed open forever and the open-question rail muted the scout
 * permanently. Found by the simulated fortnight (thirteen silent days after one ignored
 * question), confirmed on the first live creator. Nightly, bounded.
 */
export const expireStaleQuestionsAll = internalMutation({
  args: { now: v.optional(v.number()) },
  handler: async (ctx, args): Promise<{ creators: number; expired: number }> => {
    const now = args.now ?? Date.now();
    // S0: straight to the open questions (at most one per creator), not `creators.take(500)`,
    // which silently never reached creator 501.
    const open = (await ctx.db.query("messages").withIndex("by_awaiting", (q) => q.eq("awaitingAnswer", true)).collect()) as Doc<"messages">[];
    const creatorIds = [...new Set(open.map((m) => m.creatorId))];
    let expired = 0;
    let touched = 0;
    for (const creatorId of creatorIds) {
      const r = await expireFor(ctx, creatorId, now);
      if (r.expired > 0) touched += 1;
      expired += r.expired;
    }
    return { creators: touched, expired };
  },
});

/** Has a message with this dedupe key been written for this creator? */
export const exists = internalQuery({
  args: { creatorId: v.id("creators"), dedupeKey: v.string() },
  handler: async (ctx, a): Promise<boolean> =>
    Boolean(await ctx.db.query("messages").withIndex("by_creator_and_dedupe", (q) => q.eq("creatorId", a.creatorId).eq("dedupeKey", a.dedupeKey)).first()),
});

// A pairing response is requested, so it can answer a late-night signup.
// Never deliver a delayed opener over a real conversation or after a pause.
async function staleFirstText(ctx: QueryCtx, creator: Doc<"creators">, message: Doc<"messages">, now: number) {
  if (pausedByThem(creator) || creator.channel.optedOutAt !== undefined || now - message.ts > 5 * 60_000) return true;
  const rows = await ctx.db.query("messages").withIndex("by_creator_and_ts", q =>
    q.eq("creatorId", creator._id)).order("desc").take(12);
  return rows.some(row => row._creationTime > message._creationTime && !row.withdrawnAt &&
    (row.direction === "in" && row.kind !== "pairing" || row.direction === "out" && row.kind === "reply"));
}
