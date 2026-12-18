import { betaPermission } from "./aiConsent";
/**
 * Telegram pairing for `convex/maya` (§18.9.25 screen ③).
 *
 * The founder taps a deep link, Telegram opens the bot with
 * `/start pair_<token>`, and the webhook exchanges that token for their chat id.
 * From that moment the product is a conversation and the web is just receipts.
 *
 * ## Why not reuse v1's pairing
 *
 * `gtmTelegramPairingTokens` requires an `agentId: v.id("gtmAgents")` — a row
 * type v2 creators don't have and shouldn't. Rather than mint a fake agent row
 * to satisfy a foreign key, the token lives on the creator, which is the thing
 * being paired.
 *
 * ## The token is one-shot
 *
 * Cleared the instant it's claimed. A pairing token that stays valid after use
 * is a token that can bind somebody else's chat to this account — and the chat
 * id is where every future message goes.
 */

import { cleanNamePart } from "../lib/personName";
import { needsInvite } from "../onboarding/access";
import { FIRST_INVITE } from "../onboarding/firstText";
import { firstTip } from "../onboarding/starter";
import { v } from "convex/values";
import { internal } from "../_generated/api";
import { type MutationCtx } from "../_generated/server";
import { internalMutation, mutation } from "../lib/functions";
import type { Doc, Id } from "../_generated/dataModel";
import { configuredLines, herLine, pairingSmsLink, PAIRING_CODE_ALPHABET } from "./imessage";
import { helloParts, fallbackGreeting, openingWithRead } from "../onboarding/hello";
import { saveContactLine } from "../onboarding/conversation";
import { HELLO_PACE } from "../onboarding/hello";
import { partnershipsOpen } from "../partnerships/store";

/**
 * Fifteen minutes. Long enough to walk to your phone, short enough that a link
 * left open in a browser tab overnight is dead.
 */
export const PAIRING_TTL_MS = 15 * 60_000;

/** What she says the moment they pair, before the read is done. */
/**
 * Her first texts the moment they pair (2026-10-01 rewrite). Two short texts: she's on it, and the one
 * question worth asking while she reads. The old hello was three pitch texts with colons and a promise
 * to "pick a sound"; the operator, reading it on his own phone: "the grammar and symbols are weird".
 */
/**
 * Her first read may be written before they ever text (they skipped "Text Maya", or the line wasn't set
 * up yet). Its delivery waits a day for pairing and then gives up, so pairing later hands it over again:
 * otherwise they'd get the opening question about a read they never saw.
 */
async function redeliverFirstRead(ctx: MutationCtx, firstRead: Doc<"messages"> | null): Promise<void> {
  if (!firstRead || firstRead.deliveredAt !== undefined) return;
  await ctx.runMutation(internal.core.jobs.enqueue, { kind: "deliver_message", idempotencyKey: `redeliver:${firstRead._id}`, creatorId: firstRead.creatorId, payloadJson: JSON.stringify({ messageId: firstRead._id }) });
}

/**
 * The read was written before they texted START: it becomes her opening, one message (onboarding/hello
 * openingWithRead), and no separate hello goes. False when there's no waiting read (the hello goes as before).
 */
async function openWithRead(ctx: MutationCtx, creator: Doc<"creators">, firstRead: Doc<"messages"> | null, surface: "imessage" | "telegram"): Promise<boolean> {
  if (!firstRead || firstRead.deliveredAt !== undefined || firstRead.withdrawnAt) return false;
  // START twice before it's delivered: it's already the opening; hand it over, don't greet twice.
  if (firstRead.body.includes(saveContactLine())) { await redeliverFirstRead(ctx, firstRead); return true; }
  const body = openingWithRead(fallbackGreeting(cleanNamePart(creator.firstName), creator._id), firstRead.body);
  // Its buttons were about the read ("that's it / not quite"); the opening ends on her question instead.
  await ctx.db.patch(firstRead._id, { body, buttons: undefined, surface, ts: Date.now() });
  await redeliverFirstRead(ctx, firstRead);
  return true;
}

/** Her intro where she can't write a greeting first (Telegram, or a read that already happened). Pure. */
export function helloFor(partnerships: boolean, readDone = false, name: string | null = null, seed = "maya", hasAccount = true): string {
  return helloParts(fallbackGreeting(name, seed), partnerships, readDone, hasAccount).join("\n---\n");
}

function mintToken(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** A six-character code for the first text (core/imessage pairingText), unique among live codes. */
async function uniqueCode(ctx: MutationCtx, now: number): Promise<string> {
  for (let attempt = 0; attempt < 8; attempt++) {
    const bytes = new Uint8Array(12);
    crypto.getRandomValues(bytes);
    // Rejection sampling keeps every character equally likely (31 doesn't divide 256).
    const code = Array.from(bytes).filter((b) => b < 248).slice(0, 6).map((b) => PAIRING_CODE_ALPHABET[b % PAIRING_CODE_ALPHABET.length]).join("");
    if (code.length < 6) continue;
    const taken = (await ctx.db.query("creators").withIndex("by_pairing_token", (q) => q.eq("pairingToken", code)).first()) as Doc<"creators"> | null;
    void now;
    if (!taken) return code; // never reused, live or expired: a lookup by code must find one account
  }
  return mintToken(); // eight collisions in a row: the long token still pairs (START <token>)
}

export interface PairingLink {
  ok: boolean;
  deepLink?: string;
  botUsername?: string;
  expiresAt?: number;
  error?: string;
  /** §23: which app the link opens; a phone channel carries the line's number for the page to show. */
  kind?: "telegram" | "imessage";
  lineNumber?: string;
  token?: string;
}

/**
 * Mint (or reuse) a pairing link for the signed-in founder.
 *
 * Reuses a live token rather than minting on every render — otherwise a page
 * refresh invalidates the QR code someone is mid-scan of.
 */
export const createPairingLink = mutation({
  args: {},
  handler: async (ctx): Promise<PairingLink> => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) return { ok: false, error: "sign in first" };

    const creator = (await ctx.db
      .query("creators")
      .withIndex("by_clerkUserId", (q) => q.eq("clerkUserId", identity.subject))
      .first()) as Doc<"creators"> | null;
    if (!creator) return { ok: false, error: "tell me about your product first" };


    const minted = await mintPairing(ctx, creator);
    if (!minted.ok) return { ok: false, error: minted.error };
    return { ok: true, deepLink: minted.deepLink, botUsername: minted.botUsername, expiresAt: minted.expiresAt, kind: minted.kind, lineNumber: minted.lineNumber, token: minted.token };
  },
});

/** The token the done screen mints, as one function the form and a rehearsal both call. */
export async function mintPairing(ctx: MutationCtx, creator: Doc<"creators">): Promise<{ ok: true; token: string; deepLink: string; botUsername: string; expiresAt: number; kind: "telegram" | "imessage"; lineNumber?: string } | { ok: false; error: string }> {
  if (creator.plan.status === "deleting" || !betaPermission(creator) || await needsInvite(ctx, creator)) return { ok: false, error: "enter your invitation in the app first" };
  const now0 = Date.now();
  // §23: a creator who gave a phone number pairs by texting the line; the token rides in the first text.
  if (creator.channel.kind === "imessage") {
    // X1: the line Linq picked for them at signup while it's still ours, else the deployment's line (and it's saved).
    const { line: lineNumber, stale } = herLine(creator.channel.line, configuredLines());
    if (!lineNumber) return { ok: false, error: "the phone channel isn't configured on this deployment" };
    if (stale) await ctx.db.patch(creator._id, { channel: { ...creator.channel, line: lineNumber }, updatedAt: now0 });
    const live = creator.pairingToken && creator.pairingExpiresAt && creator.pairingExpiresAt > now0;
    const token = live ? creator.pairingToken! : await uniqueCode(ctx, now0);
    const expiresAt = live ? creator.pairingExpiresAt! : now0 + PAIRING_TTL_MS;
    if (!live) await ctx.db.patch(creator._id, { pairingToken: token, pairingExpiresAt: expiresAt, updatedAt: now0 });
    return { ok: true, token, deepLink: pairingSmsLink(lineNumber, token), botUsername: "", expiresAt, kind: "imessage", lineNumber };
  }
  const botUsername = process.env.TELEGRAM_BOT_USERNAME;
  if (!botUsername) {
    // Named, not silent. A pairing screen that renders a broken link is worse
    // than one that says the bot isn't configured.
    return { ok: false, error: "the Telegram bot isn't configured on this deployment" };
  }
  const now = Date.now();
  const live = creator.pairingToken && creator.pairingExpiresAt && creator.pairingExpiresAt > now;
  const token = live ? creator.pairingToken! : mintToken();
  const expiresAt = live ? creator.pairingExpiresAt! : now + PAIRING_TTL_MS;
  if (!live) await ctx.db.patch(creator._id, { pairingToken: token, pairingExpiresAt: expiresAt, updatedAt: now });
  return { ok: true, token, deepLink: `https://t.me/${botUsername}?start=pair_${encodeURIComponent(token)}`, botUsername, expiresAt, kind: "telegram" };
}

/**
 * §23: pair a phone. By token when the START text carried one (the pairing screen), by the
 * number they typed at onboarding otherwise (they texted "hey" instead). A phone belongs to
 * exactly one creator, same rule as a chat: re-pairing moves it, never shares it.
 */
export const claimPairingByPhone = internalMutation({
  args: {
    token:v.optional(v.string()), phone:v.string(), service:v.optional(v.string()), now:v.optional(v.number()),
    channelMessageId:v.optional(v.string()), ts:v.optional(v.number()),
  },
  handler: async (ctx, args): Promise<{ paired: boolean; duplicate?:boolean; reason?: string; creatorId?: Id<"creators"> }> => {
    // A repeated callback can race the action's initial check. Consume the
    // event and invitation in one transaction before scheduling a greeting.
    if (args.channelMessageId && await ctx.db.query("messages").withIndex("by_channel_message",
      q=>q.eq("channelMessageId",args.channelMessageId)).first()) return {paired:false,duplicate:true,reason:"duplicate"};
    const now = args.now ?? Date.now();
    let creator: Doc<"creators"> | null = null;
    if (args.token) {
      creator = (await ctx.db.query("creators").withIndex("by_pairing_token", (q) => q.eq("pairingToken", args.token)).first()) as Doc<"creators"> | null;
      if (!creator) return { paired: false, reason: "that link isn't valid" };
      if (!creator.pairingExpiresAt || creator.pairingExpiresAt <= now) {
        await ctx.db.patch(creator._id, { pairingToken: undefined, pairingExpiresAt: undefined, updatedAt: now });
        return { paired: false, reason: "that link expired — generate a new one" };
      }
    } else {
      creator = (await ctx.db.query("creators").withIndex("by_phone", (q) => q.eq("phone", args.phone)).first()) as Doc<"creators"> | null;
      if (!creator) return { paired: false, reason: "I don't know that number" };
      if (creator.channel.kind !== "imessage") return { paired: false, reason: "this account is on Telegram" };
    }
    if (creator.plan.status === "deleting" || !betaPermission(creator) || await needsInvite(ctx, creator)) return { paired: false, reason: "finish setup first" };
    const others = (await ctx.db.query("creators").withIndex("by_phone", (q) => q.eq("phone", args.phone)).collect()) as Doc<"creators">[];
    const stopped = creator.channel.optedOutAt ?? others.find(o => o.channel.optedOutAt !== undefined)?.channel.optedOutAt;
    for (const other of others) {
      if (other._id === creator._id) continue;
      console.warn("[pairing] verified phone reassigned");
      await ctx.db.patch(other._id, { phone: undefined, contactEpoch: (other.contactEpoch ?? 0) + 1, channel: { ...other.channel, paired: false, broken: true }, updatedAt: now });
    }
    const moved = creator.phone && creator.phone !== args.phone;
    await ctx.db.patch(creator._id, {
      phone: args.phone, phoneVerifiedAt: now, messageConsentAt: now,
      contactEpoch: moved ? (creator.contactEpoch ?? 0) + 1 : creator.contactEpoch,
      channel: { ...(moved ? {} : creator.channel), paired: true, pairedAt: now, broken: false,
        kind: "imessage", line: creator.channel.line, optedOutAt: stopped },
      pairingToken: undefined, pairingExpiresAt: undefined, updatedAt: now,
    });
    if (args.channelMessageId) {
      const result = await ctx.runMutation(internal.core.imessage.receiveInbound, {
        creatorId:creator._id, body:"Phone paired", kind:"pairing", channelMessageId:args.channelMessageId, ts:args.ts,
      });
      if (!result.recorded) throw Error("Pairing receipt could not be recorded");
    }
    if (stopped !== undefined || creator.messagingPausedAt !== undefined) return { paired: true, creatorId: creator._id };
    const firstRead = await ctx.db.query("messages").withIndex("by_creator_and_dedupe", (q) => q.eq("creatorId", creator._id).eq("dedupeKey", `first_read:${creator._id}`)).first();
    await ctx.db.patch(creator._id, { conversationalOnboardingAt: creator.conversationalOnboardingAt ?? now });
    if (creator.beta && !creator.handles.tiktok) {
      // A direct answer to the signed pairing event. No wait for a writer,
      // empty account import, watchlist, or scheduled second introduction.
      const idea = creator.starterIdea ? await ctx.db.get(creator.starterIdea) : null;
      const body = idea?.creatorId === creator._id && idea.status === "hearted" && idea.project?.stage === "planned"
        ? "hey, it’s Maya 👋 " + firstTip(idea)
        : creator.starterIdea ? "hey, it’s Maya 👋 what are you working on today?" : FIRST_INVITE;
      await ctx.runMutation(internal.core.messages.send, {
        creatorId: creator._id, surface: "imessage", body, dedupeKey: `hello:${creator._id}`,
        proactive: false, kind: "hello", awaitingAnswer: false,
      });
    } else if (await openWithRead(ctx, creator, firstRead, "imessage")) {
      // Her read was waiting for them: it is the opening now, introduced once.
    } else if (firstRead) {
      // Her read already went out (they paired again): the intro goes, the read isn't repeated.
      await ctx.runMutation(internal.core.messages.send, { creatorId: creator._id, surface: "imessage", body: helloFor(partnershipsOpen(creator), true, cleanNamePart(creator.firstName), creator._id), dedupeKey: `hello:${creator._id}`, proactive: true, kind: "hello", awaitingAnswer: false });
      await redeliverFirstRead(ctx, firstRead);
    } else {
      // Not the instant they hit send (operator, 2026-10-02: "it came a bit abruptly"): the typing dots, a
      // pause, then a greeting written for them (onboarding/hello). Her read waits for it.
      await ctx.scheduler.runAfter(HELLO_PACE.typingAfterMs, internal.core.imessage.typing, { creatorId: creator._id });
      await ctx.scheduler.runAfter(HELLO_PACE.baseMs + Math.floor(Math.random() * HELLO_PACE.jitterMs), internal.onboarding.hello.send, { creatorId: creator._id });
    }
    if (creator.handles.tiktok || (!creator.beta && !creator.starterIdea)) await ctx.runMutation(internal.core.jobs.enqueue, { kind: "first_read", idempotencyKey: `first_read:${creator._id}`, creatorId: creator._id, payloadJson: JSON.stringify({ phone: args.phone, service: args.service ?? null }) });
    await ctx.runMutation(internal.core.jobs.wakeDeliveries, { creatorId: creator._id });
    await ctx.scheduler.runAfter(0, internal.core.scheduler.drainJobs, { kinds: ["deliver_message"] });
    return { paired: true, creatorId: creator._id };
  },
});

/**
 * Claim a pairing token. Called from the Telegram webhook.
 *
 * Returns a `reason` on every refusal rather than a bare false — the webhook
 * replies to the founder with it, and "nothing happened" is the failure this
 * product exists to eliminate.
 */
export const claimPairing = internalMutation({
  args: { token: v.string(), chatId: v.string(), now: v.optional(v.number()) },
  handler: async (
    ctx,
    args
  ): Promise<{
    paired: boolean;
    reason?: string;
    /** So the caller can start her first run without a second lookup. */
    creatorId?: Id<"creators">;
  }> => {
    const now = args.now ?? Date.now();
    const creator = (await ctx.db
      .query("creators")
      .withIndex("by_pairing_token", (q) => q.eq("pairingToken", args.token))
      .first()) as Doc<"creators"> | null;

    if (!creator) return { paired: false, reason: "that link isn't valid" };
    if (creator.plan.status === "deleting" || !betaPermission(creator) || await needsInvite(ctx, creator)) return { paired: false, reason: "finish setup first" };
    if (!creator.pairingExpiresAt || creator.pairingExpiresAt <= now) {
      // Clear the dead token so a stale link can't linger as a live row.
      await ctx.db.patch(creator._id, {
        pairingToken: undefined,
        pairingExpiresAt: undefined,
        updatedAt: now,
      });
      return { paired: false, reason: "that link expired — generate a new one" };
    }

    /**
     * ⚠️ A Telegram chat belongs to exactly ONE creator. Inbound routing resolves a chat
     * with `.first()`, so a second creator on the same chat means their replies land on
     * whichever row the index happens to return, and BOTH send proactive messages to the
     * same person. Found on the dev deployment with two creators sharing one chat and the
     * operator getting a jumble of both. Re-pairing moves the chat; it never shares it.
     */
    const others = (await ctx.db
      .query("creators")
      .withIndex("by_telegram_chat", (q) => q.eq("telegramChatId", args.chatId))
      .collect()) as Doc<"creators">[];
    for (const other of others) {
      if (other._id === creator._id) continue;
      console.warn(`[pairing] chat ${args.chatId} moved from creator ${other._id} to ${creator._id}`);
      await ctx.db.patch(other._id, { telegramChatId: undefined, contactEpoch: (other.contactEpoch ?? 0) + 1, channel: { ...other.channel, paired: false }, updatedAt: now });
    }

    await ctx.db.patch(creator._id, {
      telegramChatId: args.chatId,
      contactEpoch: creator.telegramChatId && creator.telegramChatId !== args.chatId ? (creator.contactEpoch ?? 0) + 1 : creator.contactEpoch,
      channel: { paired: true, pairedAt: now, optedOutAt: creator.channel.optedOutAt },
      // One-shot. Cleared on claim, not on expiry.
      pairingToken: undefined,
      pairingExpiresAt: undefined,
      updatedAt: now,
    });
    // First contact. If her first read has not been written yet, she says hello now and
    // what she is doing, so pairing is never followed by silence. Once, ever.
    const firstRead = await ctx.db.query("messages").withIndex("by_creator_and_dedupe", (q) => q.eq("creatorId", creator._id).eq("dedupeKey", `first_read:${creator._id}`)).first();
    await ctx.db.patch(creator._id, { conversationalOnboardingAt: creator.conversationalOnboardingAt ?? now });
    if (!(await openWithRead(ctx, creator, firstRead, "telegram"))) await ctx.runMutation(internal.core.messages.send, firstRead
      ? { creatorId: creator._id, surface: "telegram", body: helloFor(partnershipsOpen(creator), true, cleanNamePart(creator.firstName), creator._id), dedupeKey: `hello:${creator._id}`, proactive: true, kind: "hello", awaitingAnswer: false }
      : { creatorId: creator._id, surface: "telegram", body: helloFor(partnershipsOpen(creator), false, cleanNamePart(creator.firstName), creator._id, Boolean(creator.handles?.tiktok)), dedupeKey: `hello:${creator._id}`, proactive: true, kind: "hello", awaitingAnswer: false });
    await redeliverFirstRead(ctx, firstRead);
    // Everything written while unpaired (the first read, at least) goes out now, not at the
    // next minute tick, and not behind whatever long job the drain is on.
    await ctx.runMutation(internal.core.jobs.wakeDeliveries, { creatorId: creator._id });
    await ctx.scheduler.runAfter(0, internal.core.scheduler.drainJobs, { kinds: ["deliver_message"] });
    return { paired: true, creatorId: creator._id };
  },
});
