/**
 * remember (plan §11.3, §15.7 layer 2): what they say in passing becomes a row without
 * being asked. After each text turn a cheap screener reads their message and answers
 * whether it carried a fact about their life or plans worth keeping (a note, ≤ 200
 * chars, with an expiry hint) or a standing instruction (a house rule, verbatim).
 * Notes show in Settings and expire or get confirmed; rules are directives, revocable.
 * Neither is ever invented: the screener quotes, it does not infer.
 */

import { v } from "convex/values";
import { internalAction } from "../_generated/server";
import { internalMutation } from "../lib/functions";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { canLearn, validSource } from "../taste/evidence";
import { splitEvents } from "../taste/separation";
import { MESSAGE_DAYS } from "../core/retention";
import { callModel } from "../core/llm";
import { REGISTRY } from "../agent/registry";
import { clip } from "../lib/clip";
import { cleanNamePart } from "../lib/personName";

import { filmingRequest } from "../core/preferences";
import { refreshMemory } from "./refreshMemory";

const fold = (s: string) => s.toLowerCase().replace(/[’‘]/g, "'").replace(/\s+/g, " ").trim();
function evidence(c: Doc<"creators">, m: Doc<"messages"> | null): m is Doc<"messages"> {
  return validSource(c, m) && (m.kind ?? "inbound") === "inbound" &&
    m.ts >= Date.now() - MESSAGE_DAYS * 86_400_000;
}

/** Retire only the superseded source, without a substring search that could
 * hide the creator's correction or a different boundary on the same topic. */
async function retireSource(ctx: MutationCtx, c: Doc<"creators">, id?: Id<"messages">, noteId?: string) {
  const now = Date.now();
  const source = id ? await ctx.db.get(id) : null;
  if (source?.creatorId === c._id) {
    await ctx.db.patch(source._id, { memoryExcludedAt: now });
    const replies = await ctx.db.query("messages").withIndex("by_creator_and_ts", q =>
      q.eq("creatorId", c._id).gte("ts", source.ts).lte("ts", source.ts + 30 * 60_000)).take(80);
    for (const m of replies) if (m.direction === "out" &&
      (m.answering === id || m.dedupeKey === "reply:" + id || m.dedupeKey === "reply:" + id + ":rest"))
      await ctx.db.patch(m._id, { memoryExcludedAt: now });
    const events = await ctx.db.query("tasteEvents").withIndex("by_creator_message", q =>
      q.eq("creatorId", c._id).eq("messageId", source._id)).collect();
    if (events.length) {
      for (const evt of events) await ctx.db.delete(evt._id);
      const retained = await ctx.db.query("tasteEvents").withIndex("by_creator", q => q.eq("creatorId", c._id)).collect();
      const s = splitEvents(retained);
      await ctx.db.patch(c._id, { affinities: s.preferences, performanceAffinities: s.performance, signalsSeparatedAt: now });
    }
    if (c.filmPrefs?.at === source.ts && fold(source.body).includes(fold(c.filmPrefs.said)))
      await ctx.db.patch(c._id, { filmPrefs: undefined });
  }
  const records = await ctx.db.query("personalRecords").withIndex("by_creator", q => q.eq("creatorId", c._id)).collect();
  for (const r of records) if (r.active && ((noteId && r.sourceNoteIds.includes(noteId)) || (id && r.sourceMessageIds.includes(id))))
    await ctx.db.patch(r._id, { active: false, invalidatedAt: now });
  const notes = c.notes.map(n => (noteId && n.id === noteId) || (id && n.sourceMessageId === id) ? { ...n, tombstonedAt: now } : n);
  for (const n of notes) if (n.tombstonedAt === now) {
    const copies = await ctx.db.query("memories").withIndex("by_creator_ref", q => q.eq("creatorId", c._id).eq("refId", n.id)).collect();
    for (const copy of copies) if (copy.kind === "note") await ctx.db.delete(copy._id);
  }
  await ctx.db.patch(c._id, { notes });
  await refreshMemory(ctx, c, "personal", 60_000);
  return notes;
}

export const REMEMBER_PROMPT = `You read one message a content creator sent to their assistant. Decide, strictly:
- "note": a concrete fact about their life, plans, schedule, people, or situation that would matter to someone planning content with them later (e.g. "training for Chicago in October", "filming with my sister from now on", "off for two weeks in July"). Quote it in their words, ≤ 200 chars. Give expiresDays if it is time-bound (an event, a trip), else null. Keep planned events in future tense until they explicitly confirm what happened. "after" is always null. kind: "life" (plans, events), "fact" (stable facts), "bit" (a running joke or recurring bit they reference).
- "rule": a standing instruction to the assistant about what to do or never do ("never suggest dance trends", "don't text before 9", "always give me two options"). Verbatim, ≤ 200 chars.
- A name they give, especially in answer to "what should i call you" (a bare "Josh", "call me kev", "it's Vanessa"), is a "fact" note, written as "call them Josh". No expiry.
- Otherwise nothing. Questions, opinions on a post, small talk, thanks, one-off logistics: nothing.
If they explicitly correct a stored fact, include supersedesNoteId with the exact existing note id. Only supersede a direct contradiction about the same fact, not a new topic or a guess. A temporary experiment does not replace their identity. Use recent conversation only to resolve a short answer (such as a name); never extract the assistant's claims as user facts.
Also capture one "experience" when they explicitly express a goal, creative preference, effort/repeatability, a decision/rejection, or a commitment. kind: goal|preference|effort|decision|commitment. Getting to know them (her last message usually asked; a short reply answers it): "hesitation" = what gets in the way of posting or what they worry about ("being on camera", "my coworkers seeing it", "i run out of ideas"); "origin" = why or how they started posting; "boundary" = something they won't do or show on camera ("no face", "never my kids", "not filming in public"); "audience" = who they picture watching or want to reach; "proud" = a post they're proudest of, or why. If they decline one of those questions ("rather not say", "idk", "skip"), still capture it under that kind, quoting the decline, so it is never asked again. A boundary is also a rule when it says what she should never suggest. If they tell you what to call them ("call me Jay", "it's Priya", "my name is Sam"), also output "callMe": their first name only, exactly as they wrote it. If they say when they usually film or have time to ("weekday evenings", "sunday mornings", "after work around 7"), also output "filmTime": {"days": ["mon","tue",…], "hour": 19 or null, "quote": "their exact words"}; weekdays only when they named or clearly implied them ("weekday evenings" is mon–fri, "weekends" is sat and sun). Goals include "post twice a week", "better paid partnerships", or a short answer like "brand deals" to a question about what they want help with. Prioritize a stated goal over a generic preference. Save motivations, boundaries and capacity as notes too when stated; do not let "opinions: nothing" discard these. quote must be an exact passage from THEIR message, <=400 chars. reason is an exact quote of their reason if stated, never invented. A goal is not a scheduled commitment: blockId must be null for goals. For commitments, blockId may only be an existing block id in their plan that clearly corresponds to this commitment; otherwise null. Do not mistake a question, suggestion, or Maya's words for consent or completion.
If the new rule directly replaces one of the rules already kept (a changed time, a reversed instruction), give supersedesRule as the EXACT text of that old rule; otherwise null. Never supersede a rule about a different thing.
Output ONLY JSON: {"callMe": "Jay" | null, "filmTime": {"days": ["mon"], "hour": 19, "quote": ""} | null, "note": {"text": "", "kind": "life|fact|bit", "expiresDays": 30, "after": null, "supersedesNoteId": null} | null, "rule": "" | null, "supersedesRule": "" | null, "experience": {"kind":"goal|preference|effort|decision|commitment|hesitation|origin|boundary|audience|proud", "quote":"", "reason":null, "blockId":null} | null}`;

export const afterTurn = internalAction({
  args: { creatorId: v.id("creators"), messageId: v.id("messages") },
  handler: async (ctx, a): Promise<{ note: boolean; rule: boolean }> => {
    const g = await ctx.runQuery(internal.agent.context.gather, { creatorId: a.creatorId, messageId: a.messageId });
    if (!g || !canLearn(g.creator) || !evidence(g.creator, g.target) || g.target.memoryProcessedAt) return { note: false, rule: false };
    const text = g.target.body.replace(/^\(voice\)\s*/, "").trim();
    if (!text || filmingRequest(text) || (/\b(today|tonight|this once|just for (?:now|this one)|this time)\b/i.test(text) && /\b(hands|voice[ -]?over|face|mins?|minutes?)\b/i.test(text)) || /^https?:\/\//.test(text)) return { note: false, rule: false };
    const r = await callModel(ctx, {
      creatorId: a.creatorId,
      purpose: "remember",
      model: REGISTRY.screener.primary,
      messages: [
        { role: "system", content: REMEMBER_PROMPT },
        { role: "user", content: `Their existing plan (ids may link an explicit commitment, never manufacture one): ${g.personal}` },
        { role: "user", content: `Recent context: ${JSON.stringify(g.recent.filter((m) => m.ts < g.target!.ts).slice(-3).map((m) => ({ who: m.direction === "in" ? "creator" : "assistant", text: clip(m.body, 400) })))}\nTheir message: ${text.slice(0, 800)}\n\nThings already kept: ${JSON.stringify((g.creator.notes ?? []).filter((n) => !n.tombstonedAt).map((n) => ({ id: n.id, text: n.text })))}\nRules already kept: ${JSON.stringify(g.directives.map((d) => d.verbatim))}` },
      ],
      temperature: 0,
      maxTokens: 500,
      apiKey: process.env.OPENROUTER_API_KEY ?? "",
    });
    if (!r.ok) return { note: false, rule: false };
    let out: { callMe?: unknown; filmTime?: { days?: unknown; hour?: unknown; quote?: unknown } | null; note?: { text?: string; kind?: string; expiresDays?: number | null; after?: string | null; supersedesNoteId?: string | null } | null; rule?: string | null; supersedesRule?: string | null; experience?: { kind?: string; quote?: string; reason?: string; blockId?: string } } = {};
    try {
      const m = r.content.match(/\{[\s\S]*\}/);
      out = JSON.parse(m ? m[0] : "{}") as typeof out;
    } catch {
      return { note: false, rule: false };
    }
    let note = false, rule = false;
    let epoch = g.creator.memoryEpoch ?? 0;
    const callMe = cleanNamePart(out.callMe);
    if (callMe) await ctx.runMutation(internal.agent.remember.setFirstName, { creatorId: a.creatorId, sourceMessageId: a.messageId, name: callMe, epoch });
    const ft = parseFilmTime(out.filmTime);
    if (ft) await ctx.runMutation(internal.agent.remember.setFilmPrefs, { creatorId: a.creatorId, sourceMessageId: a.messageId, ...ft, epoch });
    if (out.experience && typeof out.experience.quote === "string" && (EXPERIENCE_KINDS as readonly string[]).includes(out.experience.kind ?? "")) {
      await ctx.runMutation(internal.agent.remember.recordExperience, { creatorId: a.creatorId, sourceMessageId: a.messageId, kind: out.experience.kind as ExperienceKind, quote: clip(out.experience.quote, 400), reason: typeof out.experience.reason === "string" ? clip(out.experience.reason, 300) : undefined, blockId: out.experience.kind === "commitment" && typeof out.experience.blockId === "string" ? out.experience.blockId : undefined, epoch });
    }
    if (typeof out.note?.text === "string" && out.note.text.trim()) {
      const kind = out.note.kind === "fact" || out.note.kind === "bit" ? out.note.kind : "life";
      const res = await ctx.runMutation(internal.agent.remember.addNote, { creatorId: a.creatorId, text: out.note.text.trim().slice(0, 200), kind, sourceMessageId: a.messageId, expiresDays: typeof out.note.expiresDays === "number" ? out.note.expiresDays : undefined, after: typeof out.note.after === "string" && out.note.after.trim() ? out.note.after.trim().slice(0, 120) : undefined, supersedesNoteId: typeof out.note.supersedesNoteId === "string" ? out.note.supersedesNoteId : undefined, epoch });
      note = res.added;
      epoch = res.epoch ?? epoch;
    }
    if (typeof out.rule === "string" && out.rule.trim()) {
      const res = await ctx.runMutation(internal.agent.remember.addRule, { creatorId: a.creatorId, verbatim: out.rule.trim().slice(0, 200), sourceMessageId: a.messageId, epoch, supersedesRule: typeof out.supersedesRule === "string" && out.supersedesRule.trim() ? out.supersedesRule.trim().slice(0, 200) : undefined });
      rule = res.added;
      if (res.superseded) epoch++;
    }
    await ctx.runMutation(internal.agent.remember.markProcessed, { creatorId: a.creatorId, messageId: a.messageId, epoch });
    return { note, rule };
  },
});

export const markProcessed = internalMutation({
  args: { creatorId: v.id("creators"), messageId: v.id("messages"), epoch: v.number() },
  handler: async (ctx, a) => {
    const c = await ctx.db.get(a.creatorId);
    const m = await ctx.db.get(a.messageId);
    if (canLearn(c) && (c.memoryEpoch ?? 0) === a.epoch && evidence(c, m)) await ctx.db.patch(m._id, { memoryProcessedAt: Date.now() });
  },
});

/** A note is appended once; a near-duplicate (same text, case-insensitive) refreshes the old one instead. */
export const addNote = internalMutation({
  args: { creatorId: v.id("creators"), text: v.string(), kind: v.union(v.literal("fact"), v.literal("bit"), v.literal("life")), sourceMessageId: v.optional(v.id("messages")), expiresDays: v.optional(v.number()), after: v.optional(v.string()), supersedesNoteId: v.optional(v.string()), epoch: v.optional(v.number()) },
  handler: async (ctx, a): Promise<{ added: boolean; epoch?: number }> => {
    const c = (await ctx.db.get(a.creatorId)) as Doc<"creators"> | null;
    if (!canLearn(c) || (a.epoch ?? 0) !== (c.memoryEpoch ?? 0)) return { added: false };
    const norm = fold(a.text);
    const source = a.sourceMessageId ? await ctx.db.get(a.sourceMessageId) : null;
    if (!norm || (a.sourceMessageId && (!evidence(c, source) || source.memoryProcessedAt))) return { added: false };
    if (source) {
      const body = fold(source.body);
      const name = c.firstName && norm === "call them " + fold(c.firstName) && body.includes(fold(c.firstName));
      if ((!body.includes(norm) && !name) || c.notes.some(n => n.sourceMessageId === source._id)) return { added: false };
    }
    const now = Date.now();
    let notes = [...c.notes];
    const superseded = a.supersedesNoteId && source ? notes.find(n => n.id === a.supersedesNoteId && !n.tombstonedAt) : undefined;
    if (a.supersedesNoteId && (!superseded || !source || source.ts < superseded.at)) return { added: false };
    if (superseded) notes = await retireSource(ctx, c, superseded.sourceMessageId, superseded.id);
    const dup = notes.find((n) => !n.tombstonedAt && n.text.toLowerCase().replace(/\s+/g, " ").trim() === norm);
    if (dup) {
      dup.at = now;
      dup.confirmedAt = now; // they said it again: confirmed
      await ctx.db.patch(c._id, { notes, updatedAt: now });
      return { added: false, ...(superseded ? { epoch: (c.memoryEpoch ?? 0) + 1 } : {}) };
    }
    const id = `n_${now}_${Math.floor(Math.random() * 1e6)}`;
    // Preserve the planning window on a correction, never a guessed outcome.
    const expiresHint = a.expiresDays && Number.isFinite(a.expiresDays) && a.expiresDays > 0
      ? now + Math.min(365, a.expiresDays) * 86_400_000 : a.kind === "life" ? superseded?.expiresHint : undefined;
    notes.push({ id, text: a.text, kind: a.kind, sourceMessageId: a.sourceMessageId, at: source?.ts ?? now, expiresHint });
    await ctx.db.patch(c._id, { notes: notes.slice(-60), updatedAt: now }); // a bounded memory; the oldest fall off, the dossier keeps what mattered
    await ctx.scheduler.runAfter(0, internal.agent.memory.index, { creatorId: c._id, kind: "note", refId: id, text: a.text });
    return { added: true, ...(superseded ? { epoch: (c.memoryEpoch ?? 0) + 1 } : {}) };
  },
});

/** A rule in their words, once; the same words twice is not two rules. */
export const addRule = internalMutation({
  args: { creatorId: v.id("creators"), verbatim: v.string(), sourceMessageId: v.optional(v.id("messages")), epoch: v.optional(v.number()), supersedesRule: v.optional(v.string()) },
  handler: async (ctx, a): Promise<{ added: boolean; superseded?: boolean }> => {
    const creator = await ctx.db.get(a.creatorId);
    if (!canLearn(creator) || (a.epoch ?? 0) !== (creator.memoryEpoch ?? 0)) return { added: false };
    const source = a.sourceMessageId ? await ctx.db.get(a.sourceMessageId) : null;
    const norm = fold(a.verbatim);
    if (!norm || (a.sourceMessageId && (!evidence(creator, source) || source.memoryProcessedAt ||
        !fold(source.body).includes(norm)))) return { added: false };
    const active = await ctx.db.query("directives").withIndex("by_creator_and_active", q =>
      q.eq("creatorId", a.creatorId).eq("active", true)).collect();
    if (active.some(d => fold(d.verbatim) === norm)) return { added: false };
    let superseded = false;
    if (a.supersedesRule) {
      const previous = active.find(d => fold(d.verbatim) === fold(a.supersedesRule!));
      if (!previous || (source && source.ts < previous.createdAt)) return { added: false };
      await ctx.db.patch(previous._id, { active: false, supersededAt: Date.now() });
      await retireSource(ctx, creator, previous.sourceMessageId);
      superseded = true;
    }
    await ctx.db.insert("directives", { creatorId: a.creatorId, kind: "rule", verbatim: a.verbatim, active: true, source: "chat", sourceMessageId: a.sourceMessageId, createdAt: source?.ts ?? Date.now() });
    return { added: true, ...(superseded ? { superseded } : {}) };
  },
});

const DAY_INDEX: Record<string, number> = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };
/** Pure: their stated filming time, held to shapes the week planner can use. Null when there's nothing usable. */
export function parseFilmTime(x: unknown): { days: number[]; hour: number | null; said: string } | null {
  if (!x || typeof x !== "object") return null;
  const o = x as { days?: unknown; hour?: unknown; quote?: unknown };
  const days = Array.from(new Set((Array.isArray(o.days) ? o.days : []).map((d) => DAY_INDEX[String(d).slice(0, 3).toLowerCase()]).filter((n): n is number => typeof n === "number"))).sort();
  const h = typeof o.hour === "number" && Number.isInteger(o.hour) && o.hour >= 5 && o.hour <= 23 ? o.hour : null;
  const said = typeof o.quote === "string" ? o.quote.trim().slice(0, 160) : "";
  if (!said || (!days.length && h === null)) return null;
  return { days, hour: h, said };
}

/** What they asked to be called, only from their own message (a name nobody typed is never saved). */
export const setFirstName = internalMutation({
  args: { creatorId: v.id("creators"), sourceMessageId: v.id("messages"), name: v.string(), epoch: v.number() },
  handler: async (ctx, a): Promise<boolean> => {
    const c = await ctx.db.get(a.creatorId);
    const source = await ctx.db.get(a.sourceMessageId);
    const name = cleanNamePart(a.name);
    if (!canLearn(c) || !name || (c.memoryEpoch ?? 0) !== a.epoch || !evidence(c, source) || source.memoryProcessedAt || !new RegExp(`\\b${name}\\b`, "i").test(source.body)) return false;
    await ctx.db.patch(a.creatorId, { firstName: name, updatedAt: Date.now() });
    return true;
  },
});

export const setFilmPrefs = internalMutation({
  args: { creatorId: v.id("creators"), sourceMessageId: v.id("messages"), days: v.array(v.number()), hour: v.union(v.number(), v.null()), said: v.string(), epoch: v.number() },
  handler: async (ctx, a): Promise<boolean> => {
    const c = await ctx.db.get(a.creatorId);
    const source = await ctx.db.get(a.sourceMessageId);
    // Their own words from their own message, like every other memory.
    if (!canLearn(c) || (c.memoryEpoch ?? 0) !== a.epoch || !evidence(c, source) || source.memoryProcessedAt ||
        !a.said.trim() || !fold(source.body).includes(fold(a.said)) || source.ts < (c.filmPrefs?.at ?? 0) ||
        a.days.some(d => !Number.isInteger(d) || d < 0 || d > 6) ||
        (a.hour !== null && (!Number.isInteger(a.hour) || a.hour < 5 || a.hour > 23))) return false;
    await ctx.db.patch(a.creatorId, { filmPrefs: { days: a.days, hour: a.hour, said: a.said, at: source.ts }, updatedAt: Date.now() });
    return true;
  },
});

/** What she can save from what they say, in their words. The last five are the getting-to-know-them answers (onboarding/knowThem). */
export const EXPERIENCE_KINDS = ["goal", "preference", "effort", "decision", "commitment", "hesitation", "origin", "boundary", "audience", "proud"] as const;
export type ExperienceKind = (typeof EXPERIENCE_KINDS)[number];

export const recordExperience = internalMutation({
  args: { creatorId: v.id("creators"), sourceMessageId: v.id("messages"), kind: v.union(...EXPERIENCE_KINDS.map((k) => v.literal(k))), quote: v.string(), reason: v.optional(v.string()), blockId: v.optional(v.string()), epoch: v.number() },
  handler: async (ctx, a): Promise<boolean> => {
    const c = await ctx.db.get(a.creatorId);
    const source = await ctx.db.get(a.sourceMessageId);
    if (!canLearn(c) || (c.memoryEpoch ?? 0) !== a.epoch || !evidence(c, source) || source.memoryProcessedAt) return false;
    const quote = a.quote.trim();
    if (a.kind !== "commitment" && a.blockId) return false;
    if (!quote || !source.body.toLowerCase().includes(quote.toLowerCase()) || (a.reason && !source.body.toLowerCase().includes(a.reason.toLowerCase()))) return false;
    const key = `experience:${source._id}:${a.kind}`;
    if (await ctx.db.query("personalRecords").withIndex("by_creator_key", (q) => q.eq("creatorId", c._id).eq("key", key)).first()) return false;
    const id = a.blockId ? ctx.db.normalizeId("calendarBlocks", a.blockId) : null;
    const block = id ? await ctx.db.get(id) : null;
    if (a.blockId && (!block || block.creatorId !== c._id)) return false;
    await ctx.db.insert("personalRecords", { creatorId: c._id, key, kind: a.kind, text: quote, reason: a.reason, blockId: block?._id, sourceMessageIds: [source._id], sourcePostIds: [], sourceNoteIds: [], active: true, at: source.ts });
    return true;
  },
});
