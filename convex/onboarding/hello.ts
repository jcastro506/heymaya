/**
 * Her first texts. A human pause with the typing dots (2026-10-02), then her intro (operator, 2026-10-09):
 * a greeting she writes for THIS person (their first name if we know it), who she is and what she does,
 * how to use her and that the app keeps everything, then the one practical ask (save her number as Maya)
 * and what she's doing with their posts. No survey question. Code keeps the promises: the greeting is
 * checked and falls back to a written line; the rest is fixed copy (onboarding/conversation).
 */
import { v } from "convex/values";
import { internalAction, internalQuery } from "../_generated/server";
import { internal } from "../_generated/api";
import type { Doc } from "../_generated/dataModel";
import { callModel } from "../core/llm";
import { REGISTRY } from "../agent/registry";
import { firstTip } from "./starter";
import { introBody, saveContactLine } from "./conversation";
import { partnershipsOpen } from "../partnerships/store";
import { cleanNamePart } from "../lib/personName";

/** The pause before her first text: long enough to feel typed, short enough to keep them. */
export const HELLO_PACE = { baseMs: 11_000, jitterMs: 6_000, typingAfterMs: 1_500, pendingWindowMs: 3 * 60_000 } as const;


export const GREETING_SKILL = `You are Maya, texting a content creator for the first time, seconds after they first texted you. Write ONE short greeting line: hi, their first name if you know it, and that it's you (Maya). Warm and simple, like a friend's first text ("hey Adina! it's Maya 👋"). Under 60 characters, one line, normal capitalization, warm. At most one emoji. No question, no dash, don't say "excited", don't describe what you do (the next texts do). Output only the text.`;

/** Pure: written lines for when she can't, rotated by person so two signups don't read identically. */
export function fallbackGreeting(name: string | null, seed: string): string {
  const n = name ? ` ${name}` : "";
  const variants = [`hey${n}! it's Maya 👋`, `hi${n}, it's Maya!`, `hey${n}, Maya here 👋`];
  return variants[[...seed].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7) % variants.length];
}

/** Pure: is her greeting fit to send? A name we know must be in it; nothing else may be invented. */
export function greetingOk(text: string, name: string | null): boolean {
  const t = text.trim();
  if (t.length < 8 || t.length > 90 || /\n/.test(t)) return false;
  if (/[?—–]/.test(t) || (t.match(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu) ?? []).length > 1) return false;
  if ((t.match(/!/g) ?? []).length > 1) return false;
  if (!/\bmaya\b/i.test(t)) return false;
  if (/\b(ai|assistant|bot|app|tiktok|instagram|openrouter|gemini)\b/i.test(t)) return false;
  if (/https?:|@|\d/.test(t)) return false;
  if (name && !new RegExp(`\\b${name}\\b`, "i").test(t)) return false;
  // A name we don't know must not appear: she greets with "hey," or "hi," and nothing a model made up.
  if (!name && /^(hey|hi|hello)\s+[A-Za-z]+[,!.]/i.test(t) && !/^(hey|hi|hello)\s+(there|friend)/i.test(t)) return false;
  return true;
}

/** Pure: her intro, four short texts in order. `readDone` when her read already happened (they paired late). */
/**
 * Pure: her opening when the read was written before they texted START (2026-11-03). Pairing used to send the
 * four-text hello AND re-send the waiting read: eight texts in eleven seconds, her introduction twice, the
 * read first and "what i noticed is coming right up" after it. Now the read IS the opening: the greeting with
 * the one practical ask, then the read without any introduction of hers. One message, in order, once.
 */
export function openingWithRead(greeting: string, readBody: string): string {
  // A read written while they were texting opens "ok, done going through your posts" (sim, 2026-11-23); as the
  // opening, right after the greeting, she never said she was looking, so that clause goes.
  const parts = readBody.split(/\n---\n/).map((p) => p.trim()).filter((p) => p && !/^(i'?m|i am) maya\b/i.test(p))
    .map((p, i) => {
      if (i !== 0) return p;
      const cut = p.replace(/^(ok(ay)?|alright),?\s+(i'?m\s+)?done\s+(going through|watching|looking at)\s+your posts[.!:,]?\s*/i, "");
      return cut === p || !cut ? cut : cut[0].toUpperCase() + cut.slice(1);
    })
    .filter(Boolean);
  return [greetingWithSave(greeting), ...parts].join("\n---\n");
}

/** Pure: the greeting and the save-the-number ask, one text ("hey Adina! it's Maya 👋 save this number so…"). */
export function greetingWithSave(greeting: string): string {
  return `${greeting.trim()} ${saveContactLine()}`;
}

export function helloParts(greeting: string, partnerships: boolean, readDone = false, hasAccount = true): string[] {
  return [greetingWithSave(greeting), ...introBody(partnerships, readDone, hasAccount)];
}

export const inputs = internalQuery({
  args: { creatorId: v.id("creators") },
  handler: async (ctx, a): Promise<{ name: string | null; partnerships: boolean; paired: boolean; sent: boolean; hasAccount: boolean; tip: string | null } | null> => {
    const c = (await ctx.db.get(a.creatorId)) as Doc<"creators"> | null;
    if (!c) return null;
    const sent = await ctx.db.query("messages").withIndex("by_creator_and_dedupe", (q) => q.eq("creatorId", c._id).eq("dedupeKey", `hello:${c._id}`)).first();
    const idea = c.starterIdea ? await ctx.db.get(c.starterIdea) : null;
    const tip = idea && idea.creatorId === c._id && idea.status === "hearted" && idea.project?.stage === "planned" ? firstTip(idea) : null;
    return { tip, name: cleanNamePart(c.firstName), partnerships: partnershipsOpen(c), paired: c.channel.paired === true, sent: Boolean(sent), hasAccount: Boolean(c.handles?.tiktok) };
  },
});

/** Is her hello still on its way (paired a moment ago, not sent yet)? Her read waits for it, and never repeats it. */
export const pending = internalQuery({
  args: { creatorId: v.id("creators"), now: v.number() },
  handler: async (ctx, a): Promise<boolean> => {
    const c = (await ctx.db.get(a.creatorId)) as Doc<"creators"> | null;
    if (!c || c.channel.kind !== "imessage" || !c.channel.paired || !c.channel.pairedAt || a.now - c.channel.pairedAt > HELLO_PACE.pendingWindowMs) return false;
    const sent = await ctx.db.query("messages").withIndex("by_creator_and_dedupe", (q) => q.eq("creatorId", c._id).eq("dedupeKey", `hello:${c._id}`)).first();
    return !sent;
  },
});

/** Scheduled by pairing. Safe to run twice: the row's dedupe key sends it once. */
export const send = internalAction({
  args: { creatorId: v.id("creators") },
  handler: async (ctx, a): Promise<{ sent: boolean; reason: string; greeting?: string; fromModel?: boolean }> => {
    const i = await ctx.runQuery(internal.onboarding.hello.inputs, { creatorId: a.creatorId });
    if (!i) return { sent: false, reason: "creator not found" };
    if (!i.paired) return { sent: false, reason: "not paired" };
    if (i.sent) return { sent: false, reason: "already said hello" };
    let greeting = fallbackGreeting(i.name, a.creatorId);
    let fromModel = false;
    // A model that errors, times out or answers badly must never silence her hello: the written line goes.
    let r: Awaited<ReturnType<typeof callModel>> | null = null;
    try {
      r = await callModel(ctx, {
      creatorId: a.creatorId, purpose: "hello", model: REGISTRY.writer.primary, temperature: 0.9, maxTokens: 120, timeoutMs: 9_000, apiKey: process.env.OPENROUTER_API_KEY ?? "",
      messages: [
        { role: "system", content: GREETING_SKILL },
        { role: "user", content: i.name ? `Their first name is ${i.name}. Use it once, naturally.` : "You don't know their name; don't guess one." },
      ],
      });
    } catch {
      r = null;
    }
    const text = r?.ok ? r.content.trim().replace(/^["“]|["”]$/g, "") : "";
    if (text && greetingOk(text, i.name)) { greeting = text; fromModel = true; }
    const res = await ctx.runMutation(internal.core.messages.send, { creatorId: a.creatorId, surface: "imessage", body: (i.tip ? [greeting, i.tip] : helloParts(greeting, i.partnerships, false, i.hasAccount)).join("\n---\n"), dedupeKey: `hello:${a.creatorId}`, proactive: true, kind: "hello", awaitingAnswer: false });
    // They just texted START and are watching the screen: deliver now. Pairing's own drain ran before this
    // hello existed, so it waited for the minute cron (2026-11-23: written in 18 seconds, delivered 51 later).
    if (res.sent) await ctx.scheduler.runAfter(0, internal.core.scheduler.drainJobs, { kinds: ["deliver_message"] });
    return { sent: res.sent, reason: res.sent ? "sent" : res.held ?? "already said hello", greeting, fromModel };
  },
});
