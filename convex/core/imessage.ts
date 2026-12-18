import { betaPermission } from "./aiConsent";
import { DAY_MS, DRAFT_DAYS } from "../lib/cutList";
import { asksForSilence, phoneMenu, PHONE_MENU_TTL_MS } from "./burst";
/**
 * The phone-number channel (plan §23, Sprint 6): iMessage, RCS and SMS through Claw
 * Messenger. Everything on this side of the vendor client: who a phone belongs to, the
 * inbound record, pairing by texting first, the menu line that stands in for buttons, the
 * tapback map, delivery of one row, and the same dispatch to `converse` the Telegram door
 * uses. The gate, the cap, quiet hours and the one open question never learn which app a
 * creator is in.
 */

import { v } from "convex/values";
import { internalAction, internalQuery, type ActionCtx } from "../_generated/server";
import { internalMutation } from "../lib/functions";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { splitParts } from "./envelope";
import { normalizePhone, type ClawReactionType, type ClawService } from "../integrations/claw/client";
import { PAUSE, RESUME, pauseCreator } from "./paused";
import { isOptOutKeyword } from "../integrations/linq/client";

/**
 * X1: which vendor carries the phone channel on this deployment. Linq direct when its key is set,
 * else Claw (Linq's reseller) as before; null when neither is configured.
 */
export function phoneVendor(): "linq" | "claw" | null {
  if (process.env.LINQ_API_KEY) return "linq";
  if (process.env.CLAW_API_KEY) return "claw";
  return null;
}

/** What she says once after an opt-out keyword: the one send Linq lets through (`override_optout`). */
export const OPT_OUT_REPLY = "I’ll stop texting you first, including reminders. Text RESUME to turn them back on.";
/** The contact card is offered at most this often per chat (Linq: once a day after the first outbound). */
export const CARD_SHARE_EVERY_MS = 24 * 60 * 60_000;

/** A menu (the buttons of an outbound) is answerable for this long; after that a "1" is just text. */
export const MENU_TTL_MS = PHONE_MENU_TTL_MS;
/** A photo, a voice note or a draft bigger than this is not fetched; she says so instead. */
export const ATTACHMENT_MAX_BYTES = 150 * 1024 * 1024; // iMessage sends phone videos at full quality; downloaded in Node (core/bigMedia)

/* -------------------------------------------------------------------------- */
/* Pure                                                                         */
/* -------------------------------------------------------------------------- */

/** The one plain line that replaces an inline keyboard. Numbers first, the labels as they were, an out. */
export function menuLine(buttons: Array<{ id: string; label: string }>): string {
  if (!buttons.length) return "";
  const yesNo = buttons.length === 2 && /:yes$/.test(buttons[0].id) && /:no$/.test(buttons[1].id);
  if (yesNo) return `(reply yes or no, or just tell me)`;
  return `(reply ${buttons.map((b, i) => `${i + 1} for ${b.label}`).join(", ")}, or just tell me)`;
}

/**
 * A bare number, a yes/no on a yes/no menu, or the exact label of the most recent menu is a
 * tap; anything else is text for the classifier. A menu, not intent detection.
 */
export function menuPick(text: string, buttons: Array<{ id: string; label: string }> | undefined): string | null {
  if (!buttons?.length) return null;
  const t = text.trim().toLowerCase().replace(/[.!?,;:)\s]+$/g, "").replace(/^[(\s]+/, "");
  const n = /^\d{1,2}$/.test(t) ? Number(t) : NaN;
  if (Number.isInteger(n) && n >= 1 && n <= buttons.length) return buttons[n - 1].id;
  const yesNo = buttons.length === 2 && /:yes$/.test(buttons[0].id) && /:no$/.test(buttons[1].id);
  if (yesNo) {
    if (/^(yes|yeah|yep|yup)$/.test(t)) return buttons[0].id;
    if (/^(book it|block it)$/.test(t) && /^block:/.test(buttons[0].id)) return buttons[0].id;
    if (/^(no|nope|nah|not now|skip)$/.test(t)) return buttons[1].id;
  }
  const byLabel = buttons.find((b) => b.label.trim().toLowerCase() === t);
  return byLabel ? byLabel.id : null;
}

/**
 * A tapback → the emoji the reaction path already understands, or null when it is nothing
 * (emphasize, question, unknown). A thumbs-down is the one that means "not me".
 */
export function reactionEmoji(reactionType: ClawReactionType | "unknown", emoji: string | null, added: boolean): string | null {
  if (!added) return "removed";
  switch (reactionType) {
    case "love": return "❤";
    case "like": return "👍";
    case "laugh": return "😂";
    case "dislike": return "👎";
    case "custom": return emoji && emoji.length <= 8 ? emoji : null;
    default: return null;
  }
}

/** The lines this deployment texts from (`LINQ_LINE_NUMBER`, one or a comma list). The first is where new people go. */
export function configuredLines(env: Record<string, string | undefined> = process.env): string[] {
  return (env.LINQ_LINE_NUMBER ?? env.CLAW_LINE_NUMBER ?? "").split(",").map((x) => x.trim()).filter(Boolean);
}

/**
 * Pure: Maya's number for this person. The line saved at signup wins only while it's still one of ours: a line
 * we've retired (2026-10: the old sandbox line) is never handed out again, so a tester isn't sent to a dead
 * number. `stale` says the saved line should be replaced on their account.
 */
export function herLine(saved: string | undefined, lines: string[]): { line: string | null; stale: boolean } {
  if (!lines.length) return { line: saved ?? null, stale: false }; // nothing configured to check against
  if (saved && lines.includes(saved)) return { line: saved, stale: false };
  return { line: lines[0], stale: Boolean(saved) };
}

/** The `sms:` link that opens Messages with the pairing text prefilled. iOS wants `&body=`, Android `?body=`; both read the other. Pure. */
/** The first text the Text Maya button writes for them (operator, 2026-11-23: "START" and a 48-character id read like a machine). */
export function pairingText(token: string): string {
  return isPairingCode(token) ? `hey Maya! 👋 (code ${token})` : `START ${token}`;
}

/** Six characters people can read back: no 0/O, 1/I/L. */
export const PAIRING_CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export function isPairingCode(s: string): boolean {
  return new RegExp(`^[${PAIRING_CODE_ALPHABET}]{6}$`).test(s);
}

export function pairingSmsLink(lineNumber: string, token: string, platform: "ios" | "android" | "unknown" = "unknown"): string {
  const body = encodeURIComponent(pairingText(token));
  return platform === "android" ? `sms:${lineNumber}?body=${body}` : `sms:${lineNumber}&body=${body}`;
}

/** Their first text's pairing code: "hey Maya! 👋 (code K7P29X)" (from 2026-11-23), or "START <token>" from older links. Pure. */
export function parseStartText(text: string): string | null {
  const m = text.trim().match(/^start\s+([0-9a-f]{16,64})\s*$/i);
  if (m) return m[1].toLowerCase();
  // The generated SMS opens with "hey Maya! 👋 (code K7P29X)". Only a full
  // pairing message can move a number. Do not search captions for promo codes.
  const command = text.trim().match(/^(?:start\s+|code(?:\s*:\s*|\s+))([a-z0-9]{6})$/i);
  if (command) {
    const code = command[1].toUpperCase();
    // "start makeup" is a plausible creator request, not a pairing command.
    return isPairingCode(code) && (/\d/.test(code) || command[1] === code) ? code : null;
  }
  const prefill = text.trim().match(/^hey[ ,]+maya[!.,\s]*(?:👋\s*)?(?:\(code\s+([a-z0-9]{6})\)|code(?:\s*:\s*|\s+)([a-z0-9]{6}))$/iu);
  if (!prefill) return null;
  const code = (prefill[1] ?? prefill[2]).toUpperCase();
  return isPairingCode(code) ? code : null;
}

/* -------------------------------------------------------------------------- */
/* Rows                                                                        */
/* -------------------------------------------------------------------------- */

export const creatorByPhone = internalQuery({
  args: { phone: v.string() },
  handler: async (ctx, a): Promise<{ creatorId: Id<"creators">; paired: boolean; blocked:boolean } | null> => {
    const row = (await ctx.db.query("creators").withIndex("by_phone", (q) => q.eq("phone", a.phone)).first()) as Doc<"creators"> | null;
    return row ? {
      creatorId: row._id, paired: row.channel.paired && row.channel.kind==="imessage",
      blocked: !betaPermission(row) || row.channel.optedOutAt!==undefined || row.plan.status==="deleting",
    } : null;
  },
});

export const seenVendorMessage = internalQuery({
  args: { channelMessageId: v.string() },
  handler: async (ctx, a): Promise<boolean> => (await ctx.db.query("messages").withIndex("by_channel_message", (q) => q.eq("channelMessageId", a.channelMessageId)).first()) !== null,
});

/** Only a displayed, unanswered menu from this pairing may interpret a number or yes. */
export const liveMenu = internalQuery({
  args: { creatorId: v.id("creators"), now: v.number() },
  handler: async (ctx, a): Promise<Array<{ id: string; label: string }> | null> =>
    (await phoneMenu(ctx, a.creatorId, a.now, a.now))?.buttons ?? null,
});

const confirmationText = (text: string) =>
  /^(?:yes|yeah|yep|yup|ok(?:ay)?|k|sure|do it|maybe|book it|block it|no|nah|nope|\d{1,2})[.?!？]*$/i.test(text.trim());

function needsConfirmation(text: string, buttons: NonNullable<Doc<"messages">["buttons"]>, pick: string | null) {
  if (pick) return /[?？]\s*$/.test(text);
  const consequential = buttons.some(b => !b.id.startsWith("idea:"));
  return consequential && confirmationText(text);
}

function clarify(buttons: NonNullable<Doc<"messages">["buttons"]>) {
  if (buttons.length !== 2 || !/:yes$/.test(buttons[0].id) || !/:no$/.test(buttons[1].id))
    return "Which option did you mean?";
  if (/^block:/.test(buttons[0].id)) return "Do you want me to book that filming time?";
  if (/^shot:/.test(buttons[0].id)) return "Did you film it?";
  if (/^favpicks:/.test(buttons[0].id)) return "Do you want me to watch those creators for you?";
  if (/^lanedrift:/.test(buttons[0].id)) return "Should I widen what I look for?";
  return "Did you mean yes or no?";
}

/**
 * Record an inbound from a phone. Same rules as the Telegram door: an unknown number creates
 * nothing; a replayed vendor id is dropped; an inbound answers whatever was outstanding.
 */
export const receiveInbound = internalMutation({
  args: {
    creatorId: v.id("creators"),
    body: v.string(),
    phone: v.optional(v.string()),
    kind: v.string(), // inbound | button | reaction | file
    channelMessageId: v.string(),
    /** For a reaction: the vendor id of the message it is about. */
    aboutChannelMessageId: v.optional(v.string()),
    fileId: v.optional(v.id("_storage")),
    fileMime: v.optional(v.string()),
    ts: v.optional(v.number()),
  },
  handler: async (ctx, a): Promise<{ recorded: boolean; reason?: string; messageId?: Id<"messages">; firstOptOut?: boolean }> => {
    if (a.body.trim().length === 0 && a.kind !== "file") return { recorded: false, reason: "empty message" };
    const dup = await ctx.db.query("messages").withIndex("by_channel_message", (q) => q.eq("channelMessageId", a.channelMessageId)).first();
    if (dup) return { recorded: false, reason: "duplicate event" };
    const owner = await ctx.db.get(a.creatorId);
    if (!owner || owner.plan.status === "deleting") return { recorded: false, reason: "account unavailable" };
    if (a.phone && (owner.phone!==a.phone || !owner.channel.paired || owner.channel.kind!=="imessage"))
      return {recorded:false,reason:"phone reassigned"};
    if (!betaPermission(owner) && a.kind!=="optout") return {recorded:false,reason:"assistant permission paused"};
    if (owner.channel.optedOutAt!==undefined && a.kind!=="optout" && a.kind!=="pairing" &&
        !(a.kind==="inbound" && RESUME.test(a.body))) return {recorded:false,reason:"phone stopped"};
    // An old RESUME can arrive on a fresh webhook after STOP. Check the
    // trusted event time as well as the permission epoch used by workers.
    const lastStop=Math.max(owner.channel.optedOutAt??0,owner.messagingPausedAt??0);
    if (a.kind==="inbound" && RESUME.test(a.body) && a.ts!==undefined &&
        (!Number.isFinite(a.ts) || a.ts<lastStop || a.ts<(owner.channel.pairedAt??0))) {
      return {recorded:false,reason:"outdated resume"};
    }
    const firstOptOut = a.kind === "optout" ? await pauseCreator(ctx, owner, true, true) : false;
    if (a.kind === "inbound" && PAUSE.test(a.body)) await pauseCreator(ctx, owner, false, true);
    const messageId = await ctx.db.insert("messages", {
      creatorId: a.creatorId,
      contactEpoch: owner.contactEpoch,
      direction: "in",
      surface: "imessage",
      kind: a.kind,
      body: a.body,
      channelMessageId: a.channelMessageId,
      // The reaction path finds the reacted message by this field; on this channel it holds the vendor's id.
      telegramMessageId: a.aboutChannelMessageId,
      fileId: a.fileId,
      fileMime: a.fileMime,
      draftExpiresAt: a.fileMime?.toLowerCase().startsWith("video/") ? Date.now() + DRAFT_DAYS * DAY_MS : undefined,
      fileUniqueId: a.fileId ? a.channelMessageId : undefined,
      ts: a.ts ?? Date.now(),
    });
    const open = (await ctx.db.query("messages").withIndex("by_creator_and_awaiting", (q) => q.eq("creatorId", a.creatorId).eq("awaitingAnswer", true)).collect()) as Doc<"messages">[];
    for (const row of open) await ctx.db.patch(row._id, { awaitingAnswer: false });
    return { recorded: true, messageId, ...(firstOptOut ? { firstOptOut } : {}) };
  },
});

/**
 * X1: what the vendor told us about their chat, from any event or send: the chat id (typing, the
 * card), Linq's health (the rail's gate), the line they text. Vendor chat activity cannot grant consent.
 */
export const recordChat = internalMutation({
  args: { phone: v.string(), chatId: v.optional(v.string()), health: v.optional(v.string()), line: v.optional(v.string()), theyWrote: v.optional(v.boolean()) },
  handler: async (ctx, a): Promise<null> => {
    const c = (await ctx.db.query("creators").withIndex("by_phone", (q) => q.eq("phone", a.phone)).first()) as Doc<"creators"> | null;
    if (!c || c.plan.status==="deleting" || c.channel.kind !== "imessage") return null;
    const now = Date.now();
    await ctx.db.patch(c._id, {
      channel: {
        ...c.channel,
        ...(a.chatId ? { chatId: a.chatId } : {}),
        ...(a.health ? { health: a.health, healthAt: now } : {}),
        ...(a.line ? { line: a.line } : {}),
      },
      updatedAt: now,
    });
    return null;
  },
});

export const markOptedOut = internalMutation({
  args: { creatorId: v.id("creators") },
  handler: async (ctx, a): Promise<{ first: boolean }> => {
    const c = (await ctx.db.get(a.creatorId)) as Doc<"creators"> | null;
    if (!c) return { first: false };
    return { first: await pauseCreator(ctx, c, true) };
  },
});

export const markCardShared = internalMutation({
  args: { creatorId: v.id("creators") },
  handler: async (ctx, a): Promise<null> => {
    const c = (await ctx.db.get(a.creatorId)) as Doc<"creators"> | null;
    if (c) await ctx.db.patch(a.creatorId, { channel: { ...c.channel, cardSharedAt: Date.now() } });
    return null;
  },
});

/** A line's status or reputation changed (phone_number.status_updated): kept for the rail, and the operator hears about a bad turn. */
export const recordLine = internalMutation({
  args: { phoneNumber: v.string(), status: v.optional(v.string()), reputation: v.optional(v.string()) },
  handler: async (ctx, a): Promise<{ worse: boolean }> => {
    const key = `linq:line:${a.phoneNumber}`;
    const row = await ctx.db.query("syncState").withIndex("by_key", (q) => q.eq("key", key)).unique();
    const prev = row ? (JSON.parse(row.value) as { status: string | null; reputation: string | null }) : { status: null, reputation: null };
    const next = { status: a.status ?? prev.status, reputation: a.reputation ?? prev.reputation };
    const value = JSON.stringify(next);
    if (row) await ctx.db.patch(row._id, { value, updatedAt: Date.now() });
    else await ctx.db.insert("syncState", { key, value, updatedAt: Date.now() });
    const bad = (x: { status: string | null; reputation: string | null }) => x.status === "FLAGGED" || x.reputation === "CRITICAL" || x.reputation === "AT_RISK";
    return { worse: bad(next) && !bad(prev) };
  },
});

/** Bind every accepted part to the original owner before starting the next one.
 * The HTTP response can race a STOP, deletion, or reassignment of this number.
 * Keep a receipt for a past send but never patch the new owner's chat. */
export const linqPart = internalMutation({
  args: {
    messageId: v.id("messages"), phone: v.string(),
    vendorId: v.string(), chatId: v.string(),
    health: v.optional(v.string()), line: v.optional(v.string()),
  },
  handler: async (ctx, a): Promise<Id<"creators"> | null> => {
    const row = await ctx.db.get(a.messageId);
    if (!row || row.direction !== "out") return null;
    const c = await ctx.db.get(row.creatorId);
    if (!c || c.plan.status === "deleting") return null;
    const prior = await ctx.db.query("phoneReceipts").withIndex("by_vendor", q => q.eq("vendorId", a.vendorId)).unique();
    if (prior && (prior.messageId !== a.messageId || prior.creatorId !== row.creatorId || prior.chatId !== a.chatId)) {
      await ctx.db.patch(a.messageId, { failedReceiptAt: Date.now(), deliveryError: "conflicting delivery receipt", deliveredAt: undefined });
      return null;
    }
    if (!prior) {
      await ctx.db.insert("phoneReceipts", {
        creatorId: row.creatorId, messageId: a.messageId, vendorId: a.vendorId, chatId: a.chatId,
      });
      await ctx.db.patch(a.messageId, { channelMessageId: a.vendorId });
    }
    if (c.phone !== a.phone || !c.channel.paired || c.channel.kind !== "imessage"
      || (row.contactEpoch ?? 0) !== (c.contactEpoch ?? 0) || row.failedReceiptAt !== undefined) return null;
    if (!prior && (c.channel.chatId !== a.chatId || a.health || a.line)) {
      const now = Date.now();
      await ctx.db.patch(c._id, {
        channel: {
          ...c.channel, chatId: a.chatId,
          ...(a.health ? { health: a.health, healthAt: now } : {}),
          ...(a.line ? { line: a.line } : {}),
        },
        updatedAt: now,
      });
    }
    return row.creatorId;
  },
});

export const refusal = internalMutation({
  args: { messageId: v.id("messages"), phone: v.string() },
  handler: async (ctx, a) => {
    const row = await ctx.db.get(a.messageId);
    if (!row || row.direction !== "out") return;
    const c = await ctx.db.get(row.creatorId);
    if (c && c.plan.status !== "deleting" && c.phone === a.phone && c.channel.paired && c.channel.kind === "imessage"
      && (row.contactEpoch ?? 0) === (c.contactEpoch ?? 0)) await pauseCreator(ctx, c, true);
  },
});

/** The vendor's id of an outbound, once it is known, so a tapback on it can be found. */
export const markVendorId = internalMutation({
  args: { messageId: v.id("messages"), channelMessageId: v.string() },
  handler: async (ctx, a): Promise<null> => {
    await ctx.db.patch(a.messageId, { channelMessageId: a.channelMessageId });
    return null;
  },
});

/* -------------------------------------------------------------------------- */
/* Inbound dispatch                                                            */
/* -------------------------------------------------------------------------- */

async function queueTurn(ctx: { runMutation: (ref: never, a: never) => Promise<unknown> }, creatorId: Id<"creators">, messageId: Id<"messages">, kind: string): Promise<void> {
  await (ctx as unknown as { runMutation: (ref: typeof internal.core.jobs.enqueue, a: { kind: string; idempotencyKey: string; creatorId: Id<"creators">; payloadJson: string }) => Promise<unknown> })
    .runMutation(internal.core.jobs.enqueue, { kind: "converse", idempotencyKey: `converse:${messageId}`, creatorId, payloadJson: JSON.stringify({ messageId, kind }) });
}

/**
 * One inbound text from a phone: pairing if it is a START, a menu pick if it matches the
 * live menu, otherwise text. Every path either records a row and queues her turn or names
 * why not; nothing goes quietly nowhere.
 */
const incomingText = { from: v.string(), text: v.string(), channelMessageId: v.string(), service: v.optional(v.string()), ts: v.optional(v.number()), chatId: v.optional(v.string()), health: v.optional(v.string()) };
type Notice = { to: string; text: string; owner?: Id<"creators">; idempotencyKey: string; overrideOptout?: boolean };
type TextResult = { ok: boolean; reason?: string; notice?: Notice };

/** Persist the inbound and enqueue work in one transaction before acknowledging
 * the signed webhook. A writer finishing concurrently now sees the user's
 * correction even if the queue hasn't run yet. No provider call in this path. */
export const acceptText = internalMutation({
  args: { ...incomingText, inlineNotice: v.optional(v.boolean()) },
  handler: async (ctx, a): Promise<TextResult> => {
    let notice: Notice | undefined;
    const notify = async (message: Notice) => {
      if (a.inlineNotice) notice = message;
      else await ctx.scheduler.runAfter(0, internal.core.imessage.sendRaw, message);
    };
    const recordAndQueue = async (): Promise<TextResult> => {
      const phone = normalizePhone(a.from);
      if (!phone) return { ok: false, reason: "not a phone number" };
      if (await ctx.runQuery(internal.core.imessage.seenVendorMessage, { channelMessageId: a.channelMessageId })) return { ok: true, reason: "duplicate" };
      // X1: an exact opt-out keyword (Linq's list) stops everything to them at once, and she says so once.
      // Store STOP and invalidate the queue in the same transaction as webhook deduplication.
      if (isOptOutKeyword(a.text)) {
        const who = await ctx.runQuery(internal.core.imessage.creatorByPhone, { phone });
        if (!who?.paired) return { ok: true, reason: "opt-out from a number we don't talk to" };
        const r = await ctx.runMutation(internal.core.imessage.receiveInbound, { creatorId: who.creatorId, phone, body: a.text, kind: "optout", channelMessageId: a.channelMessageId, ts: a.ts });
        if (r.firstOptOut) await notify({ to: phone, owner:who.creatorId, text: OPT_OUT_REPLY, overrideOptout: true, idempotencyKey: `optout:${a.channelMessageId}` });
        return { ok: true, reason: r.recorded ? "opted out" : "opted out (duplicate)" };
      }
      await ctx.runMutation(internal.core.imessage.recordChat, { phone, chatId: a.chatId, health: a.health, theyWrote: true });

      // Pairing: their first text. By token when the START came through, by the number they gave us otherwise.
      const token = parseStartText(a.text);
      const known = await ctx.runQuery(internal.core.imessage.creatorByPhone, { phone });
      const silent = !token && asksForSilence(a.text);
      if (silent && !known?.paired) return { ok: true, reason: "no reply requested" };
      if (token || (known && !known.paired)) {
        const claimed = await ctx.runMutation(internal.core.pairing.claimPairingByPhone, {
          token:token??undefined, phone, service:a.service, channelMessageId:a.channelMessageId, ts:a.ts,
        });
        if (claimed.duplicate) return {ok:true,reason:"duplicate"};
        if (!claimed.paired) {
          // A failed claim talks back; silence after texting START is the worst outcome.
          await notify({ to: phone, text: `${claimed.reason ?? "that didn't work"}. head back to the app and tap Text Maya again.`, idempotencyKey: `pair-error:${a.channelMessageId}` });
          return { ok: false, reason: claimed.reason };
        }
        return { ok: true, reason: "paired" };
      }
      if (!known) {
        // No link: a link in the first text on a line raises its flagging risk (Linq best practices).
        await notify({ to: phone, text: "I don't think we've met. sign up in the Maya app and I'll meet you back here.", idempotencyKey: `stranger:${a.channelMessageId}` });
        return { ok: false, reason: "unknown number" };
      }

      if (known.blocked && !RESUME.test(a.text)) return {ok:true,reason:"phone stopped"};
      const now = Date.now();
      const prompt = silent || PAUSE.test(a.text) || RESUME.test(a.text) ? null
        : await phoneMenu(ctx, known.creatorId, now, a.ts ?? now);
      const menu = prompt?.buttons;
      const candidate = menuPick(a.text, menu);
      let unclear = menu && needsConfirmation(a.text, menu, candidate);
      // A bare reply to a missing, stale or undelivered menu must not become
      // an instruction for the model to guess at a calendar action either.
      if (!menu && !silent && confirmationText(a.text)) {
        const latest = await ctx.db.query("messages")
          .withIndex("by_creator", q => q.eq("creatorId", known.creatorId)).order("desc").first();
        unclear = latest?.surface === "imessage" && latest.direction === "out" && !!latest.buttons?.length;
      }
      const pick = unclear ? null : candidate;
      const kind = pick ? "button" : silent ? "no_reply" : "inbound";
      const r = await ctx.runMutation(internal.core.imessage.receiveInbound, { creatorId: known.creatorId, phone, body: pick ?? a.text, kind, channelMessageId: a.channelMessageId, ts: a.ts });
      if (!r.recorded || !r.messageId) return { ok: false, reason: r.reason };
      if (silent) {
        // This closes one exchange. Do not start typing, invoke a model or answer
        // with a confirmation. Late replays cannot reopen or silence a newer turn.
        const now = Date.now();
        const latest = await ctx.db.query("messages")
          .withIndex("by_creator_and_ts", q => q.eq("creatorId", known.creatorId))
          .order("desc").first();
        if (latest?._id === r.messageId && now - latest.ts < 3 * 60_000)
          await ctx.db.patch(known.creatorId, { hushedAt: now, hushMessageId: undefined });
        return { ok: true, reason: "no reply requested" };
      }
      if (unclear) {
        // One clarification at most. A second "ok" is not consent and should
        // not start a loop. The regular delivery gate can still suppress it.
        const asked = prompt?.dedupeKey?.startsWith("menu-clarify:") === true;
        await ctx.runMutation(internal.core.messages.send, {
          creatorId: known.creatorId, surface: "imessage", kind: "reply", proactive: false,
          body: !menu ? "What did you want me to do? I don’t have a current choice to confirm."
            : asked ? "Okay, I’ll leave that alone." : clarify(menu),
          buttons: asked ? undefined : menu, awaitingAnswer: !asked, answering: r.messageId,
          dedupeKey: `menu-clarify:${r.messageId}`,
        });
        await ctx.runMutation(internal.core.jobs.kick, { kind: "deliver_message" });
        return { ok: true, reason: "no menu action confirmed" };
      }
      // No premature "on it" receipt. The selected task reports its actual outcome.
      // "…is typing" while her turn runs, like Telegram's; one start lasts ~90 s (Linq). Never blocks.
      await ctx.scheduler.runAfter(0, internal.core.imessage.typing, { creatorId: known.creatorId });
      if (!pick && !PAUSE.test(a.text)) await ctx.scheduler.runAfter(0, internal.core.burst.checkHush, { creatorId: known.creatorId, messageId: r.messageId, text: a.text });
      await queueTurn(ctx as never, known.creatorId, r.messageId, kind);
      return { ok: true };
    };
    const result = await recordAndQueue();
    return notice ? { ...result, notice } : result;
  },
});

/** Existing direct callers await the raw receipt. Webhooks schedule it after commit. */
export const handleText = internalAction({
  args: incomingText,
  handler: async (ctx, a): Promise<{ ok: boolean; reason?: string }> => {
    const { notice, ...result } = await ctx.runMutation(internal.core.imessage.acceptText, { ...a, inlineNotice: true });
    if (notice) await ctx.runAction(internal.core.imessage.sendRaw, notice);
    return result;
  },
});

/** A tapback: mapped to the reaction the Telegram path already handles, or noticed and dropped. Never fails the webhook. */
export const handleReaction = internalAction({
  args: { from: v.string(), aboutChannelMessageId: v.string(), reactionType: v.string(), emoji: v.optional(v.string()), added: v.boolean(), eventId: v.optional(v.string()) },
  handler: async (ctx, a): Promise<{ ok: boolean; reason?: string }> => {
    const phone = normalizePhone(a.from);
    if (!phone) return { ok: false, reason: "not a phone number" };
    const known = await ctx.runQuery(internal.core.imessage.creatorByPhone, { phone });
    if (!known?.paired || known.blocked) return { ok: false, reason: "unknown or unpaired number" };
    const emoji = reactionEmoji(a.reactionType as ClawReactionType | "unknown", a.emoji ?? null, a.added);
    if (!emoji) return { ok: true, reason: `noticed a ${a.reactionType}, nothing to do` };
    // Linq delivers at least once: its event id makes a redelivery a duplicate. Claw has none, so the minute stands in.
    const channelMessageId = a.eventId ? `rx:${a.eventId}` : `rx:${a.aboutChannelMessageId}:${a.reactionType}:${a.added ? "on" : "off"}:${Math.floor(Date.now() / 60_000)}`;
    const r = await ctx.runMutation(internal.core.imessage.receiveInbound, { creatorId: known.creatorId, phone, body: emoji, kind: "reaction", channelMessageId, aboutChannelMessageId: a.aboutChannelMessageId });
    if (!r.recorded || !r.messageId) return { ok: false, reason: r.reason };
    await queueTurn(ctx as never, known.creatorId, r.messageId, "reaction");
    return { ok: true };
  },
});

/** An attachment (a draft, a screenshot, a voice note): fetched by URL, stored, and handed to the same file path Telegram uses. */
export const handleAttachment = internalAction({
  args: { from: v.string(), url: v.string(), mimeType: v.string(), caption: v.optional(v.string()), channelMessageId: v.string(), ts: v.optional(v.number()), chatId: v.optional(v.string()), health: v.optional(v.string()) },
  handler: async (ctx, a): Promise<{ ok: boolean; reason?: string }> => {
    const phone = normalizePhone(a.from);
    if (!phone) return { ok: false, reason: "not a phone number" };
    const known = await ctx.runQuery(internal.core.imessage.creatorByPhone, { phone });
    if (!known?.paired || known.blocked) return { ok: false, reason: "unknown or unpaired number" };
    await ctx.runMutation(internal.core.imessage.recordChat, { phone, chatId: a.chatId, health: a.health, theyWrote: true });
    if (await ctx.runQuery(internal.core.imessage.seenVendorMessage, { channelMessageId: a.channelMessageId })) return { ok: true, reason: "duplicate" };
    // Downloaded in Node: a phone video is often far more than the default runtime can hold.
    const got = await ctx.runAction(internal.core.bigMedia.fetchToStorage, { url: a.url, mimeType: a.mimeType });
    if (!got.ok) {
      await ctx.runMutation(internal.core.messages.send, { creatorId: known.creatorId, surface: "imessage", body: got.reason === "too big" ? "that one's over 150 MB, too big for me to pull in. send a shorter cut, or the link once it's posted." : "that file didn't come through. worth another try?", dedupeKey: `ingest-failed:${a.channelMessageId}`, proactive: false, kind: "reply" });
      return { ok: false, reason: got.reason };
    }
    const mime = got.mime;
    const storageId = got.storageId as Id<"_storage">;
    const r = await ctx.runMutation(internal.core.imessage.receiveInbound, { creatorId: known.creatorId, phone, body: a.caption ?? "", kind: "file", channelMessageId: a.channelMessageId, fileId: storageId, fileMime: mime, ts: a.ts });
    if (!r.recorded || !r.messageId) {
      // Two redeliveries can finish downloading together. Only the transaction winner owns its blob.
      await ctx.storage.delete(storageId).catch(() => undefined);
      return { ok:r.reason === "duplicate event", reason:r.reason };
    }
    await ctx.scheduler.runAfter(0, internal.core.imessage.typing, { creatorId: known.creatorId });
    await ctx.runMutation(internal.core.jobs.enqueue, { kind: "converse", idempotencyKey: `converse:${r.messageId}`, creatorId: known.creatorId, payloadJson: JSON.stringify({ messageId: r.messageId, kind: "file", mime }) });
    return { ok: true };
  },
});

/* -------------------------------------------------------------------------- */
/* Outbound                                                                    */
/* -------------------------------------------------------------------------- */

/** A raw text to a phone, outside the message log: pairing receipts, "I don't think we've met", the opt-out goodbye. Never for her own words. */
export const sendRaw = internalAction({
  args: { to: v.string(), owner:v.optional(v.id("creators")), text: v.string(), overrideOptout: v.optional(v.boolean()), idempotencyKey: v.optional(v.string()) },
  handler: async (ctx, a): Promise<{ ok: boolean; reason?: string }> => {
    // A menu tap, an invalid pairing code or a re-delivery cannot override
    // a later STOP. Only the one exact opt-out receipt gets an exception.
    const who=await ctx.runQuery(internal.core.imessage.creatorByPhone,{phone:a.to});
    if (a.owner && (!who?.paired || who.creatorId!==a.owner)) return {ok:false,reason:"pairing changed"};
    if (a.overrideOptout ? (!a.owner || !who?.blocked || a.text!==OPT_OUT_REPLY) : who?.blocked)
      return {ok:false,reason:"contact disabled"};
    if (phoneVendor() === "linq") {
      const { resolveLinqIdentity, sendMessage } = await import("../integrations/linq/client");
      const identity = resolveLinqIdentity()!;
      const r = await sendMessage(identity, { to: a.to, parts: [{ type: "text", value: a.text }], idempotencyKey: a.idempotencyKey ?? `raw:${a.to}:${a.text.length}:${Math.floor(Date.now() / 60_000)}`, overrideOptout: a.overrideOptout });
      return r.ok ? { ok: true } : { ok: false, reason: r.reason };
    }
    const { resolveClawIdentity, sendClawMessage } = await import("../integrations/claw/client");
    const identity = resolveClawIdentity();
    if (!identity) return { ok: false, reason: "the phone channel isn't configured" };
    const r = await sendClawMessage(identity, { to: a.to, text: a.text });
    return { ok: r.ok };
  },
});

/** Register their number on the line the moment they give it, so their first text is not refused. Linq needs none: they text first. */
export const registerPhone = internalAction({
  args: { phone: v.string() },
  handler: async (_ctx, a): Promise<{ ok: boolean; reason?: string }> => {
    if (phoneVendor() === "linq") {
      // Onboarding is the one time we pick a line (never per message): Linq's best available line for a
      // NEW person, sticky if they already have a chat. Kept on the creator; the pairing screen shows it.
      const { resolveLinqIdentity, availableNumber } = await import("../integrations/linq/client");
      const r = await availableNumber(resolveLinqIdentity()!, a.phone);
      if (!r.ok) return { ok: false, reason: `couldn't pick a line: ${r.reason}` };
      await _ctx.runMutation(internal.core.imessage.recordChat, { phone: a.phone, line: r.phoneNumber });
      return { ok: true };
    }
    const { resolveClawIdentity, registerClawRoute } = await import("../integrations/claw/client");
    const identity = resolveClawIdentity();
    if (!identity) return { ok: false, reason: "the phone channel isn't configured on this deployment" };
    return await registerClawRoute(identity, a.phone);
  },
});

/** "…is typing" while her turn runs (Linq, iMessage only). Best effort; never blocks the turn. */
export const typing = internalAction({
  args: { creatorId: v.id("creators") },
  handler: async (ctx, a): Promise<{ ok: boolean; reason?: string }> => {
    if (phoneVendor() !== "linq") return { ok: false, reason: "typing is a Linq feature" };
    const chat = await ctx.runQuery(internal.core.imessage.chatOf, { creatorId: a.creatorId });
    if (!chat?.chatId || chat.optedOut) return { ok: false, reason: "no active chat" };
    const { resolveLinqIdentity, startTyping } = await import("../integrations/linq/client");
    return await startTyping(resolveLinqIdentity()!, chat.chatId);
  },
});

export const chatOf = internalQuery({
  args: { creatorId: v.id("creators") },
  handler: async (ctx, a): Promise<{ chatId: string | null; cardSharedAt: number | null; phone: string | null; optedOut: boolean } | null> => {
    const c = (await ctx.db.get(a.creatorId)) as Doc<"creators"> | null;
    return c && c.plan.status!=="deleting" && c.channel.paired ? { chatId: c.channel.chatId ?? null, optedOut: c.channel.optedOutAt !== undefined || c.messagingPausedAt !== undefined, cardSharedAt: c.channel.cardSharedAt ?? null, phone: c.phone ?? null } : null;
  },
});

/**
 * Deliver one row to a phone. Called by `deliverMessage` (the one delivery function) when the
 * row's surface is this channel. Texts go one part at a time; the menu line rides on the last;
 * an album is tried as media and reported on the row when the vendor refuses it.
 */
export const deliver = internalAction({
  args: { messageId: v.id("messages"), phone: v.string(), body: v.string(), buttons: v.optional(v.array(v.object({ id: v.string(), label: v.string() }))), frames: v.optional(v.array(v.object({ url: v.string(), caption: v.string() }))) },
  handler: async (ctx, a): Promise<{ delivered: boolean; reason?: string }> => {
    if (phoneVendor() === "linq") return await deliverLinq(ctx, a);
    const { resolveClawIdentity, sendClawMessage } = await import("../integrations/claw/client");
    const identity = resolveClawIdentity();
    if (!identity) {
      const reason = "the phone channel isn't configured";
      await ctx.runMutation(internal.core.telegram.markDelivered, { messageId: a.messageId, error: reason });
      return { delivered: false, reason };
    }
    const parts = splitParts(a.body);
    if (a.buttons?.length) parts[parts.length - 1] = `${parts[parts.length - 1]}\n${menuLine(a.buttons)}`;
    let lastId: string | null = null;
    let service: ClawService | null = null;
    for (let i = 0; i < parts.length; i++) {
      const hold = await ctx.runMutation(internal.core.messages.beforePart, { messageId: a.messageId, phone: a.phone, partial: i > 0, sentTextCount: i });
      if (hold) return { delivered: true, reason: hold };
      const r = await sendClawMessage(identity, { to: a.phone, text: parts[i] });
      if (!r.ok) {
        const reason = `${r.reason}${i > 0 ? ` (after ${i} of ${parts.length} texts)` : ""}`;
        await ctx.runMutation(internal.core.telegram.markDelivered, { messageId: a.messageId, error: reason, ...(lastId ? { telegramMessageId: lastId } : {}) });
        // The first part failing is a failed delivery (the job retries); a later part is partial, never re-sent.
        return i > 0 ? { delivered: true, reason } : { delivered: false, reason: r.retryable ? reason : `${reason} (not retryable)` };
      }
      lastId = r.messageId;
      service = r.service ?? service;
      if (i < parts.length - 1) await new Promise((res) => setTimeout(res, 900));
      if (i < parts.length - 1 && (await ctx.runQuery(internal.core.burst.isWithdrawn, { messageId: a.messageId }))) break;
    }
    if (a.frames?.length) {
      const hold = await ctx.runMutation(internal.core.messages.beforePart, { messageId: a.messageId, phone: a.phone, partial: true });
      if (hold) return { delivered: true, reason: hold };
      const album = await sendClawMessage(identity, { to: a.phone, text: a.frames.map((f) => f.caption).join(" · ").slice(0, 900), mediaUrls: a.frames.map((f) => f.url) });
      if (!album.ok) {
        await ctx.runMutation(internal.core.telegram.markDelivered, { messageId: a.messageId, error: `${album.reason} (album, after ${parts.length} text${parts.length === 1 ? "" : "s"})`, ...(lastId ? { telegramMessageId: lastId } : {}) });
        return { delivered: true, reason: album.reason };
      }
    }
    await ctx.runMutation(internal.core.telegram.markDelivered, { messageId: a.messageId, ...(lastId ? { telegramMessageId: lastId } : {}) });
    if (lastId) await ctx.runMutation(internal.core.imessage.markVendorId, { messageId: a.messageId, channelMessageId: lastId });
    if (service) console.log(`[imessage] delivered ${a.messageId} as ${service}`);
    return { delivered: true };
  },
});

/**
 * X1: one row through Linq. One message per text part (Linq rejects consecutive text parts), each
 * with an idempotency key from the row and the part, so a retried job can never text twice; no
 * `from`, so Linq picks and fails over the line. Storyboard frames go as one text + media message.
 * After the first successful part: the chat id and health are kept, and the contact card is offered
 * at most once a day. An opt-out refusal (2024) is honoured and marked, never retried.
 */
/** Pure: how long to type before the next bubble, from its length (a short one is quick, a long one takes a few seconds). */
export function partGapMs(next: string): number {
  return Math.max(1_100, Math.min(4_500, 500 + 30 * next.length));
}
/** Tests set this to 0 so the suite doesn't sit through real pauses. */
const PART_GAP_SCALE = (): number => Number(process.env.PART_GAP_SCALE ?? "1");

async function deliverLinq(
  ctx: ActionCtx,
  a: { messageId: Id<"messages">; phone: string; body: string; buttons?: Array<{ id: string; label: string }>; frames?: Array<{ url: string; caption: string }> },
): Promise<{ delivered: boolean; reason?: string }> {
  const { resolveLinqIdentity, sendMessage, shareContactCard, startTyping } = await import("../integrations/linq/client");
  const identity = resolveLinqIdentity()!;
  const parts = splitParts(a.body);
  if (a.buttons?.length) parts[parts.length - 1] = `${parts[parts.length - 1]}\n${menuLine(a.buttons)}`;
  const sends: Array<{ key: string; parts: Array<{ type: "text"; value: string } | { type: "media"; url: string }> }> = parts.map((t, i) => ({ key: `${a.messageId}:${i}`, parts: [{ type: "text" as const, value: t }] }));
  if (a.frames?.length) sends.push({ key: `${a.messageId}:frames`, parts: [{ type: "text", value: a.frames.map((f) => f.caption).join(" · ").slice(0, 900) }, ...a.frames.map((f) => ({ type: "media" as const, url: f.url }))] });
  let lastId: string | null = null;
  let chatId: string | null = null;
  let owner: Id<"creators"> | null = null;
  for (let i = 0; i < sends.length; i++) {
    const hold = await ctx.runMutation(internal.core.messages.beforePart, { messageId: a.messageId, phone: a.phone, partial: i > 0, sentTextCount: i });
    if (hold) return { delivered: true, reason: hold };
    const r = await sendMessage(identity, { to: a.phone, parts: sends[i].parts, idempotencyKey: sends[i].key });
    if (!r.ok) {
      if (r.kind === "opted_out") await ctx.runMutation(internal.core.imessage.refusal, { messageId: a.messageId, phone: a.phone });
      const reason = `${r.reason}${r.retryAfterS ? ` (retry after ${r.retryAfterS}s)` : ""}${i > 0 ? ` (after ${i} of ${sends.length} texts)` : ""}`;
      await ctx.runMutation(internal.core.telegram.markDelivered, { messageId: a.messageId, error: reason, ...(lastId ? { telegramMessageId: lastId } : {}) });
      // The first part failing is a failed delivery (the job retries, and the key makes a retry safe); a later part is partial.
      return i > 0 ? { delivered: true, reason } : { delivered: false, reason: r.retryable ? reason : `${reason} (not retryable)` };
    }
    lastId = r.messageId;
    chatId = r.chatId;
    owner = await ctx.runMutation(internal.core.imessage.linqPart, {
      messageId: a.messageId, phone: a.phone, vendorId: lastId, chatId,
      ...(r.health ? { health: r.health } : {}), ...(r.from ? { line: r.from } : {}),
    });
    if (i < sends.length - 1) {
      // Typed, not dumped (2026-10-02): the dots, then a pause that fits the next bubble's length.
      const next = sends[i + 1].parts.find((p) => p.type === "text");
      const gap = partGapMs(next && next.type === "text" ? next.value : "") * PART_GAP_SCALE();
      if (owner && chatId && gap > 0) {
        // A direct interruption may have landed during the provider request itself.
        // Do not restart the dots on a reply already interrupted by the creator.
        if (i < parts.length - 1) {
          const stopped = await ctx.runMutation(internal.core.messages.beforePart, {
            messageId: a.messageId, phone: a.phone, partial: true, sentTextCount: i + 1,
          });
          if (stopped) return { delivered: true, reason: stopped };
        }
        await startTyping(identity, chatId).catch(() => undefined);
      }
      await new Promise((res) => setTimeout(res, gap));
      // "hold on" between two of her texts: the rest of this row stays unsent (core/burst).
      if (await ctx.runQuery(internal.core.burst.isWithdrawn, { messageId: a.messageId })) break;
    }
  }
  await ctx.runMutation(internal.core.telegram.markDelivered, { messageId: a.messageId, ...(lastId ? { telegramMessageId: lastId } : {}) });
  // Don't offer a card to the phone's new owner or after a provider opt-out.
  const chat = owner ? await ctx.runQuery(internal.core.imessage.chatOf, { creatorId: owner }) : null;
  if (owner && chatId && chat?.phone === a.phone && chat.chatId === chatId && !chat.optedOut &&
    (!chat.cardSharedAt || Date.now() - chat.cardSharedAt >= CARD_SHARE_EVERY_MS)) {
    const shared = await shareContactCard(identity, chatId);
    if (shared.ok) await ctx.runMutation(internal.core.imessage.markCardShared, { creatorId: owner });
    else console.warn(`[imessage] contact card not shared for ${owner}: ${shared.reason}`);
  }
  return { delivered: true };
}
