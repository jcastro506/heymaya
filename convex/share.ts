/**
 * M5: the two native doors into the conversation (app spec §7.4, §10.1).
 *
 * - **Send to Maya** (the share extension): a TikTok post shared from the app
 *   reaches her exactly as if they'd texted her the link, and her read comes back in Messages.
 *   The extension holds a creator-scoped token, never the Clerk session and never a creator id.
 * - **Ask Maya** (every object screen): logged as a Reacted action with a 10-minute window, then
 *   the app opens Messages to her with a draft. Her next turn knows what they tapped.
 *
 * Nothing here sends a proactive text. A share is them talking to her; quiet hours hold her
 * answer until morning rather than waking them.
 */

import { platformOn } from "./config/platforms";
import { v } from "convex/values";
import { httpAction, internalQuery, type QueryCtx } from "./_generated/server";
import { internalMutation, mutation } from "./lib/functions";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { creatorForIdentity } from "./core/identity";
import { configuredLines, herLine } from "./core/imessage";
import { visiblePost } from "./taste/evidence";
import { canReopen } from "./lib/contact";
import { recordAction } from "./core/act";
import { writeInbound } from "./core/messages";
import { parseLink } from "./agent/inbound";
import { inQuietHours } from "./scout/gate";
import { THRESHOLDS } from "./config/thresholds";
import { unseenIdeas } from "./core/unseen";
import { coverForUrl, coverKey, mediaUrl } from "./media";
import { settled } from "./core/normal";
import { clip } from "./lib/clip";

export const SHARES_PER_DAY = 25; // a person sharing, not a script
export const SHARE_DEDUPE_MS = 10 * 60_000;
export const SHARE_LIFETIME_MS = 72 * 3_600_000;
const MAX_SHARE_BYTES = 16_384;
const tokenHash = (token: string) => sha256("maya.share.v2\n" + token);
const ownerHash = (subject: string) => sha256("maya.owner.v1\n" + subject);

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

function randomToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes).map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Pure: the first moment at or after `now` that isn't in their quiet hours (15-minute steps, 14 h max). */
export function nextAwake(now: number, timezone: string, quiet: { start: string; end: string }): number {
  let t = now;
  for (let i = 0; i < 56 && inQuietHours(t, timezone, quiet); i++) t += 15 * 60_000;
  return t;
}

/** Pure: only a TikTok post link; everything else is refused with a reason. */
export function shareTarget(url: string): { ok: true; url: string; platform: "tiktok" | "instagram" } | { ok: false; reason: string } {
  const unsupported = { ok: false, reason: "only TikTok posts can be sent to Maya" } as const;
  // The sheet extracts a single URL, never a block of free text. Strip tracking and
  // canonicalize the full video URL before recording an action or checking repeats.
  if (url.length > 4_096) return unsupported;
  const raw = url.trim().split(/[?#]/, 1)[0];
  const full = /^https?:\/\/(?:(?:www|m)\.)?tiktok\.com\/@([\w.-]+)\/video\/(\d+)\/?$/i.exec(raw);
  const short = /^https?:\/\/((?:vt|vm)\.tiktok\.com\/|(?:www\.|m\.)?tiktok\.com\/t\/)([\w-]+)\/?$/i.exec(raw);
  if (!full && !short) return unsupported;
  const canonical = full
    ? "https://www.tiktok.com/@" + full[1].toLowerCase() + "/video/" + full[2]
    : "https://" + short![1].toLowerCase() + short![2] + "/";
  const link = parseLink(canonical);
  if (!link || link.platform !== "tiktok" || !platformOn(link.platform) || link.url !== canonical) return unsupported;
  return { ok: true, url: link.url, platform: link.platform };
}

// ------------------------------------------------------------------ the extension's token

function available(c: Doc<"creators"> | null): c is Doc<"creators"> {
  return c !== null && c.plan.status !== "deleting" && c.plan.status !== "canceled";
}

/** Check the capability in the very transaction that reads personal data or writes the
 * inbound message. A preflight lookup followed by a call with creatorId races revocation. */
async function forGrant(ctx: Pick<QueryCtx, "db">, hash: string): Promise<Doc<"creators"> | null> {
  const c = await ctx.db.query("creators").withIndex("by_share_token", (q) => q.eq("shareToken.hash", hash)).unique();
  if (!available(c) || !c.shareToken) return null;
  const age = Date.now() - c.shareToken.issuedAt;
  return age >= 0 && age < SHARE_LIFETIME_MS ? c : null;
}

/** The signed-in app may bind minting to the expected Clerk subject. A stale request
 * dispatched by the client after a switch can never rotate the next creator's grant. */
export const mintShareToken = mutation({
  args: { expectedOwner: v.optional(v.string()) },
  handler: async (ctx, a): Promise<{ ok: boolean; token?: string; owner?: string; expiresAt?: number }> => {
    const c = await creatorForIdentity(ctx);
    if (!available(c)) return { ok: false };
    const owner = await ownerHash(c.clerkUserId);
    if (a.expectedOwner !== undefined && owner !== a.expectedOwner) return { ok: false };
    const token = randomToken();
    const issuedAt = Date.now();
    await ctx.db.patch(c._id, { shareToken: { hash: await tokenHash(token), issuedAt } });
    return { ok: true, token, owner, expiresAt: issuedAt + SHARE_LIFETIME_MS };
  },
});

/** Logout can finish after Clerk signs out. Only possession of this exact grant can
 * disconnect it. Replaying the request after rotation leaves the replacement intact. */
export const revokeShareToken = internalMutation({
  args: { hash: v.string() },
  handler: async (ctx, { hash }): Promise<void> => {
    const c = await forGrant(ctx, hash);
    if (c) await ctx.db.patch(c._id, { shareToken: undefined });
  },
});

// ------------------------------------------------------------------ Send to Maya

export const receive = internalMutation({
  // Only the internal product rehearsal supplies a creatorId. HTTP supplies a digest alone.
  args: { creatorId: v.optional(v.id("creators")), hash: v.optional(v.string()), url: v.string(), note: v.optional(v.string()), app: v.optional(v.string()) },
  handler: async (ctx, a): Promise<{ ok: boolean; status?: number; reason?: string; answersAt?: number; duplicate?: boolean }> => {
    const creator = a.hash !== undefined ? await forGrant(ctx, a.hash) : a.creatorId ? await ctx.db.get(a.creatorId) : null;
    if (!available(creator) || (a.hash !== undefined && a.creatorId !== undefined)) {
      return { ok: false, status: 401, reason: "open Maya to reconnect sharing" };
    }
    if (creator.channel.optedOutAt !== undefined) return { ok: false, status: 403, reason: "texts are off" };
    if (!creator.channel.paired || (a.hash !== undefined && creator.channel.kind !== "imessage")) return { ok: false, status: 409, reason: "connect Messages in Maya first" };
    const creatorId = creator._id;
    const now = Date.now();
    const shares = await ctx.db.query("userActions")
      .withIndex("by_creator_at", (q) => q.eq("creatorId", creatorId).gte("at", now - 86_400_000))
      .filter((q) => q.eq(q.field("kind"), "share")).order("desc").take(SHARES_PER_DAY);
    // Use the message as the only copy of the submitted link in this flow.
    // Check only this creator's recent shares, bounded by the 25/day cap.
    for (const row of shares) {
      if (now - row.at >= SHARE_DEDUPE_MS) break;
      if (!row.objectId) continue;
      if (row.objectId === a.url) return { ok: true, duplicate: true }; // Previous releases stored URLs.
      const id = ctx.db.normalizeId("messages", row.objectId);
      const prior = id ? await ctx.db.get(id) : null;
      if (prior?.creatorId === creatorId && prior.direction === "in" && prior.body?.split("\n", 1)[0] === a.url) {
        return { ok: true, duplicate: true };
      }
    }
    if (shares.length >= SHARES_PER_DAY) return { ok: false, reason: "that's " + SHARES_PER_DAY + " today. Send more tomorrow" };

    // Exactly as if they'd texted her the link: their note is their own words, in the same message.
    const note = [...(a.note ?? "").trim()].slice(0, 280).join("");
    const surface = creator.channel.kind === "imessage" ? "imessage" : "telegram";
    const { messageId } = await writeInbound(ctx, { creatorId, surface, body: note ? `${a.url}\n${note}` : a.url, ts: now });
    await recordAction(ctx, { creatorId, kind: "share", source: "share_ext", objectId: messageId, summary: `sent you a post from ${a.app ?? "their phone"}${note ? ` with a note` : ""}` });
    const answersAt = nextAwake(now, creator.timezone, creator.quietHours ?? THRESHOLDS.quietHoursDefault);
    await ctx.runMutation(internal.core.jobs.enqueue, { kind: "converse", idempotencyKey: `converse:${messageId}`, creatorId, payloadJson: JSON.stringify({ messageId, kind: "share" }), runAfter: answersAt });
    return { ok: true, answersAt };
  },
});

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), {
  status,
  headers: { "content-type": "application/json", "cache-control": "private, no-store", "vary": "authorization" },
});

async function requestHash(req: Request): Promise<string | null> {
  const match = /^Bearer ([0-9a-f]{64})$/.exec(req.headers.get("authorization") ?? "");
  return match ? tokenHash(match[1]) : null;
}

/** POST /share. The bearer is confined to the authorization header, even for logout. */
export const shareHttp = httpAction(async (ctx, req) => {
  const hash = await requestHash(req);
  if (!hash) return json(401, { ok: false, reason: "open Maya to reconnect sharing" });
  const invalid = () => json(400, { ok: false, reason: "nothing to send" });
  let body: Record<string, unknown>;
  try {
    if (Number(req.headers.get("content-length")) > MAX_SHARE_BYTES) return invalid();
    const bytes = await req.arrayBuffer();
    if (bytes.byteLength > MAX_SHARE_BYTES) return invalid();
    body = JSON.parse(new TextDecoder().decode(bytes));
    if (!body || typeof body !== "object" || Array.isArray(body)) return invalid();
  } catch {
    return invalid();
  }
  if (body.action === "revoke" && Object.keys(body).length === 1) {
    await ctx.runMutation(internal.share.revokeShareToken, { hash });
    return json(200, { ok: true });
  }
  if ("action" in body || typeof body.url !== "string" || (body.note !== undefined && typeof body.note !== "string")) return invalid();
  const target = shareTarget(body.url);
  if (!target.ok) return json(400, target);
  const note = typeof body.note === "string" ? body.note.trim() : undefined;
  if (note && /[\ud800-\udfff]/u.test(note)) return invalid();
  if (note && [...note].length > 280) return json(400, { ok: false, reason: "keep your note to 280 characters" });
  const r = await ctx.runMutation(internal.share.receive, { hash, url: target.url, note, app: "TikTok" });
  if (!r.ok) return json(r.status ?? 429, { ok: false, reason: r.reason });
  return json(200, { ok: true, duplicate: Boolean(r.duplicate), later: r.answersAt !== undefined && r.answersAt > Date.now() + 60_000 });
});

// ------------------------------------------------------------------ Ask Maya

/** Apple Messages is the app's only conversation handoff. An old Telegram
 * account or a retired line must never receive a creator's draft. */
export function conversationLink(channel: string | undefined, draft: string, env: { lineNumber?: string }): string | null {
  const number = env.lineNumber;
  if (channel !== "imessage" || !number || !/^\+[1-9]\d{7,14}$/.test(number) ||
      !draft.trim() || /[\u0000-\u001f\u007f]/.test(draft)) return null;
  try { return `sms:${number}&body=${encodeURIComponent(draft)}`; }
  catch { return null; }
}

/** Resume without sending an invented question, replaying the pairing code
 * or attaching context. Only Maya’s active service number may leave here. */
export const conversation = mutation({
  args: {},
  returns: v.object({ number: v.optional(v.string()) }),
  handler: async (ctx): Promise<{ number?: string }> => {
    const c = await creatorForIdentity(ctx);
    if (!c || !canReopen(c)) return {};
    const lines = configuredLines();
    const { line, stale } = herLine(c.channel.line, lines);
    if (!line || !lines.includes(line) || !/^\+[1-9]\d{7,14}$/.test(line)) return {};
    if (stale) await ctx.db.patch(c._id, { channel: { ...c.channel, line }, updatedAt: Date.now() });
    return { number: line };
  },
});

export const askMaya = mutation({
  args: { kind: v.union(v.literal("idea"), v.literal("post")), id: v.string() },
  handler: async (ctx, a): Promise<{ ok: boolean; url?: string | null; draft?: string }> => {
    const c = await creatorForIdentity(ctx);
    if (!c || !canReopen(c)) {
      return { ok: false };
    }
    let label = "", next = "";
    if (a.kind === "idea") {
      const id = ctx.db.normalizeId("ideas", a.id);
      const i = id ? ((await ctx.db.get(id)) as Doc<"ideas"> | null) : null;
      if (!i || i.creatorId !== c._id) return { ok: false };
      if (i.project && ["hearted", "sent"].includes(i.status)) {
        const stuck = i.project.blocker;
        next = stuck ? "I’m stuck on " + ({ clips: "choosing clips", camera: "how to film it", confidence: "feeling ready to post", opening: "the opening", caption: "the caption", time: "finding time" } as Record<string,string>)[stuck] + ". What’s one thing I could try?"
          : i.project.stage === "planned" ? "What should I film first?" : i.project.stage === "ready" ? "Can you check my final cut?" : "Can you help me edit the clips I have?";
      }
      label = `the "${clip((i.version as { hook?: string } | undefined)?.hook ?? i.messageText, 60)}" idea`;
    } else {
      const id = ctx.db.normalizeId("ownPosts", a.id);
      const p = id ? ((await ctx.db.get(id)) as Doc<"ownPosts"> | null) : null;
      if (!p || p.creatorId !== c._id || (c.beta && !(await visiblePost(ctx, c))(p))) return { ok: false };
      label = `your ${p.platform === "instagram" ? "reel" : "tiktok"} "${p.caption.split("\n")[0].slice(0, 50)}"`;
    }
    const draft = `about ${label.replace(/^your /, "my ")}: ${next}`.replace(/\s+/gu, " ");
    const lines = configuredLines();
    const { line, stale } = herLine(c.channel.line, lines);
    const url = conversationLink(c.channel.kind, draft, { lineNumber: line ?? undefined });
    if (!url || !line || !lines.includes(line)) return { ok: false };
    if (stale) await ctx.db.patch(c._id, { channel: { ...c.channel, line }, updatedAt: Date.now() });
    await recordAction(ctx, { creatorId: c._id, kind: "ask", objectId: `${a.kind}:${a.id}`, summary: `opened a draft about ${label}; only use this if their next text refers to this idea or post` });
    return { ok: true, url, draft };
  },
});

/** Dev and eval only (internal: not callable from a client): a token for a scenario persona, to exercise /share live. */
export const devMintShareToken = internalMutation({
  args: { creatorId: v.id("creators") },
  handler: async (ctx, a): Promise<string> => {
    const c = (await ctx.db.get(a.creatorId)) as Doc<"creators"> | null;
    if (!c || !(c.clerkUserId ?? "").startsWith("eval")) throw new Error("dev tokens are for eval personas only");
    const token = randomToken();
    await ctx.db.patch(a.creatorId, { shareToken: { hash: await tokenHash(token), issuedAt: Date.now() } });
    return token;
  },
});

// ------------------------------------------------------------------ the widget (M6)

export interface WidgetBlock { kind: string; start: number; end: number; title: string; hook: string | null; ideaId: string | null; booked: boolean }
export interface WidgetPost { id: string; platform: string; createTime: number; views: number; multiple: number | null; settled: boolean; cover: string | null }

export interface WidgetData {
  nextBlock: WidgetBlock | null;
  /** The next two filming blocks (confirmed or moved first, then proposed), soonest first. */
  blocks: WidgetBlock[];
  /** `fitWhy` is the idea row's own reason; `coverPlatform` is the platform of the evidence post the cover came from. */
  bestIdea: { id: string; hook: string; cover: string | null; coverPlatform: string | null; fitWhy: string | null; isNew: boolean } | null;
  /** Their last three posts, newest first. `multiple` is the stored views ÷ their normal (core/normal.ts), null until there is a normal; `settled` false means it is still a lower bound. */
  lastPosts: WidgetPost[];
  newIdeas: number;
  asOf: number;
}

const WIDGET_BLOCKS = 2;
const WIDGET_POSTS = 3;

/** What the home-screen widget shows. Read-only, the creator's own rows only; nothing here that isn't a stored fact. */
export const widgetData = internalQuery({
  args: { hash: v.string() },
  handler: async (ctx, { hash }): Promise<WidgetData | null> => {
    const creator = await forGrant(ctx, hash);
    if (!creator) return null;
    const creatorId = creator._id;
    const now = Date.now();
    const upcoming = ((await ctx.db.query("calendarBlocks").withIndex("by_creator", (q) => q.eq("creatorId", creatorId).gte("start", now)).take(20)) as Doc<"calendarBlocks">[])
      .filter((b) => b.status !== "deleted" && b.kind === "film");
    const firm = (b: Doc<"calendarBlocks">) => b.status === "confirmed" || b.status === "moved";
    const chosen = [...upcoming.filter(firm), ...upcoming.filter((b) => !firm(b))].slice(0, WIDGET_BLOCKS).sort((x, y) => x.start - y.start);
    const hookOf = (i: Doc<"ideas">) => clip((i.version as { hook?: string } | undefined)?.hook ?? i.messageText, 90);
    const blockView = async (b: Doc<"calendarBlocks">): Promise<WidgetBlock> => {
      const idea = b.ideaId ? ((await ctx.db.get(b.ideaId)) as Doc<"ideas"> | null) : null;
      const ours = idea && idea.creatorId === creatorId ? idea : null;
      return { kind: b.kind, start: b.start, end: b.end, title: b.title.replace(/^(film|edit|post)( \(experiment\))?: /, ""), hook: ours ? hookOf(ours) : null, ideaId: ours ? String(ours._id) : null, booked: Boolean(b.consentAt) };
    };
    const blocks = await Promise.all(chosen.map(blockView));
    // The headline block: the first firm one, else the soonest (unchanged from M6).
    const headline = upcoming.find(firm) ?? upcoming[0] ?? null;
    const nextBlock = headline ? await blockView(headline) : null;

    const unseen = await unseenIdeas(ctx, creatorId, now);
    const open = unseen[0] ?? ((await ctx.db.query("ideas").withIndex("by_creator_status", (q) => q.eq("creatorId", creatorId).eq("status", "sent")).order("desc").first()) as Doc<"ideas"> | null);
    const link = open?.evidenceLinks[0] ?? null;
    const coverPlatform = link ? (link.includes("instagram.com") ? "instagram" : link.includes("tiktok.com") ? "tiktok" : null) : null;
    const fitWhy = open?.fitWhy.trim() ? clip(open.fitWhy.trim(), 140) : null;

    const posts = (await ctx.db.query("ownPosts").withIndex("by_creator", (q) => q.eq("creatorId", creatorId)).order("desc").take(WIDGET_POSTS)) as Doc<"ownPosts">[];
    const lastPosts = await Promise.all(posts.map(async (p): Promise<WidgetPost> => ({
      id: String(p._id), platform: p.platform, createTime: p.createTime, views: p.metrics.views,
      multiple: typeof p.multiple === "number" && Number.isFinite(p.multiple) ? p.multiple : null,
      settled: settled(p, now),
      cover: await mediaUrl(ctx, p.platform, "cover", coverKey(p.platform, p.url, p.postId)),
    })));

    return {
      nextBlock,
      blocks,
      bestIdea: open ? { id: String(open._id), hook: hookOf(open), cover: link ? await coverForUrl(ctx, link) : null, coverPlatform, fitWhy, isNew: unseen.some((u) => u._id === open._id) } : null,
      lastPosts,
      newIdeas: unseen.length,
      asOf: now,
    };
  },
});

/** GET /widget  Authorization: Bearer <share token>. The widget refreshes itself; no push needed. */
export const widgetHttp = httpAction(async (ctx, req) => {
  const hash = await requestHash(req);
  const data = hash ? await ctx.runQuery(internal.share.widgetData, { hash }) : null;
  if (!data) return json(401, { ok: false, reason: "open Maya once" });
  return json(200, { ok: true, ...data });
});
