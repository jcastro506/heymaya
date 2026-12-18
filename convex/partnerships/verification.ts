import type { ActionCtx, QueryCtx } from "../_generated/server";
import { internal } from "../_generated/api";
import { stateFor } from "../reads/cache";
import { PROGRAM_TTL, RETRY_AFTER, SOURCE_KIND, type Program } from "./programs";

const LIMIT = 2_000_000;

// A positive excerpt never outweighs a visible intake closure elsewhere.
const closures = [
  /\b(?:not|no longer|aren't|isn't|won't be)(?: (?:currently|actively|presently|temporarily|now|yet|be|being)){0,3} (?:accept(?:ing|ed)?|taking|seeking|open|looking|recruiting|onboarding)\b/,
  /\b(?:can't|cannot) accept (?:new |creator ){0,2}(?:applications?|submissions?)\b/,
  /\b(?:applications?|proposals?|submissions?|program(?:me)?|intake|enrollment|requests?)(?: window| period)?(?: (?:are|is|have|has|been|now|currently|temporarily|permanently|officially)){0,5} (?:closed|ended|paused|suspended|on hold|on pause|full|at capacity)\b/,
  /\b(?:closed|paused|suspended|stopped accepting) (?:all |our |new |creator ){0,3}(?:applications?|submissions?|intake|enrollment)\b/,
  /\bclosed (?:to|for) (?:new |creator ){0,2}(?:applications?|applicants?|submissions?|creators?)\b/,
  /\b(?:join (?:our |the )?wait ?list|wait ?list only|until further notice|no new applications|all spots (?:are )?(?:taken|filled))\b/,
];

function decode(text: string) {
  return text
    .replace(/&#(x[\da-f]{1,6}|\d{1,7});/gi, (_, digits: string) => {
      const n = Number(digits.toLowerCase().replace(/^x/, "0x"));
      return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : "\uFFFD";
    })
    .replace(/&(?:nbsp|ensp|emsp|thinsp|tab|newline);/gi, " ")
    .replace(/&(?:apos|rsquo|lsquo);/gi, "'")
    .replace(/&commat;/gi, "@")
    .replace(/&colon;/gi, ":")
    .replace(/&comma;/gi, ",")
    .replace(/&ndash;/gi, "–")
    .replace(/&mdash;/gi, "—")
    .replace(/&(?:shy|ZeroWidthSpace);|[\u00ad\u200b-\u200f\u2060\ufeff]/gi, "");
}
const normalize = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[‘’]/g, "'").replace(/\s+/g, " ").trim();

function hidden(key: string, tag: string, attrs: string, panels?: Set<string>) {
  if (!attrs) return tag === "dialog";
  const attributes = /([^\s"'<>=/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>=]+)))?/g;
  const props: Record<string, string> = Object.create(null);
  for (const [, raw, double, single, bare] of attrs.matchAll(attributes)) {
    const name = raw.toLowerCase();
    if (name === "hidden" || name === "inert" || name === "disabled") return true;
    if (!/^(?:class|style|open|data-w-id|id|aria-(?:controls|expanded|disabled|hidden))$/.test(name)) continue;
    if (name in props) return true;
    props[name] = decode(double ?? single ?? bare ?? "").trim();
  }
  if (tag === "dialog" && !("open" in props)) return true;
  const classes = (props.class ?? "").toLowerCase().split(/\s+/);
  if (classes.some((c) => /^(?:hidden|is-hidden|d-none|invisible|sr-only|visually-hidden)$/.test(c))) return true;
  if (/^(?:true|1)$/i.test(props["aria-disabled"])) return true;
  if (/^(?:true|1)$/i.test(props["aria-hidden"])) {
    // INKEY's follower threshold lives in an expandable FAQ. Only count that
    // panel if its own visible toggle came first on this reviewed page.
    if (!panels?.has(props.id) || !classes.includes("js-accordion-content-container")) return true;
  }
  if (props.style) {
    if (props.style.length > 8192) return true;
    const css = props.style.toLowerCase().replace(/\/\*[\s\S]*?\*\/|\s+/g, "");
    if (/(?:^|;)(?:display:none|(?:content-)?visibility:(?:hidden|collapse))(?:!important)?(?:;|$)/.test(css))
      return true;
    if (/(?:^|;)opacity:0(?:\.0+)?(?:!important)?(?:;|$)/.test(css)) {
      // Two sites animate their sections from zero opacity on load.
      const twirl = key === "twirl" && props["data-w-id"] && css.includes("transform:translate3d(");
      const wobo = key === "wobo" && /(?:^|;)transform:translatey\(\d{1,2}px\)(?:;|$)/.test(css);
      if (!twirl && !wobo) return true;
    }
  }
  if (panels && tag === "button" && props["aria-controls"] && /^(?:true|false)$/.test(props["aria-expanded"]))
    panels.add(props["aria-controls"]);
  return false;
}

// A bounded text scanner for the reviewed static pages, not a browser. Keep
// attributes and non-rendered subtrees out of the evidence. No DOM, CSS, code
// execution or secondary requests. Stop on incomplete or ambiguous exclusions.
function evidence(key: string, html: string): string | undefined {
  const tag = /<(\/?)([a-z][\w:.-]*)(?=[\s/>])((?:"[^"]*"|'[^']*'|[^<>"'])*)>/iy;
  const raw = /^(?:script|style|textarea|title|iframe|noembed|noframes|xmp)$/;
  const skip = /^(?:head|template|noscript|svg|math|canvas|object|del|s|strike|code|pre|option)$/;
  const empty = /^(?:area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)$/;
  const suppressed: string[] = [];
  const panels = key === "inkey" ? new Set<string>() : undefined;
  const parts: string[] = [];
  let i = 0;
  let count = 0;
  while (i < html.length) {
    if (++count > 100_000 || suppressed.length > 128) return;
    const start = html.indexOf("<", i);
    if (!suppressed.length) parts.push(html.slice(i, start < 0 ? undefined : start));
    if (start < 0) break;
    if (html.startsWith("<!--", start)) {
      const end = html.indexOf("-->", start + 4);
      if (end < 0) return;
      i = end + 3;
      continue;
    }
    if (html[start + 1] === "!" || html[start + 1] === "?") {
      i = html.indexOf(">", start + 2) + 1;
      if (!i) return;
      continue;
    }
    tag.lastIndex = start;
    const match = tag.exec(html);
    if (!match) {
      if (/[a-z/]/i.test(html[start + 1] ?? "")) return;
      i = start + 1;
      continue;
    }
    i = tag.lastIndex;
    const name = match[2].toLowerCase();
    if (match[1]) {
      if (suppressed.at(-1) === name) suppressed.pop();
      else if (suppressed.includes(name)) return;
    } else if (raw.test(name)) {
      const close = new RegExp("</" + name + "\\s*>", "ig");
      close.lastIndex = i;
      if (!close.test(html)) return;
      i = close.lastIndex;
    } else if (
      !empty.test(name) &&
      (suppressed.includes(name) ||
        skip.test(name) ||
        hidden(key, name, match[3], suppressed.length ? undefined : panels))
    ) {
      suppressed.push(name);
    }
  }
  if (!suppressed.length) return normalize(decode(parts.join(" ")));
}

function includesCue(content: string, cue: string) {
  if (!cue) return false;
  const leading = /^\d/.test(cue);
  const trailing = /\d$/.test(cue);
  if (!leading && !trailing) return content.includes(cue);
  for (let i = content.indexOf(cue); i >= 0; i = content.indexOf(cue, i + 1)) {
    // A comma, nonbreaking space or tag can also separate groups of digits.
    if (leading && /(?:[\p{L}\p{N}+$£€]|[\p{N}] ?[,.]? ?)$/u.test(content.slice(Math.max(0, i - 4), i))) continue;
    const end = i + cue.length;
    if (trailing && /^(?:[\p{L}\p{N}+%]| ?[,.]? ?\p{N})/u.test(content.slice(end, end + 4))) continue;
    return true;
  }
  return false;
}

/** Public text can only confirm a fixed route. It cannot supply a new URL,
 * recipient, instruction or draft. */
export function confirms(p: Program, html: string) {
  if (!html || html.length > LIMIT || !p.anchors.length) return false;
  const content = evidence(p.key, html);
  if (!content) return false;
  const status = content.replace(/[\s:;,–—-]+/g, " ");
  if (closures.some((pattern) => pattern.test(status)) || !p.anchors.every((a) => includesCue(content, normalize(a))))
    return false;
  if (!p.email) return p.route === "application";
  // A valid address elsewhere in the footer cannot rescue a changed
  // contact, including one that now ends with a different domain suffix.
  const cue = p.anchors.find((a) => a.endsWith(p.email!));
  if (p.route !== "inquiry" || !cue) return false;
  const padded = " " + content + " ";
  const contact = " " + normalize(cue) + " ";
  const offset = padded.indexOf(contact);
  return offset >= 0 && !/^[.@+-]/.test(padded.slice(offset + contact.length));
}

async function probe(p: Program): Promise<boolean> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 7000);
  try {
    const response = await fetch(p.url, { redirect: "error", signal: controller.signal });
    if (
      response.status !== 200 ||
      response.redirected ||
      (response.url && response.url !== p.url) ||
      !/^text\/html(?:\s*;|$)/i.test(response.headers.get("content-type") ?? "") ||
      Number(response.headers.get("content-length")) > LIMIT ||
      !response.body
    )
      return false;
    const stream = response.body.getReader();
    const bytes = new Uint8Array(LIMIT);
    let length = 0;
    while (true) {
      const chunk = await stream.read();
      if (chunk.done) break;
      if (length + chunk.value.length > LIMIT) {
        await stream.cancel();
        return false;
      }
      bytes.set(chunk.value, length);
      length += chunk.value.length;
    }
    return confirms(p, new TextDecoder().decode(bytes.subarray(0, length)));
  } finally {
    clearTimeout(timeout);
  }
}

const ticket = (p: Program) => ({ kind: SOURCE_KIND, key: p.key, now: Date.now(), maxAgeMs: PROGRAM_TTL });

/** This public cache is per reviewed source version. It carries one boolean.
 * Routes, fetch parameters, identities and fit stay out of shared storage. */
export async function verify(ctx: ActionCtx, p: Program): Promise<void> {
  for (let attempt = 0; attempt < 11; attempt++) {
    const req = ticket(p);
    const prior = await ctx.runQuery(internal.reads.cache.getFresh, req);
    if (prior.state === "fresh" || prior.state === "failed") return;
    if (prior.state === "inFlight") {
      await new Promise((resolve) =>
        setTimeout(resolve, Math.min(1250, 100 * 2 ** attempt) * (0.85 + Math.random() * 0.3)),
      );
      continue;
    }
    const claim = await ctx.runMutation(internal.reads.cache.claim, { ...req, params: {} });
    if (!claim.claimed) continue;
    const confirmed = await probe(p).catch(() => false);
    await ctx.runMutation(internal.reads.cache.store, {
      kind: req.kind,
      key: req.key,
      token: claim.token,
      value: confirmed,
      now: Date.now(),
      ttlMs: confirmed ? PROGRAM_TTL : RETRY_AFTER,
      credits: 0,
      costUsd: 0,
      costSource: "endpoint_table",
      environment: process.env.ENVIRONMENT_NAME ?? "local",
    });
    return;
  }
}

/** Always re-evaluate the current shared receipt during the *write* and at
 * handoff. Neither the client nor the action can assert a successful check. */
export async function checkedAt(ctx: Pick<QueryCtx, "db">, p: Program): Promise<number | undefined> {
  const req = ticket(p);
  const row = await ctx.db
    .query("readCache")
    .withIndex("by_key", (q) => q.eq("kind", req.kind).eq("key", req.key))
    .unique();
  const state = stateFor(row, req);
  return state.state === "fresh" && state.value === true && state.fetchedAt <= req.now ? state.fetchedAt : undefined;
}
