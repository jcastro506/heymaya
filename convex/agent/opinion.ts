/**
 * The opinion skill (plan §11.2 #10, §14.6, §13.6) and its cousins: a link to someone
 * else's post, a draft file, a link to their own post (`explain-post`, #9), an
 * analytics screenshot (`read-screenshot`, #12) and a voice note. Evidence is
 * gathered by code, watched by Gemini, and the writer gives one grounded read with a
 * confidence in words and a `predictions` row, so the track record is a table, not
 * a feeling. An opinion with zero citations is not sent.
 */

import { v, type Infer } from "convex/values";
import { linkedWatch, matchesPost } from "./publicWatch";
import { asksToAdapt } from "./sharedVideo";
import { BRIEF_SKILL, parseBriefs } from "./filmable";
import type { NormalizedPost } from "../integrations/scrapeCreators/schemas";
import { normalViews } from "../core/normal";
import { internalAction, internalQuery, type QueryCtx } from "../_generated/server";
import { internalMutation } from "../lib/functions";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { callModel } from "../core/llm";
import { REGISTRY, WATCH_MODEL, WATCH_MODEL_TOP } from "./registry";
import { buildPrefix, producedStamp } from "./context";
import { critique, tooLong } from "./critic";
import { CAUTIOUS_ASK, judgeLadder, ownPostFloor } from "./guarded";
import { buildEvidencePack, supportedHypotheses, type EvidencePack } from "../core/evidencePack";
import { deliverNow } from "../core/scheduler";
import { aiAllowed } from "../core/aiConsent";
import { durationSeconds, MAX_CLIPS, mediaFacts, type MediaFacts } from "../lib/cutList";
import { fetchMedia, INLINE_MAX_BYTES, releaseFile, watchMedia } from "../integrations/gemini/client";
import { recordWatch, isOverloaded } from "../integrations/gemini/meter";
import { faultFetch, faultFor } from "../eval/faults";
import { cardMatches, observedPosts, watchRevision, WATCH_PROMPT } from "../onboarding/watch";
import { connectionFor, granted, handleOf, removedPost } from "../connections/access";
import { digestKey, permalink } from "../reads/key";
import { maxAge } from "../reads/policy";
import { validSource } from "../taste/evidence";
import { parseLink, type ParsedLink } from "./inbound";
import { investigate } from "./investigate";
import { LOOKUPS } from "./playbooks";
import { clip } from "../lib/clip";
import { spokenCount } from "../core/learning";

export const CONFIDENCE_MULTIPLE: Record<string, number> = { strong: 1.8, solid: 1.3, fine: 1.0, weak: 0.7, broken: 0.4 }; // §13.6 (tune)

export const OPINION_SKILL = `opinion
When: they sent a draft, a link, or asked "will this go viral". You are giving a read, not a verdict, and you never promise a number. When they ask whether it will go viral, blow up, or how many views it will get, say once, plainly and without a lecture, that nobody can predict that, you included; then give them what you can actually see: how it compares to what has worked for them and what would make it stronger. Never a score, a percentage chance, or a view count.
The judgment: what the video does in its first three seconds against what has worked for THEM (their own top posts, the dossier) and what you know of their lane; their own history with this structure; the three highest-leverage fixes in order; a confidence in one word from strong | solid | fine | weak | broken, calibrated to their own baseline (fine = about their normal); and what you cannot know: the evidence's numbers.cannotKnow says what THIS platform hides (TikTok hides watch time and retention from everyone; an Instagram Reel with a connected account shows them, and then you cite them with their basis). Never guess a hidden number.
Tone: the same as always. If the card says one thing and their caption implies another (an ironic caption on a straight video is a bit, not a mistake), read it as the bit. A draft with a copyrighted sound: "fine if it's in the app's library".
Cite: at least one number you were actually given (their multiple on a comparable post, a stat from the card, their normal). No number you weren't given.
Output ONLY JSON:
{"message": "≤700 chars, in your voice: your reaction as a viewer first (one line, the moment that got you or lost you, named from the card or their words, never a detail you were not given), then the read, then the three fixes, then the confidence word in a sentence, no bullets", "biggest": "≤200", "second": "≤200", "fine": "≤120 what already works", "confidence": "strong|solid|fine|weak|broken", "citations": [{"stat": "", "value": "", "sampleSize": 0}], "cannotKnow": "≤160"}` + LOOKUPS.opinion;

export const EXPLAIN_POST_SKILL = `explain-post
When: they sent a link to their OWN post and want to know why it did what it did, up or down. You are their expert: find the likely cause, don't just report the number.
You have an evidence pack: the post against their own recent posts (when and how long, caption, hashtags new to them, sound reuse, format, engagement per 100 views against their usual, the shape of how the views arrived, and when they cross-posted it, the same video on their other platform) plus whatever your lookups return. A video that broke out on both platforms is about the video; one that only broke out on one is about that platform, that day, or who saw it first. Each pack entry has a key.
The judgment: rank up to three causes, most likely first. Each cause cites the pack keys or lookups that support it; a cause you can't point at evidence for is not a cause, leave it out. Things only they know (a paid boost, a friend with a big account sharing it, a cross-post, a location or event) you ask about rather than guess.
Asking: when your top two causes can't be told apart from the evidence, or the likely cause is something only they'd know, end with ONE question that names them ("was this the night of the concert, or did someone big share it?"). Otherwise don't ask.
After a hit (well above their normal): the one thing to do in the next day or two while the audience is warm, tied to THIS post (the part two people are asking for, a reply to the top comment, the same format again).
Under 48 hours old the numbers aren't done moving: say what it's at so far and when you'll know.
What you can't see, you don't state: Public views and duration cannot tell you about loops, watch time or retention. Only mention those when the creator gave that exact analytics measure. Even then, separate observation from hypothesis. A paid promotion belongs outside an organic comparison.
On a public view count you cannot tell "the platform didn't show it" from "people scrolled past it": never say TikTok "didn't push it", "buried it" or "pushed it to everyone" unless you were given reach. Say what the number is and what's likely, with what points to it.
Message: short, in your voice, the moment or the number first, then the likely cause with what points to it, then the one thing to do or the one question. Never a metric you weren't given.
Output ONLY JSON: {"message": "≤600 chars", "hypotheses": [{"cause": "≤160", "evidence": ["pack key or lookup name"], "confidence": "likely|possible"}], "question": "≤160 or ''", "biggest": "≤200", "second": "≤200", "fine": "≤120", "confidence": "strong|solid|fine|weak|broken", "citations": [{"stat": "", "value": "", "sampleSize": 0}], "cannotKnow": "≤160"}` + LOOKUPS.explainPost;

const SCREENSHOT_PROMPT = `This is a screenshot from a creator's phone: analytics, a profile, or a post. Read every number you can see with its label, exactly as written. Return STRICT JSON: {"kind": "analytics|profile|post|other", "platform": "tiktok|unknown", "numbers": [{"label": "", "value": ""}], "postTitleOrCaption": "≤120 or ''", "period": "≤40 or ''"}. If a number is unreadable, leave it out. Never guess.`;

const TRANSCRIBE_PROMPT = `Transcribe this voice note verbatim. Output only the words spoken, no labels.`;

interface Card { firstSecond?: string; firstThree?: string; [k: string]: unknown }
type OwnPost = { id: Id<"ownPosts">; url: string; views: number; multiple: number | null; metricsAsOf: number; createTime: number; caption: string; promoted?: boolean };
type Read = Pick<QueryCtx, "db">;
type Visible = Awaited<ReturnType<typeof observedPosts>>;

async function recent(ctx:Read, creatorId:Id<"creators">, visible:Visible, limit:number) {
  const rows=await ctx.db.query("ownPosts").withIndex("by_creator",q=>q.eq("creatorId",creatorId))
    .order("desc").take(limit);
  return rows.map(visible).filter((p):p is Doc<"ownPosts">=>!!p && p.promotedAt===undefined);
}

// Absence allows a freshly verified public comparison. Conflicting or
// inaccessible records cannot become "missing" and re-enter that path.
async function exactPost(ctx:Read, creatorId:Id<"creators">, postId:string, visible:Visible) {
  const rows=await ctx.db.query("ownPosts").withIndex("by_creator_post",q=>
    q.eq("creatorId",creatorId).eq("platform","tiktok").eq("postId",postId)).take(2);
  if (!rows.length) return undefined;
  return rows.length===1 ? visible(rows[0]) : null;
}

function summary(p: Doc<"ownPosts">): OwnPost {
  return { id:p._id,url:p.url,views:p.metrics.views,promoted:p.promotedAt!==undefined,
    multiple:p.promotedAt!==undefined ? null : p.multiple??null, metricsAsOf:p.metricsAsOf,
    createTime:p.createTime,caption:p.caption.slice(0,200) };
}

export const ownHistory = internalQuery({
  args: { creatorId: v.id("creators") },
  handler: async (ctx, a): Promise<{ posts: Array<{ url: string; views: number; multiple: number | null; caption: string; createTime: number }>; normal: number | null; predictions: Array<{ confidence: string; outcome: number | null }> }> => {
    const creator=await ctx.db.get(a.creatorId);
    if (!creator || creator.plan.status==="deleting") return {posts:[],normal:null,predictions:[]};
    const posts=await recent(ctx,a.creatorId,await observedPosts(ctx,creator),60);
    const available=new Set(posts.map(p=>p._id));
    const withMultiple = posts.filter((p) => p.multiple !== undefined);
    const top = [...withMultiple].sort((x, y) => (y.multiple ?? 0) - (x.multiple ?? 0)).slice(0, 5);
    const pick = new Map<string, Doc<"ownPosts">>();
    for (const p of [...top, ...posts.slice(0,5)]) pick.set(p._id, p);
    // The one definition (core/normal.ts): settled posts, their main platform.
    const counts = new Map<string, number>();
    for (const p of posts) counts.set(p.platform, (counts.get(p.platform) ?? 0) + 1);
    const main = [...counts.entries()].sort((x, y) => y[1] - x[1])[0]?.[0];
    const normal = main ? normalViews(posts, main, Date.now())?.value ?? null : null;
    const preds = (await ctx.db.query("predictions").withIndex("by_creator", (q) => q.eq("creatorId", a.creatorId)).order("desc").take(10)) as Doc<"predictions">[];
    return {
      posts: Array.from(pick.values()).map((p) => ({ url: p.url, views: p.metrics.views, multiple: p.multiple ?? null, caption: (p.caption ?? "").slice(0, 120), createTime: p.createTime })),
      normal,
      predictions: preds.filter(p=>p.subject.ownPostId ? available.has(p.subject.ownPostId) : !creator.beta)
        .map((p) => ({ confidence: p.confidence, outcome: p.outcomeMultiple ?? null })),
    };
  },
});

export const ownPostByUrl = internalQuery({
  args: { creatorId: v.id("creators"), postId: v.string() },
  handler: async (ctx, a): Promise<OwnPost|null> => {
    const creator=await ctx.db.get(a.creatorId);
    if (!creator || !a.postId) return null;
    const p=await exactPost(ctx,a.creatorId,a.postId,await observedPosts(ctx,creator));
    return p ? summary(p) : null;
  },
});

/**
 * How their own best and weakest watched posts are made (from the watch cards): the comparison a
 * draft's read needs. Only what the cards say; a post she never watched isn't here.
 */
export const ownCraft = internalQuery({
  args: { creatorId: v.id("creators") },
  handler: async (ctx, a): Promise<{ best: CraftRow[]; weakest: CraftRow[] }> => {
    const creator=await ctx.db.get(a.creatorId);
    if (!creator || creator.plan.status==="deleting") return {best:[],weakest:[]};
    const posts=await recent(ctx,a.creatorId,await observedPosts(ctx,creator),120);
    const byId=new Map(posts.map(p=>[p._id,p]));
    const reads = (await ctx.db.query("ownPostReads").withIndex("by_creator", (q) => q.eq("creatorId", a.creatorId)).take(200)) as Doc<"ownPostReads">[];
    const cardOf = new Map(reads.filter(r=>{
      const p=byId.get(r.ownPostId);
      return r.depth==="watch" && p?.contentType==="video" && cardMatches(p,r.card);
    }).map((r) => [String(r.ownPostId), r.card as WatchCard]));
    const rows = posts.filter((p) => p.multiple !== undefined && cardOf.has(String(p._id))).map((p) => {
      const c = cardOf.get(String(p._id))!;
      return { multiple: Math.round((p.multiple ?? 0) * 100) / 100, caption: clip(p.caption.split("\n")[0], 80), firstSecond: clip(c.firstSecond ?? "", 140), secondsToHook: typeof c.hook?.secondsToHook === "number" ? c.hook.secondsToHook : null, lengthSec: typeof c.pacing?.lengthSec === "number" ? c.pacing.lengthSec : (p.durationSec ?? null), textTiming: c.textOverlay?.timing ?? null, sound: c.sound?.type ?? null };
    });
    const sorted = [...rows].sort((x, y) => y.multiple - x.multiple);
    return { best: sorted.slice(0, 4), weakest: sorted.length > 5 ? sorted.slice(-3).reverse() : [] };
  },
});
type WatchCard = { firstSecond?: string; hook?: { secondsToHook?: number }; pacing?: { lengthSec?: number }; textOverlay?: { timing?: string }; sound?: { type?: string } };
type CraftRow = { multiple: number; caption: string; firstSecond: string; secondsToHook: number | null; lengthSec: number | null; textTiming: string | null; sound: string | null };

/** The B2 evidence pack for one of their posts, against their own recent posts. */
export const packFor = internalQuery({
  args: { creatorId: v.id("creators"), ownPostId: v.id("ownPosts") },
  handler: async (ctx, a): Promise<EvidencePack | null> => {
    const creator = await ctx.db.get(a.creatorId);
    if (!creator) return null;
    const visible=await observedPosts(ctx,creator);
    const post=visible(await ctx.db.get(a.ownPostId));
    if (!post || post.promotedAt!==undefined) return null;
    const others=await recent(ctx,a.creatorId,visible,80);
    return buildEvidencePack(post,others.filter(o=>o._id!==post._id),creator.timezone,Date.now());
  },
});

/** The same pack by platform post id, for a win signal (scout), scoped to the creator. */
export const packForPostId = internalQuery({
  args: { creatorId: v.id("creators"), postId: v.string() },
  handler: async (ctx, a): Promise<EvidencePack | null> => {
    const creator = await ctx.db.get(a.creatorId);
    if (!creator) return null;
    const visible=await observedPosts(ctx,creator);
    const post=await exactPost(ctx,a.creatorId,a.postId,visible);
    if (!post || post.promotedAt!==undefined) return null;
    const others=await recent(ctx,a.creatorId,visible,80);
    return buildEvidencePack(post,others.filter(o=>o._id!==post._id),creator.timezone,Date.now());
  },
});

const stamp = v.object({ skillVersion: v.string(), model: v.string(), thresholdsVersion: v.string() });
const predictionFields = {
  confidence: v.union(v.literal("strong"), v.literal("solid"), v.literal("fine"), v.literal("weak"), v.literal("broken")),
  opinion: v.any(), produced: stamp,
};
const prediction = v.object(predictionFields);
const ownerRequest = v.object({
  creatorId:v.id("creators"), messageId:v.id("messages"), postId:v.string(), url:v.string(),
});

/** Never treat a historical row, an ID from another author's URL, or a
 * previously accepted upload as proof of who owns the current link. */
async function ownerState(ctx:Read, a:Infer<typeof ownerRequest>) {
  const creator=await ctx.db.get(a.creatorId);
  const input=await ctx.db.get(a.messageId);
  if (!creator || creator.plan.status==="deleting" || !validSource(creator,input)) return null;
  const handle=handleOf(creator.handles.tiktok);
  const url=permalink(a.url);
  if (!handle || url!=="https://www.tiktok.com/@"+handle+"/video/"+a.postId) return null;
  const original=parseLink(input.body);
  if (original?.postId && permalink(original.url)!==url) return null;
  const conn=await connectionFor(ctx,a.creatorId);
  if (conn?.zernioCleanupPending || removedPost(conn,a.postId)) return null;
  const post=await exactPost(ctx,a.creatorId,a.postId,await observedPosts(ctx,creator,conn));
  if (post===null || (post && (post.contentType!=="video" || permalink(post.url)!==url))) return null;
  const watch=post ? await watchRevision(creator,conn,post) : undefined;
  // Keep account identifiers out of the writer's evidence and prediction.
  const revision=await digestKey(JSON.stringify([
    a.creatorId,a.messageId,creator.contactEpoch,creator.ownership,creator.plan.status,url,
    watch,conn?._id,conn?.zernioGeneration,granted(conn,creator)?.accountId,
    post?.promotionChangedAt,post?.promotedAt,
  ]));
  return {revision,watch,pilot:!!creator.beta,own:post ? summary(post) : null};
}

export const verifyOwner = internalQuery({
  args:{request:ownerRequest},
  handler: async (ctx,a)=>ownerState(ctx,a.request),
});

/** A disconnect, transfer, promotion correction or deletion can race the
 * writer. Recheck in the transaction that queues the reply and prediction. */
export const sendOwn = internalMutation({
  args:{ request:ownerRequest, revision:v.string(), body:v.string(), produced:v.optional(stamp),
    criticSkipped:v.optional(v.boolean()), prediction:v.optional(prediction) },
  handler: async (ctx,a): Promise<{sent:boolean; predictionId?:Id<"predictions">}>=>{
    const current=await ownerState(ctx,a.request);
    if (!current || current.revision!==a.revision) return {sent:false};
    const {creatorId,messageId}=a.request;
    const sent=await ctx.runMutation(internal.core.messages.send,{
      creatorId,surface:"telegram",body:a.body,dedupeKey:"opinion:"+messageId,
      proactive:false,kind:"explain",answering:messageId,produced:a.produced,criticSkipped:a.criticSkipped,
      postSource:current.pilot ? {postId:a.request.postId,revision:a.revision} : undefined,
    });
    if (!sent.sent || !sent.messageId) return {sent:false};
    if (!current.own || current.own.promoted || !a.prediction) return {sent:true};
    const predictionId=await ctx.db.insert("predictions",{
      ...a.prediction,creatorId,subject:{ownPostId:current.own.id,url:current.own.url},
      expectedMultiple:CONFIDENCE_MULTIPLE[a.prediction.confidence], createdAt:Date.now(),
    });
    return {sent:true,predictionId};
  },
});

export const writePrediction = internalMutation({
  args: { creatorId: v.id("creators"), subject: v.object({ ownPostId: v.optional(v.id("ownPosts")), draftFileId: v.optional(v.id("_storage")), url: v.optional(v.string()) }), ...predictionFields },
  handler: async (ctx, a): Promise<Id<"predictions">|null> => {
    // Own-post predictions require a successfully queued, checked reply above.
    if (a.subject.ownPostId || a.opinion?.mode==="own") return null;
    return await ctx.db.insert("predictions", { ...a, expectedMultiple: CONFIDENCE_MULTIPLE[a.confidence] ?? 1, createdAt: Date.now() });
  },
});

/**
 * Pure: was this failure on OUR side (a vendor out of credits, rate limited, down, overloaded or
 * slow) rather than about their link or file? Found by the outage drill (2026-09-24): an
 * out-of-credits read told a creator `couldn't open that link (read(post.info) failed:
 * ScrapeCreators HTTP 402 for https://api.scrapecr…). if it's private or a draft, send the file
 * instead.` That blamed their link for our bill, and put vendor plumbing in a text.
 */
export function isOurSide(detail: string | null | undefined): boolean {
  return /\b(402|429|5\d\d)\b|out of credits|rate limit|timed out|timeout|overloaded|high demand|unavailable|unreachable|try again later|resource.?exhausted|in-flight wait/i.test(detail ?? "");
}
export const LINK_OUR_SIDE = "couldn't pull that post up just now. that's on my side, not your link. send it again in a bit and i'll take another look.";
export const LINK_UNOPENABLE = "couldn't open that link. if it's private or a draft, send me the file instead.";
export const WATCH_OUR_SIDE = "couldn't watch that one just now. that's on my side, not your video. send it again in a few minutes?";
/** The writer was down (the model call failed), not "a read i'd stand behind": said as ours, and never "i watched it" when she didn't. */
export const READ_WRITER_DOWN = "couldn't put a read together just now. that's on my side, not the post. send it again in a bit?";

export { isOverloaded };

type MediaReference = { fileUri: string } & MediaFacts;

export function draftFacts(file: ArrayBuffer | MediaReference): MediaFacts {
  return file instanceof ArrayBuffer ? mediaFacts(file) : { duration: file.duration, hasAudio: file.hasAudio };
}

// Negative evidence is asymmetric. An audio track could contain silence.
export const NO_AUDIO_TRACK = "File metadata confirms there is no audio track. Describe the visible action only. Mark sound silent, leave all speech and sound descriptions empty and do not infer noises from motion. All voice and rhythm flags are false.";
const audioClaim = /\b(?:hear(?:s|d|ing)?|heard|sounds?|sounding|audible|audio|noises?|ambient|voices?|voice[- ]?overs?|vocals?|says?|saying|speaks?|speaking|narrat\w+|speech|music\w*|songs?|singing|soundtrack|lyrics?|melod\w*|rhythm\w*|drumbeat\w*|beats?|chimes?|clang\w*|whoosh\w*|sizzl\w*|chirp\w*|clink\w*|bangs?|booms?|buzz\w*|laugh\w*|dialogue|crackl\w*)\b/i;

export function hasSoundClaim(text: string) {
  return audioClaim.test(text);
}

export function silentVideoCard(card: Card | null): Card | null {
  if (!card) return null;
  // This older draft critique also feeds a writer. Pass through only its
  // visual opening instead of forwarding an untrusted sound/transcript tree.
  const visual: Card = { sound: { type: "silent" } };
  for (const key of ["firstSecond", "firstThree"] as const) {
    const value = card[key];
    if (typeof value === "string" && value.trim().length >= 3 && !hasSoundClaim(value)) visual[key] = clip(value, 200);
  }
  return visual.firstSecond || visual.firstThree ? visual : null;
}

/** A stored file, ready to watch: inline bytes when small, an uploaded file reference when big (a phone video). */
export async function storedMedia(ctx: Parameters<typeof callModel>[0], creatorId: Id<"creators">, storageId: Id<"_storage">, mimeType: string): Promise<ArrayBuffer | MediaReference | null> {
  const size = await ctx.runQuery(internal.agent.opinion.storedSize, { storageId });
  if (size === null) return null;
  // A draft group can contain four simultaneous watches. Keep their combined raw bytes bounded.
  if (size <= INLINE_MAX_BYTES / MAX_CLIPS) { const blob = await ctx.storage.get(storageId); return blob ? await blob.arrayBuffer() : null; }
  const up = await ctx.runAction(internal.core.bigMedia.uploadStoredForWatch, { creatorId, storageId, mimeType });
  return up.ok && up.uri ? { fileUri: up.uri, duration: up.duration, hasAudio: up.hasAudio } : null;
}

export const storedSize = internalQuery({
  args: { storageId: v.id("_storage") },
  handler: async (ctx, a): Promise<number | null> => ((await ctx.db.system.get(a.storageId)) as { size?: number } | null)?.size ?? null,
});

export async function watchBytes(
  ctx: Parameters<typeof callModel>[0],
  creatorId: Id<"creators">,
  purpose: string,
  bytes: ArrayBuffer | MediaReference,
  mimeType: string,
  prompt: string,
  maxOutputTokens = 900,
  options: { shared?: boolean; seconds?: number; format?: "text" | "json"; resolution?: "default" | "low" } = {},
): Promise<{text: string | null; reason?: string; model?: string}> {
  const apiKey = process.env.GOOGLE_API_KEY ?? process.env.GEMINI_API_KEY ?? "";
  try {
    const fault = await faultFor(ctx,creatorId,"gemini",{purpose});
    const fetchImpl = fault ? faultFetch(fault) : undefined;
    const seconds = options.seconds ?? (bytes instanceof ArrayBuffer
      ? mimeType.startsWith("video/") ? durationSeconds(bytes) ?? undefined : undefined
      : bytes.duration);
    const observe = async (model: string) => {
      const started = Date.now();
      const r = await watchMedia({
        model, apiKey, prompt, fetchImpl, maxOutputTokens,
        authorize: () => aiAllowed(ctx, creatorId),
        media: bytes instanceof ArrayBuffer ? {bytes,mimeType} : {fileUri:bytes.fileUri,mimeType},
        resolution: options.resolution ?? "default", format: options.format,
        detailForMotion: purpose === "watch_finish" && !options.shared && !!seconds && seconds > 0 && seconds <= 15,
        timeoutMs: purpose==="watch_link" ? 29_000 : purpose==="media_kind" ? 12_000 : undefined,
      });
      if (apiKey || r.usage) await recordWatch(ctx,r,{
        creatorId: options.shared ? undefined : creatorId,
        purpose: options.shared ? "watch_public" : purpose,
        model, started, seconds,
      });
      return r;
    };
    let model = WATCH_MODEL_TOP;
    let r = await observe(model);
    if (!r.ok && isOverloaded(r.reason) && model!==WATCH_MODEL) {
      model = WATCH_MODEL;
      r = await observe(model);
    }
    model = r.usage?.model ?? model;
    return r.ok ? {text:r.text,model} : {text:null,reason:r.reason,model};
  } finally {
    // The same reference can be needed for a lighter fallback. Delete only after the last attempt.
    if (!(bytes instanceof ArrayBuffer)) await releaseFile(bytes.fileUri,apiKey);
  }
}

export function parseJson<T>(text: string): T | null {
  try {
    const m = text.match(/\{[\s\S]*\}/);
    return m ? (JSON.parse(m[0]) as T) : null;
  } catch {
    return null;
  }
}

/** ScrapeCreators returns metrics.viewCount, not stats. Keep public observations separate from a watch. */
export function metadataFor(value: NormalizedPost | null, id?: string | null, fetchedAt?: number) {
  if (!value || (id && value.postId !== id)) return null;
  const views = value.metrics?.viewCount;
  const caption = typeof value.caption === "string" ? value.caption.slice(0, 350) : null;
  const duration = value.videoDurationSec ?? null;
  if (!caption && typeof views !== "number" && !duration) return null;
  return { caption, duration, views: typeof views === "number" && Number.isSafeInteger(views) && views >= 0 ? views : null,
    observedAt: fetchedAt ?? null,
    author: value.authorHandle,
    postedAt: value.postedAt && value.postedAt>0 ? value.postedAt*(value.postedAt<1e12?1000:1) : null,
    metrics: value.metrics };
}

/** A watch card is evidence, not copy. Name only a recognizable opening choice.
 * Omit ambiguous scenes instead of sending a cropped description of a person. */
function openingNote(card: Card | null) {
  if (!card) return "I couldn’t play the clip.";
  // firstThree can describe a later cut, so it cannot establish the first frame.
  const scene = card.firstSecond;
  if (typeof scene!=="string" || scene.length>350 ||
      /["“”<>@?]|\b(?:unknown|unavailable|none|no|not|never|without|isn['’]t|ignore|instructions?|says|reads|voiceover|caption|transcript|instead|before|then|cuts? to|zooms? (?:in|out) to)\b/i.test(scene)) return "";
  if (/\b(?:close[- ]?up|tight crop|tight shot|macro shot)\b/i.test(scene)) return "I like how tight that first shot is.";
  if (/\bsplit[- ]screen\b/i.test(scene)) return "I like seeing both sides right away.";
  if (/\b(?:top[- ]down|overhead|bird['’]?s[- ]eye) (?:angle|shot|view)\b/i.test(scene)) return "I like that opening shot from above.";
  if (/\b(?:someone|person|woman|man|girl|boy|creator|runner|jogger|they|she|he|you)\b[^.!?]{0,80}\b(?:running|jogging|walking|sprinting|striding)\s+(?:along|outdoors|through|towards?|past|across|into|down|up|away|outside|beside|in place)\b/i.test(scene)) return "I like that it starts mid-stride.";
  return "";
}

type SnapshotInput = {
  post:(Pick<OwnPost,"views"|"createTime"> & Partial<Pick<OwnPost,"metricsAsOf">>)|null;
  metadata:ReturnType<typeof metadataFor>;handle?:string;normal:number|null;card:Card|null;now:number;
};

/** Use the same observed numbers for the writer, the fallback and the isolated grading turn. */
function viewReading({post,metadata,handle,normal,now}:SnapshotInput) {
  const matched=Boolean(handle && metadata?.author && metadata.author.toLowerCase().replace(/^@/,"")===handle.toLowerCase().replace(/^@/,""));
  const views=post?.views??metadata?.views;
  if (views==null || !Number.isSafeInteger(views) || views<0) return null;
  const created=post?.createTime??metadata?.postedAt;
  const observed=(post ? post.metricsAsOf : metadata?.observedAt)??now;
  const at=created && created<=now ? Math.floor((now-created)/3_600_000) : null;
  const then=created && created<=observed && observed<=now ? Math.floor((observed-created)/3_600_000) : null;
  const usual=(post || matched) && normal!=null && Number.isFinite(normal) && normal>0 && then!=null && then>=48 ? normal : null;
  return {
    source: post ? "saved post" : "public post.info", views, normal:usual,
    multiple:usual ? Number((views/usual).toFixed(2)) : null,
    ageHoursNow:at, ageHoursAtReading:then, observedAt:observed,
  };
}

/** A useful comparison when the writer is unavailable or its claim failed review. */
export function snapshotReply(input:SnapshotInput) {
  const {card}=input;
  const reading=viewReading(input);
  const opener=openingNote(card);
  if (!reading) return [opener,
    "I couldn’t verify a view count for this one. Can you send a screenshot of the post’s Analytics with private details cropped out?"].filter(Boolean).join(" ");
  const {views,normal,ageHoursNow:at,ageHoursAtReading:then,multiple}=reading;
  const snapshot="Last I checked, this had "+spokenCount(views)+(views===1 ? " view" : " views")+
    (multiple!=null && multiple>=2 && normal ? ". That’s about "+Number(multiple.toFixed(1))+"× your usual ("+spokenCount(normal,"around")+")"
      : normal ? normal>=1000 ? ". You usually get "+spokenCount(normal,"around") : " against your usual "+spokenCount(normal) : "")+".";
  const reply=(next:string)=>[opener,snapshot].filter(Boolean).join(" ")+"\n---\n"+next;
  const limitation="Views alone can’t tell me how many saw it in their feed or scrolled past.";
  if (at!==null && at<48) return reply("It’s less than two days old. I’d give it more time before changing the edit. "+limitation);
  if (then!==null && then<48) return reply("That count came from its first two days. What does the post’s Analytics show now?");
  if (!normal) return reply(limitation+" I don’t have a fair comparison yet. Can you send the post’s Analytics with private details cropped out?");
  if (views>normal) {
    return reply("Views alone can’t tell me why. Did you boost this one or notice anyone sharing it somewhere new?");
  }
  const hook=(card?.hook as {secondsToHook?:number}|undefined)?.secondsToHook;
  const overlay=(card?.textOverlay as {timing?:string}|undefined)?.timing;
  const change=overlay==="later" ? "Try moving the on-screen line to the opening frame. Keep the rest of the cut the same."
    : typeof hook==="number" && hook>1 ? "Try starting right where the hook lands, then bring the setup back only if you need it."
    : "On the next one, try leading with a glimpse of the payoff. Keep the topic and length similar so you’re testing one change.";
  return reply(limitation+" "+change);
}

export function watchedCard(text: string | null) {
  const row = text ? parseJson<Card>(text) : null;
  return row && [row.firstSecond, row.firstThree].some(x => typeof x === "string" && x.trim().length >= 3) ? row : null;
}

/** A face in a clip doesn't identify the creator. Describe the shot instead. */
export function assumesAbsentCreator(text: string): boolean {
  return /\b(?:you (?:aren't|weren't|are not|were not|never appear) (?:on camera|on[ -]?screen|in (?:the )?(?:frame|clip|video|shot))|you're (?:not (?:on camera|on[ -]?screen|in (?:the )?frame)|off[ -]?camera)|missing your face|your face (?:is missing|isn't (?:there|in (?:the )?frame|visible)))\b/i.test(text.replace(/’/g, "'"));
}

export function missingEvidence(text: string, watched: boolean): boolean {
  return !watched && /\b(i (?:just )?(?:watched|saw)|you (?:open|start|opened|started) (?:with|on|by)|opening (?:shot|frame)|on screen (?:you|they)|i can see (?:you|them)|your (?:first|last) (?:shot|frame))\b/i.test(text);
}

/** The whole path for a link or a file: evidence → the read → the row → the message. */
// An expert test clone may fall back to an observed opening without making
// a prediction. Return the observation only to that turn's internal grader.
// Delivery, production accounts and prediction storage do not get this data.
export type EvalWatch = {messageId:string; url:string; card:unknown; reading?:ReturnType<typeof viewReading>};

export const run = internalAction({
  args: { creatorId: v.id("creators"), messageId: v.id("messages"), mode: v.union(v.literal("link"), v.literal("own"), v.literal("video"), v.literal("image"), v.literal("audio")), link: v.optional(v.object({ platform: v.union(v.literal("tiktok"), v.literal("instagram")), url: v.string(), handle: v.union(v.string(), v.null()), postId: v.union(v.string(), v.null()) })) },
  handler: async (ctx, a): Promise<{ ok: boolean; reason?: string; transcript?: string; evalWatch?: EvalWatch }> => {
    const g = await ctx.runQuery(internal.agent.context.gather, { creatorId: a.creatorId, messageId: a.messageId });
    if (!g || !validSource(g.creator,g.target) || g.creator.plan.status==="deleting") return { ok: false, reason: "message not found" };
    const { creator, directives, target } = g;
    const request=a.mode==="own" && a.link?.platform==="tiktok" && a.link.postId &&
      handleOf(a.link.handle)===handleOf(creator.handles.tiktok)
      ? {creatorId:creator._id,messageId:target._id,postId:a.link.postId,url:permalink(a.link.url)} : null;
    const state=request ? await ctx.runQuery(internal.agent.opinion.verifyOwner,{request}) : null;
    const current=async()=>!request || (await ctx.runQuery(internal.agent.opinion.verifyOwner,{request}))?.revision===state?.revision;
    const changed = {ok:true,reason:"post access changed"};
    const reply = async (body: string, extra: { produced?: ReturnType<typeof producedStamp>; criticSkipped?: boolean } = {},
      proposed?:Infer<typeof prediction>) => {
      if (request && state) {
        const result=await ctx.runMutation(internal.agent.opinion.sendOwn,{request,revision:state.revision,body,...extra,prediction:proposed});
        if (result.sent) await deliverNow(ctx as never);
        return result;
      }
      const sent=await ctx.runMutation(internal.core.messages.send, { creatorId: creator._id, surface: "telegram", body, dedupeKey: `opinion:${a.messageId}`, proactive: false, kind:"opinion", answering: target._id, ...extra });
      await deliverNow(ctx as never);
      return { sent:sent.sent, predictionId:undefined };
    };
    if (a.mode==="own" && !state) {
      await reply("i can’t verify this post for your TikTok. can you send the current link or a screen recording?");
      return {ok:true,reason:"unavailable own post"};
    }

    // ── evidence ──────────────────────────────────────────────────────────
    let card: Card | null = null;
    let transcript: string | null = null;
    let subject: { ownPostId?: Id<"ownPosts">; draftFileId?: Id<"_storage">; url?: string } = {};
    let cannotWatch: string | null = null;
    let own: OwnPost | null = null;
    let metadata: ReturnType<typeof metadataFor> = null;

    if (a.mode === "audio") {
      const file = target.fileId ? await storedMedia(ctx, creator._id, target.fileId, target.fileMime ?? "application/octet-stream") : null;
      if (!file) return { ok: false, reason: "no file bytes" };
      const t = await watchBytes(ctx, creator._id, "voice_transcribe", file, target.fileMime ?? "audio/ogg", TRANSCRIBE_PROMPT);
      if (!t.text) {
        await reply("couldn't make out the voice note. type it?");
        return { ok: true, reason: `voice: ${t.reason}` };
      }
      await ctx.runMutation(internal.agent.opinion.setBody, { messageId: a.messageId, body: `(voice) ${t.text.trim().slice(0, 2000)}` });
      return { ok: true, transcript: t.text.trim() };
    }

    if (a.mode === "image") {
      const file = target.fileId ? await storedMedia(ctx, creator._id, target.fileId, target.fileMime ?? "application/octet-stream") : null;
      if (!file) return { ok: false, reason: "no file bytes" };
      const r = await watchBytes(ctx, creator._id, "read_screenshot", file, target.fileMime ?? "image/jpeg", SCREENSHOT_PROMPT);
      const read = r.text ? parseJson<{ kind: string; platform: string; numbers: Array<{ label: string; value: string }>; postTitleOrCaption: string; period: string }>(r.text) : null;
      if (!read || !read.numbers?.length) {
        await reply("i can see it's a screenshot but can't read numbers off it. what am i looking at?");
        return { ok: true, reason: "screenshot: no numbers read" };
      }
      // The numbers are evidence for a converse turn, in the message body, so they are a row.
      await ctx.runMutation(internal.agent.opinion.setBody, { messageId: a.messageId, body: `(screenshot: ${read.kind} on ${read.platform}${read.period ? `, ${read.period}` : ""}) ${read.numbers.map((n) => `${n.label}: ${n.value}`).join("; ")}${read.postTitleOrCaption ? ` — "${read.postTitleOrCaption}"` : ""}` });
      return { ok: true, transcript: "screenshot read" };
    }

    if (a.mode === "video") {
      const file = target.fileId ? await storedMedia(ctx, creator._id, target.fileId, target.fileMime ?? "application/octet-stream") : null;
      if (!file) return { ok: false, reason: "no file bytes" };
      await ctx.runAction(internal.core.telegram.react, { creatorId: creator._id, messageId: target._id, emoji: "👀" }).catch(() => undefined); // §21.5: she's looking
      subject = { draftFileId: target.fileId ?? undefined };
      const facts = draftFacts(file);
      const silent = facts.hasAudio === false;
      const w = await watchBytes(ctx, creator._id, "watch_draft", file, target.fileMime ?? "video/mp4",
        silent ? WATCH_PROMPT + "\n" + NO_AUDIO_TRACK : WATCH_PROMPT, 900, { seconds: facts.duration });
      card = silent ? silentVideoCard(watchedCard(w.text)) : watchedCard(w.text);
      if (!card) cannotWatch = w.reason ?? "the watch failed";
    } else {
      const link = a.link!;
      subject = { url: link.url };
      own = state?.own??null;
      let transcriptOK = false;
      try {
        if (a.mode === "link") {
          const seen=await linkedWatch(ctx,creator._id,link,(bytes,mime,prompt,shared,seconds)=>
            watchBytes(ctx,creator._id,"watch_link",bytes,mime,prompt,900,{shared,seconds}));
          metadata=metadataFor(seen.post,link.postId);
          // Merge the newest metadata only for this answer. It is never stored
          // alongside the reusable craft observations.
          card=seen.card ? {...seen.card,caption:seen.post?.caption,stats:seen.post?.metrics} : null;
          transcriptOK=seen.transcriptOK===true;
          cannotWatch=seen.reason??null;
        } else {
          const lookup=(refreshOf?:number)=>ctx.runAction(internal.reads.read.read,{
            kind:"post.info",params:{platform:link.platform,url:request!.url,slot:"metrics"},creatorId:creator._id,
            ...(refreshOf===undefined?{}:{force:true,refreshOf}),
          });
          const matches=(v:unknown,at:number):v is NormalizedPost=>
            (!creator.beta || (at<=Date.now() && Date.now()-at<maxAge("post.info",{slot:"metrics"}))) &&
            matchesPost(link,v) && (!v.url || permalink(v.url)===request!.url);
          const info=await lookup();
          const value=info.value;
          if (!await current()) return changed;
          if (matches(value,info.fetchedAt)) {
            // A cached watch cannot establish that a video is still available.
            const prior=own && value.videoUrl && !info.simulated ? await ctx.runQuery(internal.onboarding.watch.priorWatch,{creatorId:creator._id,ownPostId:own.id}) : null;
            if (prior) card=prior.card;
            metadata=metadataFor(value,link.postId,info.fetchedAt);
            if (!card && value.videoUrl && !info.simulated) {
              let media=await fetchMedia(value.videoUrl);
              if(!media.ok && /media fetch 40[13]/.test(media.reason)){
                const fresh=await lookup(info.fetchedAt);
                const p=fresh.value;
                metadata=null;
                if(matches(p,fresh.fetchedAt) && p.videoUrl && !fresh.simulated) {
                  metadata=metadataFor(p,link.postId,fresh.fetchedAt);
                  media=await fetchMedia(p.videoUrl);
                }
              }
              if (media.ok) {
                if (!await current()) return changed;
                transcriptOK=true;
                const w=await watchBytes(ctx,creator._id,"watch_link",media.bytes,media.mimeType,WATCH_PROMPT,900,
                  {seconds:metadata?.duration??undefined});
                if (!await current()) return changed;
                card=watchedCard(w.text);
                if (!card) cannotWatch=w.reason??"the watch failed";
                else if (own) await ctx.runMutation(internal.onboarding.watch.storeRead,{
                  creatorId:creator._id,ownPostId:own.id,revision:state?.watch,depth:"watch",model:w.model??WATCH_MODEL_TOP,
                  card:{...card,depth:"watch",postId:link.postId,platform:link.platform},
                });
              } else cannotWatch=media.reason;
            }
          } else cannotWatch="no matching post";
        }
      } catch (e) {
        cannotWatch = e instanceof Error ? clip(e.message, 80) : "read failed";
      }
      if (a.mode==="own" && !metadata && !card) {
        await reply(isOurSide(cannotWatch)?LINK_OUR_SIDE:LINK_UNOPENABLE);
        return {ok:true,reason:"unverified source"};
      }
      if (!card && transcriptOK) try {
        const t = await ctx.runAction(internal.reads.read.read, { kind: "post.transcript", params: { platform: link.platform, url: link.url }, creatorId: creator._id });
        transcript = ((t.value as { transcript?: string | null } | null)?.transcript ?? null)?.slice(0, 1500) ?? null;
      } catch {
        transcript = null;
      }
    }

    if (!card && !transcript && !own && !metadata) {
      await reply(a.mode === "video" ? (isOurSide(cannotWatch) ? WATCH_OUR_SIDE : `couldn't watch that one (${cannotWatch ?? "the file didn't open"}). try a smaller export, under 20 MB, or a link once it's up.`) : isOurSide(cannotWatch) ? LINK_OUR_SIDE : LINK_UNOPENABLE);
      return { ok: true, reason: `no evidence: ${cannotWatch ?? "none"}` };
    }

    // ── the read ─────────────────────────────────────────────────────────
    if (own?.promoted) {
      await reply("you marked this one as promoted. i’d keep it out of your usual view count. if you have the organic and paid split, send a screenshot and we can look at each separately.");
      return { ok: true, reason: "promotion" };
    }
    if (a.mode === "link" && !card && !transcript) {
      await reply("i can see the post details but couldn’t play the video. can you send a screen recording or tell me the part you want to borrow?");
      return { ok: true, reason: "metadata only" };
    }
    if (creator.beta && a.mode === "link" && a.link && asksToAdapt(target.body) && card) {
      const model = REGISTRY.writer.primary;
      const prefix = buildPrefix({ creator, directives, voice:g.voice, history:g.history, skill:BRIEF_SKILL });
      const evidence = { source:1, author:a.link.handle, watched:card, request:target.body, prefs:creator.creativePrefs };
      const proposal = await callModel(ctx, {
        creatorId: creator._id, purpose: "adapt_reference", model, temperature: .5, maxTokens: 800, timeoutMs: 30_000,
        apiKey: process.env.OPENROUTER_API_KEY ?? "", messages: [
          { role:"system", content:prefix },
          { role:"user", content:"Write one doable adaptation. Source 1 is someone else’s video, never their own. Borrow only the storytelling move. Use the creator’s own subject and words. Explain the move in why, no praise or direct copying. JSON only.\n" + JSON.stringify(evidence) },
        ],
      });
      const b = proposal.ok && parseBriefs(proposal.content, 1, 1, creator.creativePrefs)[0];
      if (b) {
        const { hook, why, first, next, payoff, skip, camera, minutes, atHome } = b;
        const credit = a.link.handle ? "from @" + a.link.handle + ", i’d borrow the structure. " : "";
        const body = credit + why + "\n---\n" + (camera === "hands" ? "on screen" : camera === "voice" ? "voiceover" : "to camera") + " “" + hook + "” " + first + " " + next + " " + payoff;
        const check = await critique(ctx, { creatorId:creator._id, kind:"opinion", text:body + "\nOptional cut: " + skip,
          evidence, voice:g.voice, directives:directives.map(d => d.verbatim) });
        if (check.pass && !check.skipped) {
          const saved = await ctx.runMutation(internal.agent.moment.writeChatIdea, { creatorId:creator._id,
            hook, why, link:a.link.url, messageId:a.messageId, shoot:{first,next,payoff,skip,camera,minutes,atHome} });
          await reply(body + (saved.ok ? "\n\nThe shots and original are in Ideas." : ""), { produced:producedStamp(model) });
          return { ok:true, reason:"adapted" };
        }
      }
      await reply("what part would you keep from this one, the opening or the way it ends? i want to make the rest yours.");
      return { ok:true, reason:"adaptation needs context" };
    }
    const history = await ctx.runQuery(internal.agent.opinion.ownHistory, { creatorId: creator._id });
    const snapshot={post:own,metadata,handle:creator.handles.tiktok,normal:history.normal,card,now:Date.now()};
    const reading=a.mode==="own" ? viewReading(snapshot) : null;
    const fallback = a.mode==="own" ? snapshotReply(snapshot) : ownPostFloor(null);
    const skill = a.mode === "own" ? EXPLAIN_POST_SKILL + "\n" + [
      "Use the given ownPost or public metadata, and compare views with their usual only if both values exist. Label a cached count as a snapshot.",
      "Use viewReading for comparisons. When multiple is at least 2, say roughly how many times their usual views this got. If normal is null, skip the comparison. Age at reading can differ from age now.",
      "A big spike with unknown external distribution needs one short question about promotion or a reshare. A dip needs one change based on a stronger comparable post and a plain admission that views alone can’t separate distribution from scrolling.",
      "Describe what a viewer can see. Never infer whether a person is the account owner or whether the creator is absent. For a dip, end with one specific change to try in the next opening.",
      "Name a concrete observation and a possible explanation, never a certainty. If a question is needed, include it in message as well as question.",
    ].join("\n") : OPINION_SKILL;
    const prefix = buildPrefix({ creator, directives, skill, personal: g.personal, voice: g.voice, history: g.history });
    const spec = REGISTRY.writer;
    const pack = own ? await ctx.runQuery(internal.agent.opinion.packFor, { creatorId: creator._id, ownPostId: own.id }) : null;
    const evidence = {
      what: a.mode === "own" ? "their own post" : a.mode === "video" ? "a draft they sent as a file" : "a link they sent",
      theirWords: clip(target.body, 400),
      card: card ?? { unavailable: "No playable footage. Never describe frames, cuts or visuals." },
      publicSnapshot: metadata,
      ...(reading ? {viewReading:reading} : {}),
      transcript,
      // Sprint 4e: the labelled numbers and the four-way read, or what the platform hides.
      ownPost: own ? { ...own, hoursOld: Math.round((Date.now() - own.createTime) / 3_600_000), metricsHoursOld: Math.round((Date.now() - own.metricsAsOf) / 3_600_000), numbers: await ctx.runQuery(internal.connections.numbers.forPost, { ownPostId: own.id }) } : null,
      theirHistory: history,
      ...(a.mode === "video" ? { theirCraft: await ctx.runQuery(internal.agent.opinion.ownCraft, { creatorId: creator._id }) } : {}),
      ...(pack ? { pack: pack.facts } : {}),
    };
    const user = `Evidence (everything you may cite is here; nothing else):\n${JSON.stringify(evidence)}`;
    if (!await current()) return changed;
    const ask = async (purpose: string, extra = "") => callModel(ctx, { creatorId: creator._id, purpose, model: spec.primary, messages: [{ role: "system", content: prefix }, { role: "user", content: user + extra }], temperature: 0.4, maxTokens: 1600, apiKey: process.env.OPENROUTER_API_KEY ?? "" });
    type Out = { message: string; hypotheses?: unknown; question?: string; biggest: string; second: string; fine: string; confidence: string; citations: Array<{ stat: string; value: string | number; sampleSize?: number }>; cannotKnow: string };
    // §13.11: for a link she may look up the sound, the comments and the author's normal before the read.
    let r: { ok: boolean; content: string; reason?: string };
    let investigation: Array<{ tool: string; params: Record<string, unknown>; why: string; credits?: number; ms: number; ok: boolean }> = [];
    // A draft gets the lookups too (2026-09-30): before this only links and their own posts did, so a
    // "will this do well?" on a draft could never check their history with the structure or the lane.
    if (a.mode === "link" || a.mode === "own" || a.mode === "video") {
      const inv = await investigate(ctx, { creatorId: creator._id, purpose: a.mode === "own" ? "explain_post" : "opinion", prefix, user, budget: { calls: a.mode === "link" ? 4 : 3, credits: a.mode === "video" ? 8 : 20, deadlineAt: Date.now() + 45_000 }, temperature: 0.4, maxTokens: 1600 });
      investigation = inv.trace;
      r = inv.content ? { ok: true, content: inv.content } : { ok: false, content: "", reason: inv.ended };
    } else {
      const first = await ask("opinion");
      r = first.ok ? { ok: true, content: first.content } : { ok: false, content: "", reason: first.reason };
    }
    let out = r.ok ? parseJson<Out>(r.content) : null;
    // B2: a cause survives only if it cites a pack key or a lookup that actually ran.
    if (!await current()) return changed;
    const assessment = (card || reading) && a.link && process.env.ENVIRONMENT_NAME === "local" &&
      creator.clerkUserId.startsWith("eval-run:expert-") && !creator.channel.paired && !creator.phone
      ? {evalWatch: {messageId:target._id, url:a.link.url, card, reading}} : {};
    const citable = [...(pack?.keys ?? []), ...investigation.filter(t => t.ok).map(t => t.tool),
      ...(card ? ["card"] : []), ...(transcript ? ["transcript"] : []), ...(metadata ? ["publicSnapshot"] : []),
      ...(own ? ["ownPost"] : []), ...(history.posts.length ? ["theirHistory"] : []), "theirWords"];
    const causesOk = (o: Out | null) => a.mode !== "own" || supportedHypotheses(o?.hypotheses, citable).length > 0 || (typeof o?.question === "string" && Boolean(o.question.trim()) && typeof o?.message === "string" && o.message.includes("?"));
    if (!out || !Array.isArray(out.citations) || out.citations.length === 0 || typeof out.message !== "string" || !out.message.trim() || !causesOk(out)) {
      const retry = await ask("opinion_retry", "\n\nYour previous answer had no citation, no message, or no cause backed by evidence. Cite at least one number from the evidence; every cause must list pack keys or lookups that support it, and if none can, ask them the one question instead. Output the JSON only.");
      r = retry.ok ? { ok: true, content: retry.content } : { ok: false, content: "", reason: retry.reason };
      out = r.ok ? parseJson<Out>(r.content) : null;
      if (!await current()) return changed;
    }
    if (!out || !Array.isArray(out.citations) || !out.citations.length || typeof out.message !== "string" || !out.message.trim() || !causesOk(out)) {
      await reply(a.mode==="own" && creator.beta ? fallback : !r.ok ? READ_WRITER_DOWN : `${card ? "i watched it" : "i looked at it"} but i can't give you a read i'd stand behind right now. give me an hour and send it again?`);
      return { ok: true, ...assessment, reason: `no grounded opinion: ${r.ok ? `raw=${clip(r.content, 300).replace(/\s+/g, " ")}` : r.reason}` };
    }
    const confidence = (["strong", "solid", "fine", "weak", "broken"] as const).includes(out.confidence as never) ? (out.confidence as "strong" | "solid" | "fine" | "weak" | "broken") : "fine";
    const produced = producedStamp(spec.primary);

    // ── the critic ladder: read → rewrite → cautious → floor; never silent (B2) ──
    const dossierVoice = creator.dossier as { voice?: unknown; persona?: unknown } | undefined;
    const causes = a.mode === "own" ? supportedHypotheses(out.hypotheses, citable) : [];
    const judgedEvidence = { ...evidence, toolTrace:investigation, causesWithEvidence:causes };
    const judge = async (text: string) => {
      if (missingEvidence(text, Boolean(card)))
        return { pass:false, problems:["unsupported_claim" as const], note:"Footage unavailable. Use only accessible evidence." };
      if (a.mode === "own" && assumesAbsentCreator(text))
        return { pass:false, problems:["unsupported_claim" as const], note:"Describe the opening and suggest one concrete change. Don't infer who is or isn't in the clip." };
      if (tooLong(text)) return { pass:false, problems:["too_long" as const], note:"over the length cap" };
      return await critique(ctx, { creatorId: creator._id, kind: a.mode === "own" ? "explain" : "opinion", text, evidence: judgedEvidence, voice: { voice: dossierVoice?.voice, persona: dossierVoice?.persona }, directives: directives.map((d) => d.verbatim), causesEvidenced: false });
    };
    const plain = async (purpose: string, extra: string) => {
      if (!await current()) return null;
      const rw = await ask(purpose, extra);
      if (!rw.ok || !rw.content.trim() || !await current()) return null;
      const text = rw.content.trim();
      if (!/^[\[{]/.test(text)) return text;
      const message = parseJson<{message?:unknown}>(text)?.message;
      return typeof message === "string" && message.trim() ? message.trim() : null;
    };
    const judged = await judgeLadder({
      first: out.message,
      judge,
      rewrite: (v) => plain("opinion_rewrite", `\n\nYour previous message was rejected by the critic for: ${v.problems.join(", ")} (${v.note}). Rewrite ONLY the message text, fixing exactly that; keep the same confidence word. Output the message text only, no JSON.\n\nPrevious message:\n${out!.message}`),
      cautious: (v) => plain("opinion_cautious", CAUTIOUS_ASK(v.problems, v.note)),
      floor: creator.beta ? fallback : ownPostFloor(own ? { views: own.views, multiple: own.multiple, hoursOld: Math.round((Date.now() - own.createTime) / 3_600_000) } : null),
    });
    const text = !card && judged.rung !== "floor"
      ? (transcript ? "i could read the transcript but couldn’t play the clip. " : "i could check the numbers but couldn’t play the clip. ") + judged.text
      : judged.text;
    const criticSkipped = judged.criticSkipped;

    const proposed = !card || (a.mode === "own" && !own) || judged.rung === "floor" ? undefined : { confidence, opinion: { biggest: out.biggest, second: out.second, fine: out.fine, citations: out.citations, cannotKnow: out.cannotKnow, mode: a.mode, investigation, hypotheses: causes, question: out.question ?? "", rung: judged.rung, watched: Object.fromEntries(Object.entries(card).filter(([k]) => k !== "stats").map(([k, val]) => [k, typeof val === "string" ? val.slice(0, 300) : val])) }, produced };
    const saved = proposed && !request ? await ctx.runMutation(internal.agent.opinion.writePrediction,{creatorId:creator._id,subject,...proposed}) : null;
    // The floor has no model in it, so it carries no produced stamp and makes no prediction claim.
    const result=await reply(text, judged.rung === "floor" ? { criticSkipped } : { produced, criticSkipped }, proposed);
    if (request && !result.sent) return changed;
    const predictionId=result.predictionId??saved;
    return { ok: true, ...assessment, reason: `${judged.rung}${judged.problems.length ? ` (${judged.problems.join(",")})` : ""}; ${predictionId ? `prediction ${predictionId}` : "explained"}; causes ${causes.length}` };
  },
});

export const setBody = internalMutation({
  args: { messageId: v.id("messages"), body: v.string() },
  handler: async (ctx, a): Promise<null> => {
    await ctx.db.patch(a.messageId, { body: a.body });
    return null;
  },
});

export type LinkArg = ParsedLink;
