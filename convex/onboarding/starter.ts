/**
 * First shoot without a post history. The creator chooses something they can actually film.
 * No vendor calls, prior-post claims, or invented milestones.
 */
import { v } from "convex/values";
import { mutation } from "../lib/functions";
import { creatorForIdentity } from "../core/identity";
import { recordAction } from "../core/act";
import type { Doc } from "../_generated/dataModel";

export type Camera = "hands" | "voice" | "face";
export const camera = v.union(v.literal("hands"), v.literal("voice"), v.literal("face"));
export const minutes = v.union(v.literal(10), v.literal(30), v.literal(60));
const format = v.union(v.literal("change"), v.literal("routine"), v.literal("pick"));
export type Subject = "change" | "routine" | "pick";

export function cleanSubject(raw: string): string | null {
  const text = raw.trim().replace(/ +/g, " ");
  if (text.length < 2 || text.length > 65 || !/\p{L}/u.test(text) ||
    /[\p{Cc}\p{Cf}<>@{}]|https?:|www\.|\d{6}/iu.test(text)) return null;
  return text;
}

export function firstShoot(kind: Subject, subject: string, style: Camera) {
  const presentation = {
    hands: "Keep the camera on your hands or the objects. Put the opening line on screen. No talking needed.",
    voice: "Keep your face out of frame. Record the opening line over the clips afterward.",
    face: "Say the opening line to the camera once, then cut to what you’re showing.",
  }[style];
  const options = {
    change: {
      hook: "One thing I’d change about " + subject,
      shots: [
        "Show " + subject + " before you touch anything. Hold still for two seconds.",
        "Get close to the one detail you’re changing. Film the switch.",
        "Return to the first angle so the difference is easy to see.",
      ],
      why: "The same frame at the start and finish makes even a small change visible.",
    },
    routine: {
      hook: "The part of " + subject + " I’d never skip",
      shots: [
        "Start halfway through the step that matters most. Cut just before the result.",
        "Back up one step. Show what you do right before it in a single close-up.",
        "Finish the first shot. Add one short line about why you keep that step.",
      ],
      why: "One small habit gives people a reason to watch without filming your whole day.",
    },
    pick: {
      hook: "If I could keep just one of " + subject + "…",
      shots: [
        "Put two options side by side in the same light.",
        "Show the one difference that actually matters when you use them.",
        "Move your pick into the center. Give the deciding reason in a few words.",
      ],
      why: "Make a real choice on camera. The reveal answers the question in the first frame.",
    },
  }[kind];
  return { ...options, presentation, shotList: options.shots.join("\n") + "\n" + presentation };
}

export function firstTip(idea: Doc<"ideas">): string {
  const first = idea.shotList?.split("\n")[0];
  return first ? first + " I saved the other two shots in Today. You can send me a rough cut here." :
    "I saved your first idea in Today. Send me a rough cut here if you want a second opinion.";
}

export const create = mutation({
  args: { subject: v.string(), format, camera, minutes },
  returns: v.object({ ok: v.boolean(), error: v.optional(v.string()), ideaId: v.optional(v.id("ideas")) }),
  handler: async (ctx, a) => {
    const c = await creatorForIdentity(ctx);
    if (!c || !["trialing", "active", "comped"].includes(c.plan.status))
      return { ok: false, error: "Finish setting up access first." };
    if (c.starterIdea) return { ok: true, ideaId: c.starterIdea };
    const subject = cleanSubject(a.subject);
    if (!subject) return { ok: false, error: "Use a short description without links, handles or private details." };
    const plan = firstShoot(a.format, subject, a.camera);
    const now = Date.now();
    const ideaId = await ctx.db.insert("ideas", {
      creatorId: c._id, status: "hearted", fit: "yes", evidenceLinks: [], savedAt: now, seenAt: now,
      version: { from: "starter", hook: plan.hook, why: plan.why, onScreenText: a.camera === "hands" ? plan.hook : undefined, format: a.format },
      fitWhy: plan.why, shotList: plan.shotList, messageText: plan.presentation,
      effort: { camera: a.camera, minutes: 10, atHome: true },
      project: { stage: "planned", startedAt: now, changedAt: now },
      produced: { skillVersion: "first-shoot/1", model: "creator choice", thresholdsVersion: "n/a" },
      createdAt: now,
    });
    await ctx.db.patch(c._id, {
      starterIdea: ideaId, creativeChangedAt: now, creativePrefs: { minutes: a.minutes, camera: a.camera, updatedAt: now }, updatedAt: now,
    });
    await recordAction(ctx, { creatorId: c._id, kind: "idea.start", objectId: ideaId, summary: "chose a three-shot first video" });
    return { ok: true, ideaId };
  },
});
