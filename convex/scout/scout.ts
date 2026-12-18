import { clip, clipWords } from "../lib/clip";
/**
 * `scout` (plan §11.2 #6): after the rails pass, the ranked candidates go to the
 * writer with private context and verified observations. It decides
 * which are notable and which fit this creator, and writes one message with links
 * and one-tap options. Everything else is held or dropped with the model's reason.
 */

import { v } from "convex/values";
import { HOURLY_SPREAD_MS, spreadDelays } from "../core/fanout";
import { rideAlongLine } from "../core/unseen";
import { internalAction } from "../_generated/server";
import { internalMutation } from "../lib/functions";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { callModel } from "../core/llm";
import { REGISTRY } from "../agent/registry";
import { buildPrefix, producedStamp } from "../agent/context";
import { pickMilestone } from "../agent/history";
import { localDateKey, zonedTimeToEpoch } from "../calendar/time";
import { investigate } from "../agent/investigate";
import { THRESHOLDS } from "../config/thresholds";
import { critique, tooLong } from "../agent/critic";
import { currentReadback, localHourMinute, winSource } from "./gate";
import { internalQuery } from "../_generated/server";
import { LOOKUPS } from "../agent/playbooks";
import { respectEmojiHabit } from "../agent/voice";
import { pairedRows } from "../core/schedule";
import { drillCheck, faultFor } from "../eval/faults";
import { DAILY_EXAMPLES, EXAMPLE_SKILL, VIEWER_SKILL, isExample, linkFor, stillRelevant, usableTransfer, watchExample, type Viewing } from "./viewer";
import { scrubPostIds } from "../core/plainLanguage";

/** The share URL without its tracking query: what a person would paste. */
export function cleanLink(url: string): string {
  return url.replace(/\?.*$/, "");
}

/**
 * Is this post's link already in the text? By the post id, not the exact string: the model
 * writes the clean URL and the evidence carries the share URL with tracking on it. Live
 * 2026-09-06 the same link went out twice for that reason.
 */
export function hasLink(text: string, url: string): boolean {
  const id = url.match(/\/(?:video|photo)\/(\d+)/)?.[1] ?? url.match(/instagram\.com\/(?:p|reel|reels)\/([A-Za-z0-9_-]+)/)?.[1] ?? null;
  if (id && text.includes(id)) return true;
  return text.includes(cleanLink(url));
}

export const SCOUT_SKILL = `scout
If the idea is a breakout, a sound or a shape of the week, it goes stale in days: say so in one clause and point at the nearest free window in the prefix. Say what got you about it as a viewer first, one line, before any number: the moment, named from the evidence you were given, never a timestamp or a detail you were not given. Then why it worked and their version. Send the message the way a person texts: two or three short texts, not one block. Put a line containing only --- between them inside "message"; the link is the very last line of the last text, after your question, never in the middle.
When: the gate has passed and there are candidates. Six kinds: "breakout" (an account they admire, above its own normal), "shape" (a fast result on a search for one of their topics this week. Search region is where the query ran and says nothing about a post’s origin or local popularity), "win" (THEIR OWN post crossing 3× their normal; the message is a real, specific celebration, then the likely why ONLY if something in its "pack" points to it (say what points to it; if nothing does, offer to dig into why instead of guessing), then the one thing to do in the next day or two while the audience is warm, tied to this post: the part two people are asking for, a reply to the top comment, the same format again), "sound" (a sound two or more accounts in their lane used this week; look it up with sound_info and sound_videos before judging: is it rising, is it the kind of sound they use, what would THEIR video on it be), "worth_seeing" (a post from outside their lane, often from the platform's trending feed, whose FORMAT the screener marked as transferable; the topic is not theirs and that is fine; at most one of these a day), and "calendar" (something on THEIR OWN calendar two or more days out that a post could ride: the message names the event, the shape of the post it makes possible, and proposes ONE filming block before it, with a day and a time on their clock; "version.block" carries that block and the question at the end is whether to block it).
The judgment: which of these, if any, is notable (a real breakout above that account's own normal, not just a big account being big) AND fits this creator. Fit is two questions, and either can carry it: does the TOPIC belong to them, and does the FORMAT transfer (the structure, the hook shape, the angle, the humor, the pacing) to their subject even though the topic is somebody else's. A comedy bit, a list with a cut to an object on every point, a hook that opens on a thing instead of a face: those travel. Never reject a candidate only because it is outside their lane; reject it because neither the topic nor the format is theirs, and say which. When the pick is a transfer, the message says the source is not their world, names exactly what transfers (the structure, not the joke), and gives their version on their subject in one line. Default is still no. Pick at most one. If one fits, write the message: the evidence (who, how far above their normal, how old), the link, what the post does (only describe visuals from that post’s watched field; a transcript gives you the words alone), and their version: a hook line, the length, the sound if known, one line of on-screen text. End with exactly one question that has a decision behind it.

⚠️ A "shape" candidate comes from one page of search results, so there IS NO per-account normal for it and its ratio is not a real multiple. Never write "Nx their normal" for a shape. Say the plain view count and, if you have it, how it compares to their lane's median this week. The same goes for any candidate whose ratio you were not given. Inventing a multiple to make a sentence land is the one thing that ends this job.

Sound: name a real one or say original audio. If you name a sound it must be one a lookup actually returned (sound_info, sound_videos, or the candidate's own sound), and you say in three words why it fits. "a trending sound", "whatever is on your fyp" or "an upbeat track" is a refusal to do the work: say "your own audio" instead, which is honest and often right.

The on-screen text and the hook are the part they will actually read on the screen, so they are held to the voice rules above: their length, their case, their kind of joke, one concrete noun from their life, and a line no other creator in the niche could post word for word.
The reason it fits must name one concrete bit, post, preference, or recurring subject from THIS creator's context. "totally your lane" is not a reason. Follow their measured writing habits in the voice section, including emoji: when it says 0% use an emoji, use none.
"forYou" (§24): on a day nothing is an idea for them, one candidate they would simply enjoy (their humour, their world, a bit you two have), with one line and NO ask: "saw this, thought of you" in your words. Only when it is genuinely for them; null is the default.
Taste: each candidate carries "taste", their history with things like it; the prefix carries the note you keep on what they take. Weigh it, don't obey it: a "passed on" is a reason to pick something else unless this one is clearly different, and say what's different. Name the idea's features honestly in "features"; they are how you learn from what they do next. If the prompt says the explore slot is open, you may pick something outside their usual, set "newForYou": true, and say in the message that it's not their usual.
Output ONLY JSON:
{"pick": {"postId": "", "notable": true, "fit": "yes|maybe|no", "fitWhy": "≤160, written TO them in your voice (you, your), in plain words with no multiples, numbers or stats, because they read it in their app under \"why it's for you\": e.g. \"your deadpan post-run clips are your best format, and this is one\"", "transfer": false, "newForYou": false, "features": {"format": "talking-head|skit|vlog|tutorial|list|reaction|duet|pov|grwm|text-on-screen|other", "topics": ["≤3 short tags"], "tone": "serious|deadpan|ironic|hype|warm", "lengthBucket": "<15|15-30|30-60|60+", "sound": "trending|original|none"}, "message": "≤900 chars, in your voice, normal capitalization, no bullets", "version": {"hook": "≤120", "onScreenText": "≤80", "lengthSec": 0, "sound": "≤80 or ''", "block": {"startLocal": "YYYY-MM-DDTHH:MM on their clock", "lengthMin": 60, "title": "≤60, starts with 'film:'"} | null}} | null,
 "rejected": [{"postId": "", "why": "≤80, must say whether the topic or the format was the problem"}], "forYou": {"postId": "", "line": "≤160: one line, no ask, why you thought of them"} | null}` + LOOKUPS.scout;

export const writeIdea = internalMutation({
  args: {
    creatorId: v.id("creators"),
    signalId: v.id("signals"),
    evidenceLinks: v.array(v.string()),
    fit: v.union(v.literal("yes"), v.literal("maybe"), v.literal("no")),
    fitWhy: v.string(),
    version: v.any(),
    messageText: v.string(),
    produced: v.object({ skillVersion: v.string(), model: v.string(), thresholdsVersion: v.string() }),
    features: v.optional(v.object({ format: v.string(), topics: v.array(v.string()), tone: v.string(), lengthBucket: v.string(), sound: v.string(), source: v.string(), account: v.optional(v.string()) })),
    urgency: v.optional(v.union(v.literal("now"), v.literal("any"))),
    newForYou: v.optional(v.boolean()),
  },
  handler: async (ctx, a): Promise<Id<"ideas"> | null> => {
    const c=await ctx.db.get(a.creatorId);
    const signal=await ctx.db.get(a.signalId);
    if (!c || !signal || signal.creatorId!==c._id) return null;
    if (c.beta && isExample(signal) && (!await stillRelevant(ctx,c,signal) || a.evidenceLinks.length!==1 ||
      linkFor(signal,c)?.url!==a.evidenceLinks[0])) return null;
    if (c.beta && signal.kind==="win" && (signal.verdict!=="pending" || a.evidenceLinks.length!==1 ||
      a.evidenceLinks[0]!==signal.url || !await currentReadback(ctx,c,winSource(signal),"win",signal.url))) return null;
    return await ctx.db.insert("ideas", {
      urgency: a.urgency,
      features: a.features,
      newForYou: a.newForYou,
      creatorId: a.creatorId,
      signalId: a.signalId,
      evidenceLinks: a.evidenceLinks,
      fit: a.fit,
      fitWhy: scrubPostIds(a.fitWhy),
      version: a.version,
      ...(c.beta && isExample(signal) && a.version?.first && a.version?.payoff
        ? { shotList:[a.version.first,a.version.next,a.version.payoff].filter(x=>typeof x==="string"&&x.trim()).join("\n") } : {}),
      messageText: a.messageText,
      status: "sent",
      produced: a.produced,
      createdAt: Date.now(),
    });
  },
});

export const linkIdeaMessage = internalMutation({
  args: { ideaId: v.id("ideas"), messageId: v.id("messages"), sentAt: v.number() },
  handler: async (ctx, a): Promise<null> => {
    await ctx.db.patch(a.ideaId, { messageId: a.messageId, sentAt: a.sentAt });
    await ctx.db.patch(a.messageId, { ideaId: a.ideaId });
    return null;
  },
});

/** How often she drafts a new idea for someone who isn't reading (no idea opened in a week, texts unanswered). */
export const NOT_READING_EVERY_MS = 3 * 86_400_000;

/** Pure: why to skip today's draft, or null. */
export function notReadingHold(i: { lastSeenAt: number | null; unanswered: number; lastDraftAt: number | null; now: number }): string | null {
  const reading = i.lastSeenAt !== null && i.now - i.lastSeenAt < 7 * 86_400_000;
  if (reading || i.unanswered < 2) return null;
  return i.lastDraftAt !== null && i.now - i.lastDraftAt < NOT_READING_EVERY_MS ? "not reading lately: a new idea every few days, not daily" : null;
}

export const notReading = internalQuery({
  args: { creatorId: v.id("creators"), now: v.number() },
  handler: async (ctx, a): Promise<string | null> => {
    const ideas = (await ctx.db.query("ideas").withIndex("by_creator", (q) => q.eq("creatorId", a.creatorId)).order("desc").take(60)) as Doc<"ideas">[];
    const lastSeenAt = ideas.reduce<number | null>((m, i) => (i.seenAt && (m === null || i.seenAt > m) ? i.seenAt : m), null);
    const lastDraftAt = ideas[0]?.createdAt ?? null;
    const msgs = (await ctx.db.query("messages").withIndex("by_creator_and_ts", (q) => q.eq("creatorId", a.creatorId).gte("ts", a.now - 21 * 86_400_000)).collect()) as Doc<"messages">[];
    const lastIn = msgs.filter((m) => m.direction === "in").reduce((x, m) => Math.max(x, m.ts), 0);
    const unanswered = msgs.filter((m) => m.direction === "out" && m.proactive === true && m.ts > lastIn).length;
    return notReadingHold({ lastSeenAt, unanswered, lastDraftAt, now: a.now });
  },
});

/** One creator's scout pass. Rails → candidates → the skill → at most one message. */
export const run = internalAction({
  args: { creatorId: v.id("creators"), dryRun: v.optional(v.boolean()), ignoreRails: v.optional(v.boolean()) },
  handler: async (ctx, args): Promise<{ sent: boolean; reason: string; dry?: { message: string; pick: unknown; rejected?: unknown; evidence: unknown; trace: unknown } }> => {
    const now = Date.now();
    const g = await ctx.runQuery(internal.scout.gate.railsFor, { creatorId: args.creatorId, now });
    if (!g) return { sent: false, reason: "creator not found" };
    /**
     * ⚠️ `ignoreRails` is for MEASUREMENT ONLY, and only alongside `dryRun`, which cannot
     * send. The rails are environmental — quiet hours, the daily cap, an open question — so
     * a regression suite run at 1am for a Los Angeles creator measures nothing at all, which
     * is exactly what happened the first time this gate ran. The rails have their own tests;
     * this path exists to test the writer, not the delivery policy.
     */
    const skipRails = args.ignoreRails === true && args.dryRun === true;
    if (!g.rails.ok && !skipRails) return { sent: false, reason: g.rails.reason ?? "rails" };
    // Not reading (2026-11-02): no ideas opened in a week and her texts going unanswered. Drafting a new idea
    // every day only piles up an inbox nobody opens (a tester had 14 unread) and spends on every one. One every
    // few days, so the weekly text still has something fresh.
    if (!skipRails) {
      const slow = await ctx.runQuery(internal.scout.scout.notReading, { creatorId: args.creatorId, now });
      if (slow) return { sent: false, reason: slow };
    }
    if (g.tasteDropped.length && !args.dryRun) await ctx.runMutation(internal.scout.gate.setVerdicts, { verdicts: g.tasteDropped.map((d) => ({ signalId: d.signalId, verdict: "dropped" as const, why: d.why })) });
    // §13.9 / §13.10 (5): after three passes on one account she asks once whether to stop watching it.
    for (const ask of args.dryRun ? [] : g.askStop) {
      await ctx.runMutation(internal.core.messages.send, { creatorId: args.creatorId, surface: "telegram", body: `you've passed on the last three from @${ask.handle}. want me to stop watching them, or keep them on the list and just be pickier?`, dedupeKey: `askstop:${ask.trackedAccountId}`, proactive: false, kind: "status", buttons: [{ id: `watch:${ask.trackedAccountId}:stop`, label: "stop watching" }, { id: `watch:${ask.trackedAccountId}:keep`, label: "keep, be pickier" }] });
    }
    if (g.candidates.length === 0) return { sent: false, reason: g.tasteDropped.length ? "no candidates (taste dropped the rest)" : "no candidates" };
    const withdrawn={sent:false,reason:"post access changed"};
    const wins=g.creator.beta ? g.candidates.filter(s=>s.kind==="win") : [];
    const current=async(s:Doc<"signals">)=>!!s.postRevision && await ctx.runQuery(internal.scout.gate.currentWin,{
      creatorId:args.creatorId,signalId:s._id,revision:s.postRevision,
    });
    const stillAvailable=async()=>{
      for (const s of wins) if (!await current(s)) return false;
      return true;
    };

    // A hit on the watchlist or a keyword is a lead, not a watch. Leave
    // the rest pending. A transcript can never stand in for the clip.
    const watched=new Map<string,Viewing>();
    if (g.creator.beta) {
      const shortlist:Doc<"signals">[]=[];
      const inspected=new Set<string>();
      for (const signal of g.candidates) {
        if (!isExample(signal)) {shortlist.push(signal); continue;}
        const link=linkFor(signal,g.creator);
        if (!link || inspected.has(link.url) || inspected.size>=DAILY_EXAMPLES) continue;
        inspected.add(link.url);
        const record=await watchExample(ctx,g.creator,signal,args.dryRun);
        if (!record) continue;
        watched.set(signal._id,record);
        // A sound signal can cite a group. Only the clip we watched
        // may take credit for this particular idea.
        shortlist.push({...signal,sourcePostIds:[link.postId!],url:link.url});
      }
      g.candidates=shortlist;
      if (!shortlist.length) return {sent:false,reason:"no usable watched examples"};
    }
    // ⚠️ `ratio` is meaningless for a "shape" candidate (no tracked account, so no normal).
    // It is sent as null rather than a number the model will read as a multiple and cite.
    const evidence: Array<{ postId: string; kind: string; url: string; ratio: number | null; why: string; transcript: string | null; handle: string | null; taste: string; watched?:Viewing; pack?: Record<string, unknown> }> = [];
    for (const s of g.candidates) {
      /**
       * The stored URL first. Parsing it back out of `why` was the old way, and `why` gets
       * overwritten with the model's reason when a verdict is recorded, so a re-judged
       * signal lost its link entirely and she wrote about a post nobody could open.
       */
      const url = s.url ?? (s.detected ?? s.why).split("; ").pop() ?? "";
      // A denied win is not a link we may transcribe or show the writer.
      const pack = s.kind === "win" ? await ctx.runQuery(internal.agent.opinion.packForPostId, { creatorId: args.creatorId, postId: s.sourcePostIds[0] }) : null;
      if (g.creator.beta && s.kind==="win" && (!pack || !await current(s))) return withdrawn;
      let transcript: string | null = null;
      let handle: string | null = null;
      if (s.trackedAccountId) {
        const t = (await ctx.runQuery(internal.scout.scout.trackedHandle, { id: s.trackedAccountId })) ?? null;
        handle = t;
      }
      const sequence=watched.get(s._id);
      if (sequence) {
        handle=linkFor(s,g.creator)?.handle ?? handle;
        evidence.push({postId:s.sourcePostIds[0],kind:s.kind,url,ratio:s.kind==="breakout"?s.score:null,
          why: s.kind === "shape" ? "One result from a topic search, no account baseline." : "Public example",
          transcript:null, handle, taste:g.tasteHints[s._id]??"",watched:sequence});
        continue;
      }
      if (s.kind !== "calendar" && url.startsWith("http")) {
        try {
          const r = await ctx.runAction(internal.reads.read.read, { kind: "post.transcript", params: { platform: url.includes("tiktok.com") ? "tiktok" : "instagram", url }, creatorId: args.creatorId });
          transcript = ((r.value as { transcript?: string | null } | null)?.transcript ?? null)?.slice(0, 1200) ?? null;
        } catch {
          transcript = null;
        }
      }
      evidence.push({ postId: s.sourcePostIds[0], kind: s.kind, url, ratio: s.kind === "shape" ? null : s.score, why: s.detected ?? s.why, transcript, handle, taste: g.tasteHints[s._id] ?? "", ...(pack ? { pack: pack.facts } : {}) });
    }

    const gathered = await ctx.runQuery(internal.agent.context.gather, { creatorId: args.creatorId });
    if (!gathered) return { sent: false, reason: "creator not found" };
    if (!await stillAvailable()) return withdrawn;
    const justExamples = watched.size>0 && watched.size===evidence.length;
    const prefix = buildPrefix({ creator: gathered.creator, directives: gathered.directives, skill: justExamples ? EXAMPLE_SKILL : watched.size ? SCOUT_SKILL + "\n" + VIEWER_SKILL : SCOUT_SKILL, personal: gathered.personal, voice: gathered.voice, history: gathered.history });
    const spec = REGISTRY.writer;
    const user = justExamples
      ? "Which one, if any, gives me a video I can actually make?\n"+JSON.stringify(evidence.map(({postId,watched,taste})=>({postId,watched,taste})))
      : `Candidates (kind: breakout / shape / win / calendar), ranked; for posts, ratio is how far above that account's own normal:\n${JSON.stringify(evidence)}\n\nToday on their clock: ${localDateKey(now, g.creator.timezone)}, ${g.rails.localHour}:00 (${g.creator.timezone}). Messages already sent today: ${g.rails.sentToday}.${g.exploreOpen ? " The explore slot is open: one idea in five may be outside their usual, flagged newForYou." : ""}`;
    // §13.11: the writer may look things up (the sound, the comments, the author's normal, their own rhymes) before judging.
    const inv = await investigate(ctx, { creatorId: args.creatorId, purpose: "scout", prefix, user, temperature: 0.5, maxTokens: 1400,
      ...(justExamples ? {budget:{calls:0,credits:0,deadlineAt:now+60_000}} : {}) });
    if (!await stillAvailable()) return withdrawn;
    if (!inv.content) {
      /**
       * A writer outage used to be invisible: runOne logged it and returned, the hourly pass is not a
       * `jobs` row, so no dead letter, no alert, and a day of no ideas looked like a quiet lane
       * (outage drill, 2026-09-24). Now the operator sees it; the signals stay pending for the next pass.
       */
      if (inv.ended === "model_error" && !args.dryRun) {
        const fault = await faultFor(ctx, args.creatorId, "openrouter", { model: REGISTRY.writer.primary, count: false });
        await ctx.runMutation(internal.core.smoke.record, { vendor: "openrouter", check: drillCheck("scout", fault), ok: false, detail: { creatorId: args.creatorId, lookups: inv.trace.length } });
      }
      return { sent: false, reason: `scout ${inv.ended === "model_error" ? "model failed" : "gave no answer"} after ${inv.trace.length} lookups` };
    }
    const result = { ok: true as const, content: inv.content };
    if (inv.trace.length && !args.dryRun) await ctx.runMutation(internal.scout.gate.setInvestigation, { signalIds: g.candidates.map((s) => s._id), trace: inv.trace });

    let parsed: { pick: null | { postId: string; notable: boolean; fit: "yes" | "maybe" | "no"; fitWhy: string; message: string; version: unknown; newForYou?: boolean; visual?: boolean; features?: { format?: string; topics?: string[]; tone?: string; lengthBucket?: string; sound?: string } }; rejected?: Array<{ postId: string; why: string }>; forYou?: { postId: string; line: string } | null };
    try {
      const m = result.content.match(/\{[\s\S]*\}/);
      parsed = JSON.parse(m ? m[0] : "{}") as typeof parsed;
    } catch {
      console.error(`[scout] invalid writer response after ${inv.trace.length} lookups (${inv.ended})`);
      return { sent: false, reason: "scout returned no JSON" };
    }

    const verdicts: Array<{ signalId: Id<"signals">; verdict: "sent" | "held" | "dropped"; why: string }> = [];
    const rejectedWhy = new Map((parsed.rejected ?? []).map((r) => [r.postId, r.why]));
    const pick = parsed.pick && parsed.pick.notable && parsed.pick.fit !== "no" ? parsed.pick : null;
    for (const s of g.candidates) {
      const id = s.sourcePostIds[0];
      if (pick && pick.postId === id) continue;
      verdicts.push({ signalId: s._id, verdict: "dropped", why: rejectedWhy.get(id) ?? (parsed.pick?.postId === id ? `not a fit: ${parsed.pick.fitWhy}` : "not picked") });
    }

    if (!pick || !pick.message?.trim()) {
      if (args.dryRun) return { sent: false, reason: "nothing worth their time today", dry: { message: "", pick: parsed.pick, rejected: parsed.rejected ?? [], evidence, trace: inv.trace } };
      // §24: a day with no idea can still carry "saw this, thought of you", once or twice a week, no ask.
      const fy = parsed.forYou;
      const fySignal = fy ? g.candidates.find((s) => s.sourcePostIds.includes(fy.postId)) : undefined;
      const fyUrl = fySignal ? (fySignal.why.match(/https?:\/\/\S+/)?.[0] ?? null) : null;
      if (fy && fyUrl && !(g.creator.beta && fySignal && (fySignal.kind === "win" || isExample(fySignal)))) await ctx.runAction(internal.agent.cadence.forYou, { creatorId: args.creatorId, postId: fy.postId, url: fyUrl, line: fy.line, now });
      await ctx.runMutation(internal.scout.gate.setVerdicts, { verdicts });
      return { sent: false, reason: "nothing worth their time today" };
    }
    const signal = g.candidates.find((s) => s.sourcePostIds[0] === pick.postId);
    if (!signal) return {sent:false,reason:"unknown pick"};
    if (pick.fit === "maybe" && !args.dryRun) {
      verdicts.push({ signalId: signal._id, verdict: "held", why: `maybe: ${pick.fitWhy}` });
      await ctx.runMutation(internal.scout.gate.setVerdicts, { verdicts });
      return { sent: false, reason: "held for the weekly review" };
    }

    const ev = evidence.find((e) => e.postId === pick.postId);
    if (ev?.watched) {
      if (pick.fit !== "yes" || !usableTransfer(pick.version, ev.watched, pick.message))
        return {sent:false, reason:"no supported moment and shoot"};
      if (/https?:\/\/|www\.|\btiktok\.com\//i.test(pick.message))
        return {sent:false, reason:"extra link"};
      const {hook, sourceMoment, first, next, payoff} = pick.version as Record<string, string>;
      pick.version = {hook, sourceMoment, first, ...(next ? {next} : {}), payoff};
    }
    const links = ev?.url && signal.kind !== "calendar" ? [ev.url] : [];
    const produced = producedStamp(spec.primary);

    // The reference and the shoot have different owners. Nothing the writer
    // invents for a shot can serve as evidence that the creator has it.
    const criticEvidence = ev?.watched ? {
      url: ev.url,
      referenceOnly: ev.watched,
      creatorFacts: {niche: gathered.creator.niche, preferences: gathered.creator.creativePrefs},
    } : ev;
    const dossierVoice = (gathered.creator.dossier as { voice?: unknown; persona?: unknown } | undefined);
    const directiveTexts = gathered.directives.map((d) => d.verbatim);
    let text = respectEmojiHabit(pick.message.trim(), gathered.voice);
    /**
     * ⭐ The link is a FACT, not prose, so code guarantees it — and BEFORE the critic, so the
     * critic judges the message as it will actually be sent. With the append after the critic,
     * the critic failed the linkless draft for no_link, the rewrite was linkless too, and the
     * whole idea was dropped: the second eval scenario sent nothing every run for that reason.
     * Never the other way round: a link the evidence lacks is not invented.
     */
    if (links[0] && (ev?.watched || !hasLink(text, links[0]))) text = `${text}\n\n${cleanLink(links[0])}`;

    /**
     * A milestone rides an existing message, never its own touch (Sprint 4c). Only on a win,
     * because that is the one message where a line of "and by the way" belongs, and it is
     * said once ever: `markSaid` is the record, not her memory.
     */
    let milestoneKey: string | null = null;
    if (signal.kind === "win" && !args.dryRun) {
      const mi = await ctx.runQuery(internal.agent.history.milestoneInputs, { creatorId: args.creatorId });
      const m = mi ? pickMilestone(mi) : null;
      if (m) { text = `${text}\n\n${m.line}`; milestoneKey = m.key; }
    }
    let verdict = tooLong(text) ? { pass: false, problems: ["too_long" as const], note: "over the length cap" } : await critique(ctx, { creatorId: args.creatorId, kind: "scout", text, evidence: criticEvidence, ...(ev?.watched ? {proposedShoot: pick.version} : {}), voice: { voice: dossierVoice?.voice, persona: dossierVoice?.persona }, directives: directiveTexts });
    let criticSkipped = Boolean(verdict.skipped);
    // Changing just the prose cannot fix an unsupported saved shot plan.
    // For an unsolicited example, drop both and wait for a better one.
    if (!verdict.pass && !ev?.watched) {
      if (!await stillAvailable()) return withdrawn;
      const rewrite = await callModel(ctx, { creatorId: args.creatorId, purpose: "scout_rewrite", model: spec.primary, messages: [{ role: "system", content: prefix }, { role: "user", content: `${user}\n\nYour previous message was rejected by the critic for: ${verdict.problems.join(", ")} (${verdict.note}). Rewrite ONLY the message text for post ${pick.postId}, fixing exactly that. Output the message text only, no JSON.` }], temperature: 0.4, maxTokens: 600, apiKey: process.env.OPENROUTER_API_KEY ?? "" });
      if (!await stillAvailable()) return withdrawn;
      if (rewrite.ok && rewrite.content.trim()) {
        text = respectEmojiHabit(rewrite.content.trim(), gathered.voice);
        verdict = tooLong(text) ? { pass: false, problems: ["too_long" as const], note: "still over the length cap" } : await critique(ctx, { creatorId: args.creatorId, kind: "scout", text, evidence: criticEvidence, voice: { voice: dossierVoice?.voice, persona: dossierVoice?.persona }, directives: directiveTexts });
        criticSkipped = criticSkipped || Boolean(verdict.skipped);
      }
    }
    if (!verdict.pass) {
        if (args.dryRun) return { sent: false, reason: `dropped by the critic: ${verdict.problems.join(", ")}`, dry: { message: "", pick, evidence, trace: inv.trace } };
        verdicts.push({ signalId: signal._id, verdict: "dropped", why: `critic: ${verdict.problems.join(", ")}; ${verdict.note}` });
        await ctx.runMutation(internal.scout.gate.setVerdicts, { verdicts });
        return { sent: false, reason: `dropped by the critic: ${verdict.problems.join(", ")}` };
    }

    /**
     * ⚠️ The dry run stops HERE, after the critic, not before it.
     *
     * It used to return the raw writer output, so the eval suite measured a draft that
     * production would never send. The gate's very first finding was a missing link, which
     * the critic's `no_link` rule catches every time — the defect was only ever visible
     * because the measurement skipped the gate the real path goes through. An eval that
     * measures something other than what ships is worse than no eval.
     */
    if (!await stillAvailable()) return withdrawn;
    if (ev?.watched) {
      if (criticSkipped || !usableTransfer(pick.version,ev.watched,text)) return {sent:false,reason:"unreviewed example"};
      if (!text.endsWith("\n\n"+cleanLink(ev.url))) return {sent:false, reason:"missing source"};
    }
    if (args.dryRun) return { sent: false, reason: "dry run", dry: { message: text, pick, evidence, trace: inv.trace } };
    pick.message = text;
    const f = pick.features ?? {};
    const features = { format: String(f.format ?? "other"), topics: (f.topics ?? []).map(String).slice(0, 3), tone: String(f.tone ?? "unknown"), lengthBucket: String(f.lengthBucket ?? "unknown"), sound: String(f.sound ?? "unknown"), source: signal.kind, account: ev?.handle ?? undefined };
    // A breakout, a rising sound, a shape of the week or a calendar event goes stale in days; a win or a worth-seeing can wait.
    const urgency: "now" | "any" = signal.kind === "breakout" || signal.kind === "sound" || signal.kind === "shape" || signal.kind === "calendar" ? "now" : "any";
    const ideaId = await ctx.runMutation(internal.scout.scout.writeIdea, { creatorId: args.creatorId, signalId: signal._id, urgency, evidenceLinks: links, fit: pick.fit, fitWhy: pick.fitWhy, version: pick.version ?? {}, messageText: pick.message, produced, features, newForYou: Boolean(pick.newForYou) && g.exploreOpen });
    if (!ideaId) return withdrawn;
    // A calendar pick proposes a block; the row is `proposed` and nothing reaches Google until they tap yes (§12.5).
    let buttons: Array<{ id: string; label: string }> = [
      { id: `idea:${ideaId}:shotlist`, label: "shot list" },
      { id: `idea:${ideaId}:notme`, label: "not me" },
      { id: `idea:${ideaId}:save`, label: "save" },
    ];
    const block = (pick.version as { block?: { startLocal?: string; lengthMin?: number; title?: string } | null } | undefined)?.block;
    if (signal.kind === "calendar" && block?.startLocal) {
      const start = zonedTimeToEpoch(block.startLocal, g.creator.timezone);
      if (Number.isFinite(start) && start > now) {
        const minutes = Math.min(240, Math.max(15, Number(block.lengthMin) || 60));
        const blockId = await ctx.runMutation(internal.calendar.blocks.propose, { creatorId: args.creatorId, kind: "film", start, end: start + minutes * 60_000, title: clipWords(block.title || "film", 80), ideaId });
        buttons = [
          { id: `block:${blockId}:yes`, label: "block it" },
          { id: `block:${blockId}:no`, label: "idea only" },
          { id: `idea:${ideaId}:notme`, label: "not me" },
        ];
      }
    }
    const withLink = links.length && !hasLink(pick.message, links[0]) ? `${pick.message}\n\n${cleanLink(links[0])}` : pick.message;
    // N1: the best idea travels; the rest ride along as one exact line (same count as the app's "new").
    const others = args.dryRun ? [] : await ctx.runQuery(internal.core.unseen.listUnseen, { creatorId: args.creatorId, except: ideaId, now });
    const ride = rideAlongLine(others.length);
    const body = ride ? `${withLink}\n\n${ride}` : withLink;
    // The editor sends it (core/editor, 2026-10-12): this is a candidate for today's one pick, not a text.
    // Their own post doing well and a booked-session idea outrank a creator they watch; everything keeps a while.
    const base = signal.kind === "win" ? 3.5 : signal.kind === "calendar" ? 3 : signal.kind === "breakout" ? 2.5 : 2;
    const ttlMs = (signal.kind === "breakout" ? 24 : signal.kind === "win" ? 48 : 72) * 3_600_000;
    const steps: Array<"first_scout" | "first_calendar_or_worth_seeing"> = ["first_scout", ...(signal.kind === "calendar" || signal.kind === "worth_seeing" ? ["first_calendar_or_worth_seeing" as const] : [])];
    const notice=await ctx.runMutation(internal.core.editor.notice, {
      creatorId: args.creatorId,
      now,
      c: {
        id: `idea:${ideaId}`, kind: "idea", sourceKey: `scout:${signal._id}`, base, ttlMs,
        postSource:winSource(signal),
        summary: `an idea (${signal.kind}): ${(pick.version as { hook?: string } | undefined)?.hook ?? clip(pick.message, 160)} · why it's for them: ${pick.fitWhy}`,
        ...(links[0] ? { link: cleanLink(links[0]) } : {}),
        draft: { body, buttons, links, awaitingAnswer: /\?\s*$/.test(pick.message), criticSkipped },
        onSent: { ideaId, unseen: others, steps },
      },
    });
    if (g.creator.beta && signal.kind==="win" && !notice.added) return withdrawn;
    await ctx.scheduler.runAfter(0, internal.agent.memory.index, { creatorId: args.creatorId, kind: "idea", refId: String(ideaId), text: `${(pick.version as { hook?: string } | undefined)?.hook ?? ""}\n${pick.message}` });
    verdicts.push({ signalId: signal._id, verdict: "sent", why: `drafted for today's pick: ${pick.fitWhy}` });
if (milestoneKey) await ctx.runMutation(internal.agent.history.markSaid, { creatorId: args.creatorId, key: milestoneKey });
        await ctx.runMutation(internal.scout.gate.setVerdicts, { verdicts });
    return { sent: true, reason: `drafted for today's pick: ${pick.fitWhy}` };
  },
});

export const trackedHandle = internalQuery({
  args: { id: v.id("trackedAccounts") },
  handler: async (ctx, a): Promise<string | null> => {
    const row = (await ctx.db.get(a.id)) as Doc<"trackedAccounts"> | null;
    return row ? `@${row.handle}` : null;
  },
});

/** Creators whose local hour is inside the scout window and who have not had a scout pass today. */
export const dueForScout = internalQuery({
  args: { now: v.number() },
  handler: async (ctx, a): Promise<Id<"creators">[]> => {
    const due: Id<"creators">[] = [];
    for (const c of await pairedRows(ctx)) {
      if (!c.hasDossier) continue;
      const { hour } = localHourMinute(a.now, c.timezone);
      if (hour < 8 || hour >= 20) continue; // scouting is a daytime thing; the gate enforces quiet hours too
      // Learned cadence (§13.10): once she knows the hour they tend to reply in, she aims for the hour before it.
      if (c.preferredSendHour !== undefined && Math.abs(hour - (c.preferredSendHour - 1)) > 1) continue;
      due.push(c.creatorId);
    }
    return due;
  },
});

export const runAll = internalAction({
  args: {},
  handler: async (ctx): Promise<{ creators: number; scheduled: number }> => {
    const now = Date.now();
    const due = await ctx.runQuery(internal.scout.scout.dueForScout, { now });
    // S0: fanned out, one action each, spread over the hour (a sequential loop hit the 10-minute action limit).
    const delays = spreadDelays(due.length, HOURLY_SPREAD_MS);
    for (let i = 0; i < due.length; i++) await ctx.scheduler.runAfter(delays[i], internal.scout.scout.runOne, { creatorId: due[i] });
    return { creators: due.length, scheduled: due.length };
  },
});

/** One creator's pass from the hourly fan-out; a failure is logged against that creator, never the fleet. */
export const runOne = internalAction({
  args: { creatorId: v.id("creators") },
  handler: async (ctx, a): Promise<{ sent: boolean; reason: string }> => {
    try {
      const r = await ctx.runAction(internal.scout.scout.run, { creatorId: a.creatorId });
      return { sent: r.sent, reason: r.reason };
    } catch (error) {
      console.error(`[scout] ${a.creatorId}: ${error instanceof Error ? error.message : String(error)}`);
      return { sent: false, reason: "failed" };
    }
  },
});

export const THRESHOLDS_VERSION = THRESHOLDS.version;
