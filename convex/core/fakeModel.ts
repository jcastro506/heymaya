/**
 * The fake model (plan §17.1 "integration on recorded fixtures"; §17.2 the simulated
 * week and fortnight). With MODEL_FAKE=1 every model call answers from here, by
 * purpose, deterministically and for free, so a whole day of the product (sample →
 * signal → gate → scout → idea → message → reaction → taste → review) runs inside
 * convex-test with assertions on rows. It never runs outside tests: callModel checks
 * the env, and the deploy guard refuses a deployment with MODEL_FAKE set.
 */

import type { OpenRouterMessage, OpenRouterResult } from "../integrations/openrouter/client";

function lastUser(messages: OpenRouterMessage[]): string {
  return [...messages].reverse().find((m) => m.role === "user")?.content ?? "";
}

function firstPostId(user: string): string | null {
  const m = user.match(/"postId":"([^"]+)"/);
  return m ? m[1] : null;
}

/** Deterministic answers per purpose. Numbers cited are pulled from the prompt so the eval's grounding check passes. */
export function fakeAnswer(purpose: string, messages: OpenRouterMessage[]): OpenRouterResult {
  const user = lastUser(messages);
  const ok = (content: string): OpenRouterResult => ({ ok: true, content, usage: { promptTokens: 100, completionTokens: 50, costUsd: 0 } });
  switch (purpose) {
    case "first_plan_ideas":
      return ok(JSON.stringify({ ideas: [
        { hook: "the shoe rack list, said to camera", why: "rhymes with your best post", evidencePostIds: [firstPostId(user) ?? "p1"] },
        { hook: "km vs miles, one continuous take", why: "your ambient clips held people", evidencePostIds: [] },
        { hook: "the mile-one face, five seconds", why: "thin history; close to what worked", evidencePostIds: [] },
      ] }));
    case "scout":
    case "scout_final": {
      const postId = firstPostId(user);
      if (!postId) return ok(JSON.stringify({ pick: null, rejected: [], forYou: null }));
      const ratio = user.match(/"ratio":([\d.]+)/)?.[1] ?? "2";
      return ok(JSON.stringify({ pick: { postId, notable: true, fit: "yes", fitWhy: "same format they already do", transfer: false, newForYou: false, features: { format: "talking-head", topics: ["running"], tone: "deadpan", lengthBucket: "15-30", sound: "none" }, message: `@runwithcarly is at ${ratio}× their normal with a list that cuts to an object on every point. you did the list twice this year and both beat your normal. your version: open on the shoe rack, under 30s. want the shot list?`, version: { hook: "the shoe rack list", onScreenText: "5 things", lengthSec: 25, sound: "", block: null } }, rejected: [] }));
    }
    case "frames_plan":
      return ok(JSON.stringify({ style: "morning light, a hallway, phone held at chest height", them: "grey hoodie and running shoes, seen from behind; the narrow hallway of their flat; the fluffy dog underfoot", intro: "rough sketch of what i mean, not a post:", frames: [
        { scene: "a shoe rack by the door, five pairs, camera low and close", onScreen: "5 things", caption: "open on the rack, not your face" },
        { scene: "a hand pulling one pair off the rack", onScreen: "1. the ones that lie", caption: "cut to the object on every point" },
        { scene: "the door open, the street beyond, feet mid-step", onScreen: "", caption: "out the door, end on the run" },
      ] }));
    case "morning":
    case "morning_rewrite":
      return ok("filming today at 5pm, the shoe rack list. and yesterday's block didn't happen, want it back?");
    case "saw_it":
    case "saw_it_rewrite":
      return ok("the cut to the shoe rack on the second point got me. that one's yours.");
    case "reengage":
    case "reengage_rewrite":
      return ok("got a new one for you: the shoe rack list, said to camera. want the shot list?");
    case "easy_out":
    case "easy_out_rewrite":
      return ok("still here. i'll stop texting so much. say pause and i'll go quiet, or send me anything and i'm right back.");
    case "scout_rewrite":
      return ok("shorter version of the same idea, with the link. want the shot list?");
    case "critic":
    case "critic_fallback":
      return ok(JSON.stringify({ pass: true, problems: [], note: "fine" }));
    case "check_in":
      return ok("oof. giving up on posting, or is it more of a rough patch generally? either's fine to say.");
    case "classify":
      // Test-only stand-in for the model's judgment (B4 care path tests).
      return ok(JSON.stringify({ intent: /don't see the point|not okay|want to disappear|not just posting/i.test(user) ? "distress" : /Their message: "?(i'm giving up|i'm done)[.!]*"?$/im.test(user) ? "check_in" : "text" }));
    case "converse":
    case "converse_rewrite":
    case "converse_fallback":
    case "converse_final":
      return ok("got it. one line back, nothing invented.");
    case "first_read":
    case "first_read_rewrite":
      return ok("hey. read your posts; the talking-head ones do best. first idea tomorrow.");
    case "deal_scout": {
      // Test-only stand-in: the first brand in the leads, as UGC.
      const brand = (user.split("Brands with money moving in their lane:")[1] ?? "").match(/^- ([^:\n]+):/m)?.[1];
      return ok(brand ? JSON.stringify({ stage: "small but engaged", picks: [{ brand, type: "ugc", why: "they pay creators in your lane" }], message: `brands that could pay you for content: ${brand}\n---\nwant me to look into them?` }) : JSON.stringify({ picks: [], message: "" }));
    }
    case "trend_judge": {
      // Test-only stand-in for her read of the trends: the first one is a hop-on, the rest are skips.
      const ids = [...user.matchAll(/- id: (\S+)/g)].map((m) => m[1]);
      return ok(JSON.stringify({ picks: ids.map((id, i) => (i === 0 ? { id, verdict: "hop_on", why: "your trail clips already move like this", hook: "the trail switchback, timed to the drop", onScreenText: "pov: mile 9", lengthSec: 12 } : { id, verdict: "skip", why: "", hook: "" })) }));
    }
    case "editor": {
      // Test-only stand-in for her pick: the first candidate, written when it needs text; "quiet" in the list means none.
      const id = user.match(/- id: (\S+)/)?.[1];
      if (!id || /QUIET_DAY/.test(user)) return ok(JSON.stringify({ pick: null, why: "nothing worth it", text: "" }));
      const needs = new RegExp(`id: ${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} · \\S+ · needs_text`).test(user);
      return ok(JSON.stringify({ pick: id, why: "the best one today", text: needs ? "someone in your comments asked where the rings are from\n---\nthat's a whole video honestly" : "" }));
    }
    case "routine":
      return ok(/nothing real|blows up/i.test(user) ? "SKIP" : "morning! three for today:\n---\nyour coffee walk, but judging everyone's shoes\n---\nthe jewelry stack that never comes off");
    case "taste_reply":
      return ok("warm");
    case "remember":
      return ok(JSON.stringify({ note: null, rule: null }));
    case "weekly_review":
    case "weekly_review_final":
      return ok(JSON.stringify({ message: "one post this week, at your normal. the list format is still your best. experiment: one post that opens on an object.", experimentVerdict: "none", experimentVerdictWhy: "", newExperiment: "one post that opens on an object, not your face", rungOverride: null }));
    case "opinion":
    case "opinion_retry":
    case "explain_post":
      return ok(JSON.stringify({ message: "i’d keep that opening and cut straight into the movement. the contrast is enough.", biggest: "keep the opening", second: "cut to motion", fine: "the premise", confidence: "solid", citations: [{ stat: "card.firstSecond", value: "Laces pulled tight" }], cannotKnow: "watch time" }));
    case "match_post":
      return ok(JSON.stringify({ ideaId: null, confidence: "no", why: "different premise" }));
    case "taste_profile":
      return ok("you take talking-heads and pass on skits.");
    case "learn_creator":
    case "learn_creator_retry":
    case "learn_creator_weekly":
    case "learn_creator_fallback":
      return ok("{}");
    default:
      return ok(JSON.stringify({ ok: true }));
  }
}

export function fakeModelEnabled(): boolean {
  return process.env.MODEL_FAKE === "1";
}
