/**
 * One burst, one reply (2026-11-02). People text in bursts: two videos, "oh wrong ones", two more,
 * "this is for halloween", "which sound?". Adina's Halloween burst got ten replies in six minutes,
 * a review of the videos she'd said were wrong, and three more after "stop texting for a minute".
 *
 * The rules, all code:
 * - A turn waits a few seconds after their last text (SETTLE), so a burst lands before she answers.
 * - A turn whose message has a newer one behind it is skipped: the newest turn answers the whole
 *   burst (everything they sent since her last reply). Never past MAX_HOLD, so a long burst still
 *   gets answered as it goes.
 * - A reply about to go out is held the same way if they wrote again while it was being written
 *   (inside `messages.send`, so no path forgets it).
 * - "hold on" / "stop texting for a minute" (hush): anything of hers not yet delivered is withdrawn
 *   at once, she says one short line, and she starts nothing until they write again.
 *
 * Grouping never means a longer text: the reply to a burst is held to the same bubble caps
 * (core/envelope) and is told to stay short.
 */
import { v } from "convex/values";
import { internalAction, internalQuery, type MutationCtx, type QueryCtx } from "../_generated/server";
import { internalMutation } from "../lib/functions";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { callModel } from "./llm";
import { REGISTRY } from "../agent/registry";
import { asksForExample, asksForShortReply, classifyInbound } from "../agent/inbound";
import { firstAnswer } from "../onboarding/firstText";
import { isOffer } from "../partnerships/pilotChat";

/**
 * An explicit request for silence ends this exchange. It is distinct from STOP or
 * "hold on", both of which have their own handling. Require a direct request or
 * a familiar sign-off so quoted captions, safety disclosures and real tasks keep
 * their normal routes. "Don't reply to comments" isn't a request for silence here.
 */
export function asksForSilence(text: string): boolean {
  if (text.length > 180) return false;
  const line = text.toLowerCase().replace(/[’‘]/g, "'").replace(/\s+/g, " ").trim()
    .replace(/[.!\s🙏💛❤️🫶]+$/u, "");
  const request = /(?:^|[ ,.:;!—-]+)(?:(?:please|pls|plz) )?(?:(?:do not|don't|dont) (?:reply|respond|answer|text(?: me)? back|message(?: me)? back)|no (?:reply|response|answer)(?: (?:needed|required|necessary))?|(?:no need|you (?:don't|dont|do not) (?:need|have)) to (?:reply|respond|answer|text(?: me)? back))(?: (?:to )?this(?: one| message| text)?)?(?:[ ,]+(?:please|pls|plz|thanks|thank you))?$/u.exec(line);
  if (!request) return false;
  const before = line.slice(0, request.index).replace(/[.!,;:—-]+/g, " ").replace(/\s+/g, " ").trim();
  return !before || /^(?:(?:ok(?:ay)?|thanks(?: maya)?|thank you|got it|bye|all good|that's all|good ?night|night|gn|sorted|logging off|(?:i'm |im )?(?:going|heading|off) to (?:bed|sleep))\s*){1,4}$/u.test(before);
}

/** Inbound kinds that make up a burst. Taps, reactions and pairing are signals, never part of one. */
export const BURST_KINDS: ReadonlySet<string> = new Set(["inbound", "file", "share"]);

/** How long after their last text a turn waits, so the rest of the burst can land. */
export const SETTLE_MS = { text: 7_000, file: 10_000 } as const;

/** Tests set this to 0 so a turn runs as soon as it's claimed. */
const settleScale = (): number => Number(process.env.BURST_SETTLE_SCALE ?? "1");

/** A burst older than this gets answered even if they keep typing: grouping must never become silence. */
export const MAX_HOLD_MS = 3 * 60_000;

/** After "hold on", she starts nothing for this long unless they write again. */
export const HUSH_MS = 6 * 3_600_000;

/** The one line she says to a hush. */
export const HUSH_REPLY = "Got it, I'll wait for you.";

type Row = Pick<Doc<"messages">, "_id" | "direction" | "kind" | "ts"> & { withdrawnAt?: number; memoryExcludedAt?: number; contactEpoch?: number };

const silentEnd = (m: Row) => m.direction === "in" && m.kind === "no_reply" && m.withdrawnAt === undefined;
const inBurst = (m: Row) => m.direction === "in" && m.withdrawnAt === undefined && m.memoryExcludedAt === undefined && BURST_KINDS.has(m.kind ?? "inbound");

/** Pure: their messages since her last outbound, up to and including the target (oldest first). */
export function burstOf<T extends Row>(rowsAsc: T[], targetId: Id<"messages">): T[] {
  const end = rowsAsc.findIndex((m) => m._id === targetId);
  if (end < 0) return [];
  let start = end;
  while (start > 0) {
    const prev = rowsAsc[start - 1];
    if ((prev.direction === "out" && !prev.withdrawnAt) || silentEnd(prev)) break;
    start--;
  }
  return rowsAsc.slice(start, end + 1).filter(m => inBurst(m) && (m.contactEpoch??0)===(rowsAsc[end].contactEpoch??0));
}

export type TurnDecision = { act: "run" } | { act: "wait"; ms: number } | { act: "skip"; reason: string };

/**
 * Pure: should this turn run now, wait for the rest of the burst, or leave it to the newer turn?
 * A command ("stop", "delete my account") always runs on its own.
 */
export function turnDecision(i: { target: Row; newer: Row[]; burstStartTs: number; now: number; command: boolean }): TurnDecision {
  if (silentEnd(i.target) || (!i.command && inBurst(i.target) && i.newer.some(silentEnd)))
    return { act: "skip", reason: "they asked for no reply" };
  if (!inBurst(i.target)) return { act: "run" };
  const fresh = i.now - i.burstStartTs < MAX_HOLD_MS;
  if (!i.command && fresh && i.newer.some(inBurst)) return { act: "skip", reason: "a newer message answers the burst" };
  const settle = (i.target.kind === "file" ? SETTLE_MS.file : SETTLE_MS.text) * settleScale();
  const age = i.now - i.target.ts;
  // A vendor's timestamp can run ahead of ours: never wait longer than one settle.
  if (!i.command && settle > 0 && age < settle) return { act: "wait", ms: Math.min(settle, settle - age) };
  return { act: "run" };
}

/** Pure: a reply to `answering` is stale if they've written again since, inside a fresh burst. */
export function superseded(i: { answering: Row; newer: Row[]; burstStartTs: number; now: number }): boolean {
  return silentEnd(i.answering) || i.newer.some(silentEnd)
    || (i.now - i.burstStartTs < MAX_HOLD_MS && i.newer.some(inBurst));
}

async function around(ctx: QueryCtx | MutationCtx, messageId: Id<"messages">): Promise<{ target: Doc<"messages">; burst: Doc<"messages">[]; newer: Doc<"messages">[] } | null> {
  const target = (await ctx.db.get(messageId)) as Doc<"messages"> | null;
  if (!target) return null;
  const before = (await ctx.db.query("messages").withIndex("by_creator_and_ts", (q) => q.eq("creatorId", target.creatorId).lte("ts", target.ts)).order("desc").take(30)) as Doc<"messages">[];
  const newer = (await ctx.db.query("messages").withIndex("by_creator_and_ts", (q) => q.eq("creatorId", target.creatorId).gt("ts", target.ts)).take(30)) as Doc<"messages">[];
  const asc=before.reverse();
  // Two vendor events can carry the same millisecond. Break ties by storage order.
  const position = asc.findIndex(m=>m._id===target._id);
  const tied = position<0 ? [] : asc.slice(position+1);
  return { target, burst: burstOf(asc, target._id), newer:[...tied,...newer] };
}

/** The latest displayed choices on this phone, bounded by the original one-day
 * expiry. Inspect storage order as well as provider time. An older webhook with
 * a newer arrival time must not authorize a choice they could not have seen.
 * The same checks apply just before a queued button is allowed to run. */
export const PHONE_MENU_TTL_MS = 24 * 60 * 60_000;
const independentTap = (id: string) => /^idea:[^:]+:(?:shotlist|save|notme|frames|blocknow)$/.test(id);

export async function phoneMenu(
  ctx: QueryCtx | MutationCtx,
  creatorId: Id<"creators">,
  now: number,
  sentAt: number,
  selection?: Doc<"messages">,
): Promise<Doc<"messages"> | null> {
  const owner = await ctx.db.get(creatorId);
  if (!owner || owner.plan.status === "deleting" || !owner.channel.paired ||
      owner.channel.kind !== "imessage" || owner.channel.optedOutAt !== undefined) return null;
  const recent = await ctx.db.query("messages").withIndex("by_creator", q => q.eq("creatorId", creatorId))
    .order("desc").take(32);
  let start = 0;
  if (selection) {
    const index = recent.findIndex(row => row._id === selection._id);
    if (index < 0 || selection.withdrawnAt !== undefined || selection.memoryExcludedAt !== undefined ||
        (selection.contactEpoch ?? 0) !== (owner.contactEpoch ?? 0)) return null;
    // A newer correction, STOP or change of subject supersedes a pending
    // confirmation. Distinct idea tasks can be requested in quick succession.
    if (!independentTap(selection.body) && recent.slice(0, index).some(row => row.direction === "in")) return null;
    start = index + 1;
  }
  const before = recent.slice(start).filter(row => row.surface === "imessage");
  const prompt = before.find(row => row.direction === "out");
  if (!prompt?.buttons?.length || prompt.deliveredAt === undefined || prompt.withdrawnAt !== undefined ||
      prompt.failedReceiptAt !== undefined || prompt.deliveryError !== undefined || prompt.heldReason !== undefined ||
      (prompt.contactEpoch ?? 0) !== (owner.contactEpoch ?? 0) || prompt.ts < (owner.channel.pairedAt ?? 0) ||
      prompt.deliveredAt < now - PHONE_MENU_TTL_MS || prompt.deliveredAt > now ||
      !Number.isFinite(sentAt) || sentAt < prompt.deliveredAt) return null;
  const inBetween = before.slice(0, before.indexOf(prompt));
  if (inBetween.length && (!prompt.buttons.every(b => independentTap(b.id)) ||
      !inBetween.every(m => m.kind === "button" && prompt.buttons?.some(b => b.id === m.body)))) return null;
  if (selection && !prompt.buttons.some(b => b.id === selection.body)) return null;
  return prompt;
}

/** For the turn's dispatcher: run, wait, or skip. */
export const decide = internalQuery({
  args: { messageId: v.id("messages"), now: v.number() },
  handler: async (ctx, a): Promise<TurnDecision> => {
    const r = await around(ctx, a.messageId);
    if (!r) return { act: "run" };
    if (r.target.surface === "imessage" && r.target.kind === "button") {
      const live = await phoneMenu(ctx, r.target.creatorId, a.now, r.target.ts, r.target);
      if (!live) return { act: "skip", reason: "the phone choice is no longer current" };
      // Leave room for an immediate correction before an action such as booking.
      const settle = Math.round(1_500 * settleScale());
      const age = Math.max(0, a.now - r.target._creationTime);
      if (!independentTap(r.target.body) && settle > age) return { act: "wait", ms: Math.ceil(settle - age) };
    }
    const command = r.target.kind === "inbound" && classifyInbound({ text: r.target.body, kind: "inbound", handles: {} }).route === "command";
    const until = Math.max(0,...r.burst.map(m=>m.draftIncomingUntil??0));
    if (!command && until>a.now && !r.newer.some(inBurst)) return {act:"wait",ms:Math.min(4000,until-a.now)};
    return turnDecision({ target: r.target, newer: r.newer, burstStartTs: r.burst[0]?.ts ?? r.target.ts, now: a.now, command });
  },
});

/** The held check inside `messages.send`. */
export async function replySuperseded(ctx: MutationCtx, answering: Id<"messages">, now: number): Promise<boolean> {
  const r = await around(ctx, answering);
  if (!r || r.target.direction !== "in") return false;
  if (r.target.memoryExcludedAt!==undefined || r.target.withdrawnAt!==undefined) return true;
  return superseded({ answering: r.target, newer: r.newer, burstStartTs: r.burst[0]?.ts ?? r.target.ts, now });
}

/** A queued reply can outlive its input. A new text between bubbles should stop
 * the tail, without interfering with an independent file, menu or command task. */
export async function interruptedReply(ctx: MutationCtx, row: Doc<"messages">): Promise<boolean> {
  if (!row.answering || row.proactive || row.surface !== "imessage") return false;
  // The offer handler intentionally hides the pasted text from recall as
  // soon as it queues its fixed, redacted review. Still cancel on withdrawal,
  // ownership changes, or a newer text, exactly like a regular reply.
  const review = row.kind === "offer_review" && row.dedupeKey === "pilot-deals:" + row.answering;
  if (row.kind !== "reply" && !review) return false;
  const r = await around(ctx, row.answering);
  if (!r || r.target.creatorId !== row.creatorId || r.target.direction !== "in"
    || (!review && r.target.memoryExcludedAt !== undefined) || r.target.withdrawnAt !== undefined) return true;
  if (r.target.kind !== "inbound") return false;
  if (classifyInbound({ text: r.target.body, kind: "inbound", handles: {} }).route === "command") return false;
  // Storage order handles equal vendor timestamps. A long burst already present
  // at admission still follows MAX_HOLD_MS. Only new arrivals interrupt delivery.
  return r.newer.some(m => (inBurst(m) || silentEnd(m)) && m._creationTime > row._creationTime);
}

/** The whole burst a turn answers: oldest first, with what each one was. */
export const burstFor = internalQuery({
  args: { messageId: v.id("messages") },
  handler: async (ctx, a): Promise<Array<{ id: Id<"messages">; kind: string; body: string; fileMime: string | null; hasFile: boolean; ts: number }>> => {
    const r = await around(ctx, a.messageId);
    if (!r) return [];
    return r.burst.map((m) => ({ id: m._id, kind: m.kind ?? "inbound", body: m.body, fileMime: m.fileMime ?? null, hasFile: Boolean(m.fileId || m.draftIssue || m.draftIncomingUntil), ts: m.ts }));
  },
});

/** Pure: is this a video they sent (a draft), as opposed to a photo, a voice note or a text? */
export function isVideo(m: { kind: string; fileMime: string | null; hasFile: boolean }): boolean {
  return m.kind === "file" && m.hasFile && (m.fileMime ?? "").toLowerCase().startsWith("video/");
}

/** Pure: the burst as she reads it, videos numbered in the order they came. */
export function burstTranscript(burst: Array<{ kind: string; body: string; fileMime: string | null; hasFile: boolean }>): string {
  let n = 0;
  return burst.map((m) => {
    if (isVideo(m)) { n++; return `[video ${n}]${m.body.trim() ? ` ${m.body.trim()}` : ""}`; }
    if (m.kind === "file") return `[a file]${m.body.trim() ? ` ${m.body.trim()}` : ""}`;
    return m.body.trim();
  }).filter(Boolean).join("\n");
}

// ------------------------------------------------------------------ hush

/** Only a complete, direct request can change who starts a conversation.
 * A quote, a temporary limit or a second task needs the normal reader. */
export function asksForOnDemand(text: string): boolean {
  if (text.length > 120) return false;
  const line = text.trim().toLowerCase().replace(/’/g, "'").replace(/\s+/g, " ")
    .replace(/^(?:maya,? )?(?:(?:can|could|would) you )?(?:(?:please|pls) )?/, "")
    .replace(/(?:,? (?:please|pls|thanks))?[.!?]*$/, "");
  return /^(?:(?:only (?:text|message|ping) me|(?:text|message|ping) me only) (?:when|if) i ask|(?:don't|dont|do not) (?:text|message|ping) me unless i ask)$/.test(line);
}

/** A recurring limit belongs to the settings handler, not the temporary hold. */
function asksForSchedule(text: string): boolean {
  if (asksForOnDemand(text)) return true;
  const line = text.toLowerCase().replace(/’/g, "'").replace(/\s+/g, " ");
  if (/\b(?:wait|hold on|stop|pause|brb|one sec|give me)\b/.test(line)) return false;
  return /\b(?:texts?|messages?|ping|check in)(?: me)? (?:before \d|after \d|between \d|(?:more|less)(?: often)?\b|(?:only )?(?:once|twice) (?:a|per) (?:day|week)\b|daily\b|weekly\b)/.test(line);
}

/** A creator can ask for silence in a video and still need an answer.
 * Remove only timing cues for the edit. A separate "wait" or "hold on"
 * in the same text still gets the normal interruption check. */
function filmingConstraint(text: string): boolean {
  const line = text.toLowerCase().replace(/’/g, "'").replace(/\s+/g, " ");
  const rest = line.replace(/\bwait for (?:the |a )?(?:reveal|beat|drop|chorus)\b/g, "");
  const quietVideo = /\b(?:no|without) (?:voice(?:[ -]?over)?|vo|talking|speaking|dialogue)\b/.test(line);
  if (rest === line && !quietVideo) return false;
  if (/\b(?:wait+|stop+|pause|hold (?:on|up)|brb|be right back|sh+|quiet|hush|not now|later|until|one sec(?:ond)?|(?:a|one) min(?:ute)?)\b/.test(rest)) return false;
  if (/\b(?:texting|messaging|reply|respond|answer|don't|dont|do not|talking to)\b/.test(rest)) return false;
  if (/\b(?:give me|gimme|need|for) (?:\w+ )?(?:a bit|a moment|\d+|secs?|seconds?|mins?|minutes?)\b/.test(rest)) return false;
  return true;
}

/** Pure: worth asking the model? Only a short text, while she's mid-reply or just replied. */
export function mightBeHush(text: string, busy: boolean): boolean {
  const t = text.trim();
  return busy && t.length > 0 && t.length <= 80 && !/https?:\/\//i.test(t) &&
    !asksForSchedule(t) && !filmingConstraint(t) && !asksForExample(t) && !asksForShortReply(t);
}

export const HUSH_PROMPT = `A TikTok creator is texting their assistant. Answer yes only if they want the assistant to pause texting them now ("stop texting for a minute", "hold on", "one sec", "wait", "shh", "brb", "give me a sec", including typos). Filming constraints, time budgets, captions and timing a shot are no. "No talking", "no voice", "wait for the reveal" and "first shot only, five minutes" describe the video. If they separately ask you to wait, answer yes. Otherwise or if unsure answer no. Answer ONE word: yes or no.`;

/** Is she writing or sending to them right now (a turn in flight, or a reply in the last few minutes)? */
export const busyWith = internalQuery({
  args: { creatorId: v.id("creators"), now: v.number() },
  handler: async (ctx, a): Promise<boolean> => {
    const jobs = (await ctx.db.query("jobs").withIndex("by_creator_and_createdAt", (q) => q.eq("creatorId", a.creatorId)).order("desc").take(20)) as Doc<"jobs">[];
    if (jobs.some((j) => (j.kind === "converse" || j.kind === "deliver_message") && (j.status === "queued" || j.status === "running"))) return true;
    const last = (await ctx.db.query("messages").withIndex("by_creator_and_ts", (q) => q.eq("creatorId", a.creatorId).gte("ts", a.now - 3 * 60_000)).take(30)) as Doc<"messages">[];
    return last.some((m) => m.direction === "out");
  },
});

/** Withdraw everything of hers not yet delivered, and hold her first texts until they write. */
export const hush = internalMutation({
  args: { creatorId: v.id("creators"), messageId: v.id("messages"), now: v.number() },
  handler: async (ctx, a): Promise<{ withdrawn: number }> => {
    const rows = (await ctx.db.query("messages").withIndex("by_creator_and_ts", (q) => q.eq("creatorId", a.creatorId).gte("ts", a.now - 30 * 60_000)).collect()) as Doc<"messages">[];
    let withdrawn = 0;
    for (const m of rows) {
      if (m.direction !== "out" || m.deliveredAt || m.withdrawnAt) continue;
      await ctx.db.patch(m._id, { withdrawnAt: a.now, deliveryError: "withdrawn: they asked her to wait" });
      withdrawn++;
    }
    await ctx.db.patch(a.creatorId, { hushedAt: a.now, hushMessageId: a.messageId });
    return { withdrawn };
  },
});

/** Has this row been withdrawn (checked between the texts of one row, too)? */
export const isWithdrawn = internalQuery({
  args: { messageId: v.id("messages") },
  handler: async (ctx, a): Promise<boolean> => Boolean(((await ctx.db.get(a.messageId)) as Doc<"messages"> | null)?.withdrawnAt),
});

/** Pure: is she holding her own texts because they said "hold on"? Anything they write after lifts it. */
export function hushed(c: Pick<Doc<"creators">, "hushedAt">, lastInboundTs: number | null, now: number): boolean {
  if (!c.hushedAt || now - c.hushedAt >= HUSH_MS) return false;
  return lastInboundTs === null || lastInboundTs <= c.hushedAt;
}

/**
 * Every inbound text door calls this right after recording the message. Cheap: one tiny model call,
 * and only for a short text while she's busy with them. Never throws into the door.
 */
export const checkHush = internalAction({
  args: { creatorId: v.id("creators"), messageId: v.id("messages"), text: v.string() },
  handler: async (ctx, a): Promise<{ hush: boolean }> => {
    try {
      // A complete literal filming subject cannot be a request to pause.
      // Skip the secondary model for that closed grammar only. A refusal,
      // qualifier we don't recognize or additional sentence still gets checked.
      const point = firstAnswer(a.text);
      if (point && "scene" in point) return { hush: false };
      const busy = await ctx.runQuery(internal.core.burst.busyWith, { creatorId: a.creatorId, now: Date.now() });
      if (!mightBeHush(a.text, busy) || isOffer(a.text)) return { hush: false };
      // A forget command must not send the detail back through a classifier.
      const route = classifyInbound({ text: a.text, kind: "inbound", handles: {} });
      if (route.route === "command" && route.command === "forget") return { hush: false };
      const r = await callModel(ctx, { creatorId: a.creatorId, purpose: "hush_check", model: REGISTRY.screener.primary, messages: [{ role: "system", content: HUSH_PROMPT }, { role: "user", content: a.text.slice(0, 200) }], temperature: 0, maxTokens: 3, apiKey: process.env.OPENROUTER_API_KEY ?? "" });
      if (!r.ok || !r.content.trim().toLowerCase().startsWith("yes")) return { hush: false };
      const w = await ctx.runMutation(internal.core.burst.hush, { creatorId: a.creatorId, messageId: a.messageId, now: Date.now() });
      console.log(`[burst] hush for ${a.creatorId}: withdrew ${w.withdrawn}`);
      return { hush: true };
    } catch (e) {
      console.error(`[burst] hush check failed for ${a.creatorId}: ${String(e)}`);
      return { hush: false };
    }
  },
});

/** For the turn: was this message the hush? */
export const isHushMessage = internalQuery({
  args: { creatorId: v.id("creators"), messageId: v.id("messages") },
  handler: async (ctx, a): Promise<boolean> => ((await ctx.db.get(a.creatorId)) as Doc<"creators"> | null)?.hushMessageId === a.messageId,
});
