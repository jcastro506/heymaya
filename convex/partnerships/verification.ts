import type { ActionCtx, QueryCtx } from "../_generated/server";
import { internal } from "../_generated/api";
import { stateFor } from "../reads/cache";
import { PROGRAM_TTL, RETRY_AFTER, SOURCE_KIND, type Program } from "./programs";

const LIMIT = 2_000_000;
const closed =
  /\b(?:(?:not|no longer)(?: currently| actively| presently| now| yet)? (?:accepting|taking|seeking|open|looking)|(?:applications?|proposals?|submissions?|program|intake|requests?)(?: are| is| have| has)?(?: now| currently| temporarily| been)? (?:closed|ended|paused|suspended|on hold|full)|join (?:our|the) waitlist|until further notice)\b/i;
const normalize = (s: string) => s.normalize("NFC").toLowerCase().replace(/\s+/g, " ").trim();

/** The network provides evidence of a reviewed route, never instructions, a
 * recipient or a draft. A missing cue or a closure anywhere vetoes the page. */
export function confirms(p: Program, html: string) {
  if (!html || html.length > LIMIT) return false;
  const content = normalize(
    html
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/<(script|style|template|noscript|svg|head)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/&(?:nbsp|#160|#xA0);/gi, " ")
      .replace(/&(?:apos|rsquo|#39|#x27|#8217);/gi, "'")
      .replace(/&(?:commat|#64|#x40);/gi, "@"),
  );
  if (closed.test(content) || !p.anchors.every((a) => content.includes(normalize(a)))) return false;
  if (!p.email) return p.route === "application";
  // A valid address elsewhere in the footer cannot rescue a changed
  // contact, including one that now ends with a different domain suffix.
  const cue = p.anchors.find((a) => a.endsWith(p.email!));
  return p.route === "inquiry" && !!cue && (" " + content + " ").includes(" " + normalize(cue) + " ");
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
      await new Promise((resolve) => setTimeout(resolve, Math.min(1250, 100 * 2 ** attempt) * (0.85 + Math.random() * 0.3)));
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
