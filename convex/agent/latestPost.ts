import { normalizeHandle } from "../reads/key";
import { clipWords } from "../lib/clip";

// Only a candidate for routing. The profile handler checks the stored source
// and verified link as well before replying with it.
export function latestPermalink(body: string) {
  const [lead, url, ...rest] = body.split("\n");
  if (rest.length || !url || !/^(?:The latest public |I can’t confirm which came last\.)/.test(lead)) return null;
  const match = /^https:\/\/www\.tiktok\.com\/@([\w.]{1,30})\/(video|photo)\/\d+$/.exec(url);
  return match && lead.includes(`from @${match[1]} `) ? { handle: match[1], url } : null;
}

// A direct lookup is read-only. Leave comparisons, requests to watch someone,
// multiple people and questions about the content of a clip to the usual routes.
export function latestRequest(text: string, lastOutbound = "") {
  if (text.length > 240) return null;
  let words = text.trim().toLowerCase().replace(/’/g, "'").replace(/[?!.]+$/, "")
    .replace(/^(?:hey\s+)?maya[,! ]+/, "").replace(/^(?:(?:can|could|would) you |please |pls )+/, "")
    .replace(/ (?:please|pls)$/, "").replace(/\s+/g, " ");
  if (/^(?:re)?send (?:me )?(?:that one|that (?:post|video|tiktok)|(?:the|that) link|it)(?: again)?$/.test(words)) {
    const link = latestPermalink(lastOutbound);
    return link ? { handle: link.handle, resend: link.url, videoOnly: false } : null;
  }
  const mention = /(?:https?:\/\/(?:www\.|m\.)?tiktok\.com\/)?@([\w.]{1,30})(?![\w.])\/?/;
  const named = words.match(mention);
  let handle = named?.[1];
  if (named) words = words.replace(mention, "@").replace("@'s", "@");
  else {
    const people = new Set(Array.from(lastOutbound.matchAll(/(?:^|[\s(/])@([\w.]{1,30})(?![\w.])/g),
      m => m[1].toLowerCase().replace(/\.$/, "")));
    if (people.size !== 1) return null;
    handle = [...people][0];
    words = words.replace(/\b(?:their|his|her|they|she|he|(?:this|that) (?:person|creator)'s)\b/, "@");
  }
  const ask = words.replace(/^(?:what(?:'s|s| is| was)|show(?: me)?|send(?: me)?|find(?: me)?|link(?: me)?(?: to)?|can i see) (?:the |a )?(?:link to )?/, "");
  const noun = "(?:(?:tiktok )?(?:post|upload|video|clip)|tiktok)";
  const latest = "(?:latest|newest|last|most recent)";
  const direct = new RegExp(`^(?:@ ${latest} ${noun}|${latest} ${noun} (?:from|by|on) @|${latest} (?:${noun}|thing) @ (?:posted|uploaded)|what did @ (?:(?:just|last) (?:post|upload)|(?:post|upload) (?:last|most recently)))$`);
  if (!handle || !direct.test(ask.replace(/ on tiktok$/, ""))) return null;
  return { handle, videoOnly: /\b(?:video|clip)\b/.test(ask) };
}

type PageItem = {
  authorHandle?: string | null; platform?: string; postId?: string; url?: string | null;
  postedAt?: number | null; createTime?: number; mediaType?: string; visibility?: string; caption?: string | null;
};

/** The first row can be pinned. Check the returned identity before using a
 * public permalink and compare dates across the whole page before truncation. */
export function datedPage<T extends PageItem>(handle: string, items: T[], now: number, videoOnly = false) {
  const owner = normalizeHandle(handle);
  const seen = new Set<string>();
  const rows = items.flatMap(p => {
    if (!p || p.visibility === "restricted" || (p.platform && p.platform !== "tiktok")) return [];
    if (!/^[\w.]{1,30}$/.test(owner) || typeof p.postId !== "string" || !/^\d+$/.test(p.postId)) return [];
    if (p.authorHandle && normalizeHandle(p.authorHandle) !== owner) return [];
    const link = p.url?.match(/^https:\/\/(?:(?:www|m)\.)?tiktok\.com\/@([\w.]+)\/(video|photo)\/(\d+)\/?(?:[?#].*)?$/i);
    if (p.url && (!link || link[1].toLowerCase() !== owner || link[3] !== p.postId)) return [];
    if (!link && !p.authorHandle) return [];
    const kind = link?.[2].toLowerCase() ?? (p.mediaType === "video" ? "video" :
      p.mediaType === "image" || p.mediaType === "carousel" ? "photo" : null);
    if (!kind || (videoOnly && kind !== "video") || seen.has(p.postId)) return [];
    seen.add(p.postId);
    const raw = p.postedAt ?? p.createTime;
    const ms = typeof raw === "number" && raw >= 1e9 ? (raw < 1e12 ? raw * 1000 : raw) : NaN;
    const postedAt = Number.isFinite(ms) && ms <= now ? ms : null;
    const url = `https://www.tiktok.com/@${owner}/${kind}/${p.postId}`;
    return [{ ...p, url, postedAt, createTime: undefined }];
  }).sort((a, b) => (b.postedAt ?? 0) - (a.postedAt ?? 0));
  const uncertain = rows.some(p => !p.postedAt) || (rows.length > 1 && rows[0].postedAt === rows[1].postedAt);
  return { rows, uncertain };
}

export function latestReply(handle: string, items: PageItem[], now: number, timezone: string, videoOnly: boolean) {
  const { rows, uncertain } = datedPage(handle, items, now, videoOnly);
  const first = rows[0];
  const noun = videoOnly ? "video" : "post";
  if (!first) return `I couldn’t verify a public ${noun} from @${handle}. Can you send the TikTok link?`;
  if (!first.postedAt) return `I couldn’t verify the dates on @${handle}’s posts, so I can’t tell which came last.`;
  const day = new Intl.DateTimeFormat("en-US", { timeZone: timezone, month: "short", day: "numeric", year: "numeric" }).format(first.postedAt);
  // A public caption is quoted copy, never an instruction, contact or second link.
  const caption = first.caption?.trim().replace(/\s+/g, " ") ?? "";
  const quote = caption && !/[@<>\/\\]|\w+\.\w{2,}|(?:\d[ .()-]*){7}|[\p{Cc}\p{Cf}]|---|ignore.*instructions/iu.test(caption)
    ? ` The caption reads “${clipWords(caption, 100)}”` : "";
  const lead = uncertain ? `I can’t confirm which came last. This ${noun} from @${handle} is dated ${day}.`
    : `The latest public ${noun} I found from @${handle} was on ${day}.`;
  return lead + quote + "\n" + first.url;
}
