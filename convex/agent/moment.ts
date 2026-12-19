/**
 * In the moment (plan Sprint 3d). They are somewhere, or something just happened, and
 * they want to make something now: a sentence, a photo of the place, a clip of the
 * scene. She reads what is there (Gemini on the image or the clip), holds it against
 * their work and constraints. The short reply and the more detailed idea in
 * the app describe the same shoot.
 */

import { v } from "convex/values";
import { internalAction, internalQuery } from "../_generated/server";
import { internalMutation } from "../lib/functions";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { callModel } from "../core/llm";
import { REGISTRY } from "./registry";
import { buildPrefix, producedStamp } from "./context";
import { creativeLine, possible, riskyShoot, shootFields, shootView, unsupportedCopy } from "./filmable";
import { critique, tooLong } from "./critic";
import { judgeLadder } from "./guarded";
import { deliverNow } from "../core/scheduler";
import { bare, clipWords } from "../lib/clip";
import { storedMedia, watchBytes } from "./opinion";

export const MOMENT_SKILL = `If the plan in the prefix shows a film block HAPPENING NOW, you are the producer on set: read what they sent against that block's hook and shot list, say what is working and the one thing to get before they wrap, and skip the general idea-finding. Mark nothing as filmed yourself; their clip is the sign.

moment
When: they are somewhere or something just happened and they want to make content about it now. You may have a photo or a clip of the scene (described in the evidence as what is visible, not judged) and their words.
Choose one idea that only makes sense given their materials, habits or earlier work. Think of the detail a friend would remember. Start on an action, a sound, or the joke. Make the next beat worth staying for. Use only what's actually there, within their time and filming limits. No extra props, borrowed people, made-up dialogue or risky stunts. Ask for one missing detail only if it changes the shot.
If they list what they have, that is the whole kit. A brief from yesterday gives you a style, never extra supplies. Pick an action whose result they can actually capture in time. Leave broken appliances off and untouched.
Text them like a friend holding the phone. One short text, usually one or two sentences. No recap, labels, menu, sales pitch, or closing question. If they explicitly ask for options, give the requested choices briefly. Save the shot list for the idea in the app. The message and the saved idea must match.
Output ONLY JSON:
{"message": "the actual text to send", "ideas": [{"hook": "", "shots": ["opening action", "what changes", "payoff"], "lengthSec": 15, "onScreenText": ""}], "recommended": 0, "features": {"format": "", "topics": [""], "tone": "", "lengthBucket": "<15|15-30|30-60|60+", "sound": "none|original|trending"}}`;

const SCENE_PROMPT = `Describe what is in this image or clip for someone who will decide what to film here. Facts only: the kind of place or situation, what is visible, light, people, objects, movement, text, sound if any (for a clip), anything unusual. ≤ 700 characters, no advice, no judgment.`;

export const sceneKindOf = `Is this image or clip (a) a screenshot of an app, analytics or a profile, (b) a finished or edited video post / draft, or (c) a raw photo or clip of a place, a person, a moment? Answer one word: screenshot, draft, or scene.`;

/** Gemini decides what the file is, so a photo of a restaurant is never read as analytics. */
export const kindOfMedia = internalAction({
  args: { messageId: v.id("messages") },
  handler: async (ctx, a): Promise<"screenshot" | "draft" | "scene" | "unknown"> => {
    const m = await ctx.runQuery(internal.agent.moment.messageFile, { messageId: a.messageId });
    if (!m?.fileId) return "unknown";
    const file = await storedMedia(ctx, m.creatorId, m.fileId, m.fileMime ?? "image/jpeg");
    if (!file) return "unknown";
    const r = await watchBytes(ctx, m.creatorId, "media_kind", file, m.fileMime ?? "image/jpeg", sceneKindOf, 256,
      { format: "text", resolution: "low" });
    const w = (r.text ?? "").trim().toLowerCase().replace(/^["']/, "");
    return w.startsWith("screenshot") ? "screenshot" : w.startsWith("draft") ? "draft" : w.startsWith("scene") ? "scene" : "unknown";
  },
});

export const messageFile = internalQuery({
  args: { messageId: v.id("messages") },
  handler: async (ctx, a): Promise<{ creatorId: Id<"creators">; fileId?: Id<"_storage">; fileMime?: string; body: string } | null> => {
    const m = (await ctx.db.get(a.messageId)) as Doc<"messages"> | null;
    return m ? { creatorId: m.creatorId, fileId: m.fileId, fileMime: m.fileMime, body: m.body } : null;
  },
});

/** An idea she gave them in chat, saved to their ideas so it's in the app too (2026-10-13). Never the same hook twice. */
export const writeChatIdea = internalMutation({
  args: { creatorId: v.id("creators"), hook: v.string(), why: v.string(), shoot: v.optional(v.object(shootFields)), link: v.optional(v.string()), messageId: v.optional(v.id("messages")) },
  handler: async (ctx, a): Promise<{ ok: boolean; id?: Id<"ideas">; body: string }> => {
    const c = await ctx.db.get(a.creatorId);
    const source = a.messageId ? await ctx.db.get(a.messageId) : null;
    if (!c || (a.messageId && (!source || source.creatorId !== c._id || source.direction !== "in" || source.memoryExcludedAt || source.withdrawnAt)))
      return { ok: false, body: "Only save ideas for their owner." };
    const hook = creativeLine(a.hook, 140);
    if (c.beta && (!a.shoot || !creativeLine(a.why,180) || unsupportedCopy(hook + " " + a.why)))
      return { ok: false, body: "Include a complete shoot and a short grounded reason without metrics." };
    if (a.shoot && !possible(a.shoot, c.creativePrefs))
      return { ok: false, body: "The shoot needs three different shots, an optional step and effort within their camera and time limits." };
    if (hook.length < 6) return { ok: false, body: "say the idea in a few words" };
    const have = ((await ctx.db.query("ideas").withIndex("by_creator", (q) => q.eq("creatorId", a.creatorId)).order("desc").take(200)) as Doc<"ideas">[])
      .find((x) => String((x.version as { hook?: string } | undefined)?.hook ?? "").trim().toLowerCase() === hook.toLowerCase());
    if (have) return { ok: true, id: have._id, body: "already in their ideas" };
    const link = a.link && /^https:\/\/(www\.|vm\.)?(tiktok|instagram)\.com\//i.test(a.link) ? a.link : undefined;
    const now = Date.now();
    const id = await ctx.db.insert("ideas", {
      creatorId: a.creatorId,
      evidenceLinks: link ? [link] : [],
      fit: "yes",
      fitWhy: a.why.replace(/\s+/g, " ").trim().slice(0, 160) || "from your chat with Maya",
      version: { hook, why: a.why.slice(0, 200), ...(a.shoot?.camera === "hands" ? { onScreenText: hook } : {}) },
      ...(a.shoot ? shootView(a.shoot) : {}),
      messageText: a.shoot ? "" : hook,
      status: "sent",
      newForYou: false,
      produced: { skillVersion: "chat-idea/1", model: "chat", thresholdsVersion: "n/a" },
      createdAt: now,
      sentAt: now,
      ...(a.messageId ? { messageId: a.messageId } : {}),
    } as never);
    return { ok: true, id, body: "saved to their ideas in the app" };
  },
});

export const writeMomentIdea = internalMutation({
  args: { creatorId: v.id("creators"), messageId: v.id("messages"), idea: v.object({ hook: v.string(), shots: v.array(v.string()), lengthSec: v.number(), onScreenText: v.string() }), messageText: v.string(), features: v.optional(v.any()), produced: v.object({ skillVersion: v.string(), model: v.string(), thresholdsVersion: v.string() }) },
  handler: async (ctx, a): Promise<Id<"ideas">> => {
    const f = (a.features ?? {}) as { format?: string; topics?: string[]; tone?: string; lengthBucket?: string; sound?: string };
    const now = Date.now();
    return await ctx.db.insert("ideas", {
      creatorId: a.creatorId,
      evidenceLinks: [],
      fit: "yes",
      fitWhy: "made in the moment, with you",
      version: { hook: a.idea.hook, shotList: a.idea.shots, lengthSec: a.idea.lengthSec, onScreenText: a.idea.onScreenText },
      messageText: a.messageText,
      status: "sent",
      newForYou: false,
      features: { format: String(f.format ?? "other"), topics: (f.topics ?? []).map(String).slice(0, 3), tone: String(f.tone ?? "unknown"), lengthBucket: String(f.lengthBucket ?? "unknown"), sound: String(f.sound ?? "none"), source: "moment" },
      produced: a.produced,
      createdAt: now,
      sentAt: now,
      messageId: a.messageId,
    });
  },
});

/** The whole path: scene (if any) → the read → an idea row → the message with the buttons. */
export const run = internalAction({
  args: { creatorId: v.id("creators"), messageId: v.id("messages"), hasMedia: v.boolean() },
  handler: async (ctx, a): Promise<{ ok: boolean; reason?: string }> => {
    const g = await ctx.runQuery(internal.agent.context.gather, { creatorId: a.creatorId, messageId: a.messageId });
    if (!g?.target) return { ok: false, reason: "message not found" };
    const { creator, directives, target, personal, voice, history } = g;
    const reply = async (body: string, extra: Record<string, unknown> = {}) => {
      await ctx.runMutation(internal.core.messages.send, { creatorId: creator._id, surface: "telegram", body, dedupeKey: `moment:${a.messageId}`, proactive: false, kind: "moment", ...extra });
      await deliverNow(ctx as never);
    };

    let scene: string | null = null;
    if (a.hasMedia && target.fileId) {
      await ctx.runAction(internal.core.telegram.react, { creatorId: creator._id, messageId: target._id, emoji: "👀" }).catch(() => undefined); // §21.5: she's looking
      const file = await storedMedia(ctx, creator._id, target.fileId, target.fileMime ?? "image/jpeg");
      if (file) {
        const r = await watchBytes(ctx, creator._id, "scene_read", file, target.fileMime ?? "image/jpeg", SCENE_PROMPT, 600,
          { format: "text" });
        scene = r.text?.trim().slice(0,900) ?? null;
      }
    }
    const theirWords = target.body.replace(/^\(voice\)\s*/, "").trim();
    if (!scene && theirWords.length < 8) {
      await reply("What do you have in front of you?");
      return { ok: true, reason: "asked for the scene" };
    }

    const prefix = buildPrefix({ creator, directives, skill: MOMENT_SKILL, personal, voice, history });
    const spec = REGISTRY.writer;
    const evidence = { theirWords: theirWords.slice(0, 500), scene: scene ?? "no photo or clip; only their words", localTime: new Intl.DateTimeFormat("en-US", { timeZone: creator.timezone, weekday: "short", hour: "numeric", minute: "2-digit" }).format(Date.now()) };
    const r = await callModel(ctx, { creatorId: creator._id, purpose: "moment", model: spec.primary, messages: [{ role: "system", content: prefix }, { role: "user", content: `The moment:\n${JSON.stringify(evidence)}` }], temperature: 0.6, maxTokens: 1400, apiKey: process.env.OPENROUTER_API_KEY ?? "" });
    type Out = { message: string; ideas: Array<{ hook: string; shots: string[]; lengthSec: number; onScreenText?: string }>; recommended: number; features?: unknown };
    let out: Out | null = null;
    if (r.ok) {
      try {
        const m = r.content.match(/\{[\s\S]*\}/);
        out = m ? (JSON.parse(m[0]) as Out) : null;
      } catch {
        out = null;
      }
    }
    if (!out?.message?.trim() || !Array.isArray(out.ideas) || out.ideas.length === 0 || riskyShoot(JSON.stringify(out.ideas))) {
      await reply(scene ? "What’s the thing you want people to notice here?" : "What’s one thing you can show me right now?");
      return { ok: true, reason: "no angle" };
    }

    const dossierVoice = creator.dossier as { voice?: unknown; persona?: unknown } | undefined;
    let text = out.message.trim();
    // B2: rejected never means silent. A moment's angles are tied to the idea it saves, so there's
    // no cautious rung: after the rewrite, the floor is one question that gets her what she needs.
    const judged = await judgeLadder({
      first: text,
      judge: async (t) => (tooLong(t) ? { pass: false, problems: ["too_long" as const], note: "over the length cap" } : await critique(ctx, { creatorId: creator._id, kind: "moment", text: t, evidence, voice: { voice: dossierVoice?.voice, persona: dossierVoice?.persona }, directives: directives.map((d) => d.verbatim) })),
      rewrite: async (v) => {
        const rw = await callModel(ctx, { creatorId: creator._id, purpose: "moment_rewrite", model: spec.primary, messages: [{ role: "system", content: prefix }, { role: "user", content: `The moment:\n${JSON.stringify(evidence)}\n\nYour previous message was rejected by the critic for: ${v.problems.join(", ")} (${v.note}). Rewrite ONLY the message text, fixing exactly that. Output the text only.` }], temperature: 0.5, maxTokens: 900, apiKey: process.env.OPENROUTER_API_KEY ?? "" });
        return rw.ok && rw.content.trim() ? rw.content.trim() : null;
      },
      cautious: async () => null,
      floor: scene ? "What caught your eye here?" : "What’s one detail you want in the shot?",
    });
    if (judged.rung === "floor") {
      await reply(judged.text);
      return { ok: true, reason: `floor (${judged.problems.join(",")})` };
    }
    text = judged.text;

    const pick = out.ideas[Math.min(Math.max(0, Number(out.recommended) || 0), out.ideas.length - 1)];
    const produced = producedStamp(spec.primary);
    const ideaId = await ctx.runMutation(internal.agent.moment.writeMomentIdea, { creatorId: creator._id, messageId: a.messageId, idea: { hook: String(pick.hook ?? "").slice(0, 120), shots: (pick.shots ?? []).map(String).slice(0, 6), lengthSec: Math.max(5, Math.min(180, Number(pick.lengthSec) || 20)), onScreenText: String(pick.onScreenText ?? "").slice(0, 80) }, messageText: text, features: out.features, produced });
    await reply(text, {
      produced,
      criticSkipped: judged.criticSkipped,
      awaitingAnswer: /\?\s*$/.test(text),
      ...(!creator.beta && { buttons: [
        { id: `idea:${ideaId}:shotlist`, label: "shot list" },
        { id: `idea:${ideaId}:blocknow`, label: "block time now" },
        { id: `idea:${ideaId}:save`, label: "save" },
      ] }),
    });
    await ctx.scheduler.runAfter(0, internal.agent.memory.index, { creatorId: creator._id, kind: "idea", refId: String(ideaId), text: `${pick.hook}\n${text}` });
    return { ok: true };
  },
});

/** "Block time now": a proposed block starting in fifteen minutes, then the same yes/no as any block. */
export const blockNow = internalMutation({
  args: { creatorId: v.id("creators"), ideaId: v.id("ideas") },
  handler: async (ctx, a): Promise<{ blockId: Id<"calendarBlocks">; start: number } | null> => {
    const idea = (await ctx.db.get(a.ideaId)) as Doc<"ideas"> | null;
    if (!idea || idea.creatorId !== a.creatorId) return null;
    const start = Date.now() + 15 * 60_000;
    const minutes = Math.min(120, Math.max(30, Math.round(((idea.version as { lengthSec?: number } | undefined)?.lengthSec ?? 20) * 2)));
    const blockId = await ctx.db.insert("calendarBlocks", { creatorId: a.creatorId, kind: "film", start, end: start + minutes * 60_000, title: `film: ${clipWords(bare((idea.version as { hook?: string } | undefined)?.hook ?? "the moment"), 70)}`, ideaId: a.ideaId, status: "proposed", createdAt: Date.now() });
    return { blockId, start };
  },
});

/** Edits in plain words on the most recent idea (their CRUD): hook, length, on-screen text, sound, shots. */
export const editIdea = internalMutation({
  args: { creatorId: v.id("creators"), ideaId: v.id("ideas"), field: v.union(v.literal("hook"), v.literal("lengthSec"), v.literal("onScreenText"), v.literal("sound"), v.literal("shotList"), v.literal("caption")), value: v.string() },
  handler: async (ctx, a): Promise<{ ok: boolean; lengthSec?: number }> => {
    const idea = (await ctx.db.get(a.ideaId)) as Doc<"ideas"> | null;
    if (!idea || idea.creatorId !== a.creatorId) return { ok: false };
    const version = { ...((idea.version as Record<string, unknown>) ?? {}) };
    if (a.field === "lengthSec") {
      // A model's "shorter" or "1 sentence" isn't a duration. Don't save a
      // fallback or turn unrelated numbers into seconds.
      const raw = a.value.trim();
      const seconds = Number(/^\d+(?:\.\d+)?$/.test(raw) ? raw :
        raw.match(/^(?:[^\d]*\s)?(\d+(?:\.\d+)?)\s*(?:s|secs?|seconds?)[.!]?$/i)?.[1]);
      if (!Number.isFinite(seconds) || seconds <= 0) return { ok: false };
      version.lengthSec = Math.max(5, Math.min(180, seconds));
    } else if (a.field === "shotList") version.shotList = a.value.split(/\n|;|\d+\.\s/).map((x) => x.trim()).filter(Boolean).slice(0, 8);
    else version[a.field] = a.value.trim().slice(0, a.field === "caption" ? 300 : 120);
    await ctx.db.patch(idea._id, { version });
    return a.field === "lengthSec" ? { ok: true, lengthSec: version.lengthSec as number } : { ok: true };
  },
});

export const latestIdea = internalQuery({
  args: { creatorId: v.id("creators") },
  handler: async (ctx, a): Promise<{ id: Id<"ideas">; version: unknown; messageText: string; status: string } | null> => {
    const rows = (await ctx.db.query("ideas").withIndex("by_creator", (q) => q.eq("creatorId", a.creatorId)).order("desc").take(5)) as Doc<"ideas">[];
    const idea = rows.find((i) => i.status !== "passed" && i.status !== "expired") ?? rows[0];
    return idea ? { id: idea._id, version: idea.version, messageText: idea.messageText, status: idea.status } : null;
  },
});
