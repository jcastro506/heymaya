import { PAUSE, RESUME } from "../core/paused";
/**
 * Inbound classification (plan §15.3), code first. Commands are matched by code and
 * never reach a model. Links are parsed by code to platform, post id and handle, and
 * "their own" is decided by comparing the handle to the creator's. Files route by
 * MIME. What is left is text, and the classifier (a cheap model call, `classify.ts`)
 * decides what they want: code never guesses intent from patterns.
 */

import { missionControlTabFromText } from "./missionControl";

export type CommandName = "stop" | "resume" | "forget" | "person" | "identity" | "dismiss" | "delete" | "mission_control";

export type Route =
  | { route: "command"; command: CommandName; topic?: string }
  | { route: "link"; own: boolean; link: ParsedLink }
  | { route: "file"; media: "video" | "image" | "audio" | "other" }
  | { route: "text" };

export interface ParsedLink { platform: "tiktok" | "instagram"; url: string; handle: string | null; postId: string | null }

const COMMANDS: Array<{ command: CommandName; re: RegExp }> = [
  { command: "stop", re: PAUSE },
  { command: "resume", re: RESUME },
  { command: "forget", re: /^\s*forget that\s*[.!]*\s*$/i },
  // A conversational reset does not authorize changing saved notes, rules or ideas.
  { command: "dismiss", re: /^\s*(?:forget (?:it|this)|never ?mind(?: that)?|scratch that)\s*[.!]*\s*$/i },
  // Only a whole, direct request. Questions about whether a caption sounds like
  // a real person (or a pasted comment from a bot) should get creative help.
  { command: "identity", re: /^\s*(?:maya[,\s]+)?(?:is this|are you|are u|am i (?:talking to|texting(?: to)?))\s+(?:really |actually )?(?:an? )?(?:(?:real|actual) )?(?:bot|robot|ai|person|human|human being|ai assistant|automated|real)(?: or (?:an? )?(?:(?:real|actual) )?(?:bot|ai|human|person))?\s*[?!.]*\s*$/i },
  { command: "person", re: /^\s*(?:(?:can i|could i|i want to|i need to|how (?:can|do) i|please)\s+)?(?:talk to|speak to|reach|contact|email|chat with|get in touch with)\s+(?:a (?:real )?(?:person|human)|(?:maya )?support|someone (?:at maya|in support))(?:[,\s]+please)?\s*[?!.]*\s*$/i },
  { command: "person", re: /^\s*(?:human|real person|(?:maya )?support)[,\s]+please\s*[?!.]*\s*$/i },
  // Live 2026-10-21: "i want to delete my account" missed the exact phrase and the classifier read it as distress (a 988 reply).
  { command: "delete", re: /^\s*(i\s+(want to|wanna|would like to|'?d like to|need to)\s+|i'?d like to\s+|can you\s+|how do i\s+|please\s+)?(delete|close|cancel)\s+(my\s+)?(maya\s+)?(account|everything)\s*(please)?\s*[.!?]*\s*$/i },
];

const TIKTOK_RE = /https?:\/\/(?:www\.|m\.|vm\.|vt\.)?tiktok\.com\/(?:@([\w.-]+)\/video\/(\d+)|t\/[\w-]+|[\w-]+)\/?(?=$|[?#\s!,'")\]]|\.(?=\s|$))/i;
const IG_RE = /https?:\/\/(?:www\.)?instagram\.com\/(?:([\w.]+)\/)?(?:p|reel|reels|tv)\/([\w-]+)/i;

export function parseLink(text: string): ParsedLink | null {
  const tt = text.match(TIKTOK_RE);
  if (tt) return { platform: "tiktok", url: tt[0].replace(/[).,]+$/, ""), handle: tt[1]?.toLowerCase() ?? null, postId: tt[2] ?? null };
  const ig = text.match(IG_RE);
  if (ig) return { platform: "instagram", url: ig[0].replace(/[).,]+$/, ""), handle: ig[1]?.toLowerCase() ?? null, postId: ig[2] ?? null };
  return null;
}

/**
 * More than one ask in a message ("set my quiet hours… and remind me what i said about…"). A routed action
 * answers one of them; the rest must not be dropped (live 2026-09-09: "three things" got one). Pure.
 */
export function looksMultiPart(text: string): boolean {
  const t = text.trim();
  if (t.length < 60) return false;
  const clauses = t.split(/(?:[.?!]\s+|\s+(?:and|then|also|plus)\s+|\n+)/i).map((c) => c.trim()).filter((c) => c.length >= 12);
  return clauses.length >= 3 || /^(two|three|four|3|4) things/i.test(t);
}

export function classifyInbound(input: { text: string; kind: string; mime?: string | null; handles: { tiktok?: string; instagram?: string } }): Route {
  if (input.kind === "file") {
    const m = (input.mime ?? "").toLowerCase();
    if (m.startsWith("video/")) return { route: "file", media: "video" };
    if (m.startsWith("image/")) return { route: "file", media: "image" };
    if (m.startsWith("audio/") || m.includes("ogg") || m.includes("opus")) return { route: "file", media: "audio" };
    return { route: "file", media: "other" };
  }
  // A named request without "about" needs an explicit memory cue. A plain
  // "forget the intro" could be about the shoot. The command still requires
  // one matching note and rechecks the original message before removal.
  const named = input.text.length <= 220 && input.text.match(/^\s*(?:actually[,\s]+)?(?:please\s+)?forget\s+(?:about\s+)?([\p{L}\p{N}][\p{L}\p{N} ’'_-]{1,79}?)(?:\s+from your memory|[,.;!]\s*i (?:don['’]?t|do not) want you (?:to (?:use (?:or|and) )?remember|(?:using (?:or|and) )?remembering) (?:it|that)(?: anymore)?)\s*[.!]*\s*$/iu);
  if (named && !/^(?:it|that|this|everything|anything|all|all of it)$/i.test(named[1].trim())) {
    return { route: "command", command: "forget", topic: named[1].trim() };
  }
  // Live 2026-09-09: "forget what i told you about my sister" went to the writer, who answered "wiped" and deleted nothing.
  const topical = input.text.match(/^\s*forget\s+(?:(?:what|everything|the (?:thing|bit|part|note|stuff))\s+(?:i\s+(?:told|said|mentioned)(?:\s+to)?\s+you\s+)?)?about\s+(.{2,80}?)\s*[.!]*\s*$/i);
  if (topical) return { route: "command", command: "forget", topic: topical[1].trim() };
  if (/^\s*(?:(?:send|text|give)\s+me\s+|(?:open|show)(?:\s+me)?\s+|where(?:'s| is)\s+|can i (?:get|see)\s+)(?:a\s+|the\s+|my\s+)?(?:mission control|dashboard)(?:\s+(?:link|url))?(?:\s+(?:for|to|with)\s+.+)?[?.!]*\s*$/i.test(input.text)) {
    return { route: "command", command: "mission_control", topic: missionControlTabFromText(input.text) };
  }
  for (const c of COMMANDS) if (c.re.test(input.text)) return { route: "command", command: c.command };
  const link = parseLink(input.text);
  if (link) {
    const mine = (link.platform === "tiktok" ? input.handles.tiktok : input.handles.instagram)?.toLowerCase().replace(/^@/, "");
    return { route: "link", own: Boolean(link.handle && mine && link.handle === mine), link };
  }
  return { route: "text" };
}

/** Answer only a stand-alone capability or direct file request here.
 * "Where would you trim this?" and requests about text need the full turn.
 * A new upload or a direct follow-up uses the grounded clip path instead. */
export function asksToChangeVideo(raw:string):boolean {
  if(raw.length>180)return false;
  const text=raw.toLowerCase().replace(/’/g,"'").replace(/\s+/g," ").trim()
    .replace(/^(?:(?:hey |hi )?maya|hey|hi|ok|okay)[,!. ]+/,"").replace(/[?.!]+$/,"");
  if(/^(?:are (?:you|u)|is maya) (?:also )?(?:a |an? ai )?video editor$/.test(text) ||
     /^(?:do you (?:offer|do)|can you do) video editing(?: too)?$/.test(text))return true;
  const ask=text.replace(/^(?:(?:(?:can|could|will|do|would) (?:you|u|maya)|i (?:want|need) you to|please|pls|just|actually|also|directly|go ahead and) )+/,"");
  // Match the requested object, not the whole sentence. Duration, destination
  // and timing can follow a direct command. A video brief is still editable text.
  if (/^(?:edit|trim|cut|stitch|combine|merge|render|export|upload|post|publish|crop|splice|shorten) (?:(?:a|my|the|this|that|these|those|some|our|two|three|four|all|of) ){0,4}(?:clips?|videos?|tiktoks?|footage|movies?|mp4|rough cut|final cut|video files?)\b(?! (?:captions?|descriptions?|titles?|notes?|ideas?|schedule|plan|pitch|scripts?|hooks?|brief|reminder|time|name|links?|bio|text|checklist|summary|tags?|outline|project|shot list|copy)\b)/.test(ask)) return true;
  if (/^(?:post|publish|upload|export) (?:it|this|that|them|these|those|for me|(?:on|to) (?:my )?tiktok)\b/.test(ask) &&
      !/\b(?:calendar|reminder|schedule|as posted|in (?:my |the )?(?:plan|ideas))\b/.test(ask)) return true;
  if (/^(?:edit|trim|cut|shorten|stitch|merge|combine) (?:it|this|them|these)\b.*\b(?:and (?:then )?(?:post|publish|export|upload)|send (?:it |them )?back)\b/.test(ask)) return true;
  return /^(?:(?:make|do) (?:a |the |my )?(?:video edit|final cut)|(?:send|give) me (?:back )?(?:the |an? |my )?(?:edited|finished|final) (?:clip|video|mp4|cut|file))\b/.test(ask);
}

/** A source request isn't a request to pause. Resending a particular
 * example still requires current evidence on the server. */
export function asksForExample(raw: string): boolean {
  if (raw.length > 100) return false;
  const text = raw.toLowerCase().trim().replace(/\s+/g, " ").replace(/[.!?]+$/, "")
    .replace(/^(?:maya,? )?(?:(?:can|could|would) you )?(?:please |pls )?/, "").replace(/ (?:please|pls)$/, "");
  return /^(?:(?:show|send|give) me |can i see |link me (?:to )?)?(?:an? |the |that |one )?(?:real |actual |video |tiktok )?example(?: of (?:this|it|that|the trend))?$/.test(text)
    || /^(?:(?:send|show|give) me )?(?:the |that )?(?:link|source)(?: again)?$/.test(text);
}

/** A request for brief advice gives no permission to change a project.
 * Keep requests to change a caption, hook, brief or duration on their normal routes. */
export function asksForShortReply(raw: string): boolean {
  if (raw.length > 120) return false;
  const text = raw.toLowerCase().replace(/[.,!?]+/g, " ").trim().replace(/\s+/g, " ")
    .replace(/^(?:maya )?(?:(?:can|could|would) you )?(?:please |pls )?/, "")
    .replace(/ (?:please|pls|thanks)$/, "");
  return /^(?:(?:shorter|keep it short|make (?:it|that|your (?:reply|answer)) shorter)(?: (?:in )?)?|(?:say|explain|summarize|sum up|give me) (?:that|it|this|your (?:answer|advice)) in )?(?:just |only )?(?:one|1) (?:short )?(?:sentence|line)(?: only)?$/.test(text)
    || /^(?:shorter|keep it short|make your (?:answer|reply) shorter)$/.test(text)
    || /^(?:(?:give|show|tell) me )?(?:just |only )?(?:the |my )?(?:first|opening) shot(?: for me)?(?: only)?(?: (?:no (?:talking|voice|voiceover|face)|(?:\d+|one|two|five|ten) min(?:ute)?s?)){0,3}$/.test(text)
    || /^what (?:can|could|should|would) (?:i|you) (?:put|write|say|use) (?:on[ -]screen|as (?:a |the |my )?(?:caption|hook))(?: (?:in |under )?\d{1,2} words?(?: max| or less)?)?$/.test(text);
}
