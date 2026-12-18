/**
 * First shoot without a post history. The creator chooses something they can actually film.
 * No profile or prior-post claims. Familiar subjects work offline.
 */
import { v } from "convex/values";
import { internalMutation, mutation } from "../lib/functions";
import { internalQuery, type MutationCtx, type QueryCtx, type ActionCtx } from "../_generated/server";
import { internal } from "../_generated/api";
import { pausedByThem } from "../core/paused";
import { burstOf } from "../core/burst";
import { direction, firstAnswer, firstSequence, FIRST_EXAMPLE, FIRST_INVITE, type StartingPoint } from "./firstText";
import { creatorForIdentity } from "../core/identity";
import { recordAction } from "../core/act";
import type { Doc, Id } from "../_generated/dataModel";

import { callModel } from "../core/llm";
import { REGISTRY } from "../agent/registry";
import { composeShots, offeredSubject, readProposal, shotRequest, type Offer } from "./subjectPlan";

export type Camera = "hands" | "voice" | "face";
export const camera = v.union(v.literal("hands"), v.literal("voice"), v.literal("face"));
export const minutes = v.union(v.literal(10), v.literal(30), v.literal(60));
const format = v.union(v.literal("change"), v.literal("routine"), v.literal("pick"));
export type Subject = "change" | "routine" | "pick";

export function cleanSubject(raw: string): string | null {
  const text = raw.trim().replace(/ +/g, " ");
  if (
    text.length < 2 ||
    text.length > 65 ||
    !/\p{L}/u.test(text) ||
    /[\p{Cc}\p{Cf}<>@{}]|https?:|www\.|\d{6}/iu.test(text)
  )
    return null;
  return text;
}

function presentationFor(style: Camera) {
  return {
    hands: "Keep the camera on your hands or the objects. Put the opening line on screen. No talking needed.",
    voice: "Keep your face out of frame. Record the opening line over the clips afterward.",
    face: "Say the opening line to the camera once, then cut to what you’re showing.",
  }[style];
}

export function firstShoot(kind: Subject, subject: string, style: Camera, chosen?: StartingPoint) {
  const presentation = presentationFor(style);
  const options = {
    change: {
      hook: "One thing I’d change about " + subject,
      shots: [
        "Show " + direction(subject) + " before you touch anything. Hold still for two seconds.",
        "Get close to the one detail you’re changing. Film the switch.",
        "Return to the first angle so the difference is easy to see.",
      ],
      why: "The same frame at the start and finish makes even a small change visible.",
    },
    routine: {
      hook: "The part of " + subject + " I’d never skip",
      shots: [
        "Film one step of " + direction(subject) + ". Cut just before the result.",
        "Back up one step. Show what you do right before it in a single close-up.",
        "Finish the first shot. Add one short line about why you keep that step.",
      ],
      why: "One small habit gives people a reason to watch without filming your whole day.",
    },
    pick: {
      hook: "If I could keep just one of " + subject + "…",
      shots: [
        "Put " + direction(subject) + " side by side in the same light.",
        "Show the one difference that actually matters when you use them.",
        "Move your pick into the center. Give the deciding reason in a few words.",
      ],
      why: "Make a real choice on camera. The reveal answers the question in the first frame.",
    },
  }[kind];
  const candidate = chosen ?? firstAnswer(subject);
  const plan =
    candidate && "scene" in candidate && candidate.format === kind && candidate.subject === subject.toLowerCase()
      ? firstSequence(candidate)
      : options;
  return {
    ...plan,
    presentation,
    shotList: plan.shots.join("\n") + "\n" + presentation,
  };
}

export function firstTip(idea: Doc<"ideas">): string {
  const first = idea.shotList?.split("\n")[0];
  return first
    ? first + " I saved the other two shots in Today. You can send me a rough cut here."
    : "I saved your first idea in Today. Send me a rough cut here if you want a second opinion.";
}

type Setup = {
  subject: string;
  format: Subject;
  camera: Camera;
  minutes: 10 | 30 | 60;
};

async function save(
  ctx: MutationCtx,
  c: Doc<"creators">,
  choice: Setup,
  plan: ReturnType<typeof firstShoot>,
  remember: boolean,
  written?: { atHome: boolean; minutes: number },
) {
  const now = Date.now();
  const ideaId = await ctx.db.insert("ideas", {
    creatorId: c._id,
    status: "hearted",
    fit: "yes",
    evidenceLinks: [],
    savedAt: now,
    seenAt: now,
    version: {
      from: "starter",
      hook: plan.hook,
      why: plan.why,
      onScreenText: choice.camera === "hands" ? plan.hook : undefined,
      format: choice.format,
    },
    fitWhy: plan.why,
    shotList: plan.shotList,
    messageText: plan.presentation,
    effort: {
      camera: choice.camera,
      minutes: written?.minutes ?? 10,
      atHome: written?.atHome ?? true,
    },
    project: { stage: "planned", startedAt: now, changedAt: now },
    produced: {
      skillVersion: written ? "first-shoot/3" : "first-shoot/2",
      model: written ? REGISTRY.writer.primary : "creator choice",
      thresholdsVersion: "n/a",
    },
    createdAt: now,
  });
  // The app explicitly asks for usual preferences. The phone answer describes
  // only this particular video, and never changes long-term preferences.
  await ctx.db.patch(c._id, {
    starterIdea: ideaId,
    creativeChangedAt: now,
    updatedAt: now,
    ...(remember
      ? {
          creativePrefs: {
            minutes: choice.minutes,
            camera: choice.camera,
            updatedAt: now,
          },
        }
      : {}),
  });
  await recordAction(ctx, {
    creatorId: c._id,
    kind: "idea.start",
    objectId: ideaId,
    summary: "chose a three-shot first video",
  });
  return ideaId;
}

export const create = mutation({
  args: { subject: v.string(), format, camera, minutes },
  returns: v.object({
    ok: v.boolean(),
    error: v.optional(v.string()),
    ideaId: v.optional(v.id("ideas")),
  }),
  handler: async (ctx, a) => {
    const c = await creatorForIdentity(ctx);
    if (!c || !["trialing", "active", "comped"].includes(c.plan.status))
      return { ok: false, error: "Finish setting up access first." };
    if (c.starterIdea) return { ok: true, ideaId: c.starterIdea };
    const subject = cleanSubject(a.subject);
    if (!subject)
      return {
        ok: false,
        error: "Use a short description without links, handles or private details.",
      };
    const plan = firstShoot(a.format, subject, a.camera);
    const ideaId = await save(ctx, c, { ...a, subject }, plan, true);
    return { ok: true, ideaId };
  },
});

const turn = { creatorId: v.id("creators"), messageId: v.id("messages") };
type Turn = { creatorId: Id<"creators">; messageId: Id<"messages"> };
type Request = Offer & { key: string };

/** Both reads use the same conditions. A saved idea or a revoked pairing
 * while the writer is working invalidates its answer. */
async function opening(ctx: QueryCtx, a: Turn) {
  const c = await ctx.db.get(a.creatorId);
  if (
    !c?.beta ||
    !c.channel.paired ||
    c.channel.kind !== "imessage" ||
    c.handles.tiktok ||
    !["active", "trialing", "comped"].includes(c.plan.status)
  )
    return null;
  const replyKey = `first-shot:${a.messageId}`;
  if (
    await ctx.db
      .query("messages")
      .withIndex("by_creator_and_dedupe", (q) => q.eq("creatorId", a.creatorId).eq("dedupeKey", replyKey))
      .first()
  )
    return "duplicate" as const;
  if (c.starterIdea || c.channel.optedOutAt !== undefined || pausedByThem(c)) return null;
  const rows = (
    await ctx.db
      .query("messages")
      .withIndex("by_creator_and_ts", (q) => q.eq("creatorId", c._id))
      .order("desc")
      .take(12)
  ).reverse();
  const prior = rows.filter((m) => m.direction === "out" && !m.withdrawnAt).at(-1);
  const last = rows.at(-1);
  if (
    !prior ||
    !last ||
    last._id !== a.messageId ||
    prior.memoryExcludedAt ||
    prior.failedReceiptAt ||
    !prior.deliveredAt ||
    prior.surface !== "imessage" ||
    (prior.contactEpoch ?? 0) !== (c.contactEpoch ?? 0) ||
    last._creationTime < prior._creationTime ||
    Date.now() - prior._creationTime > 24 * 60 * 60_000
  )
    return null;
  const initial = prior.kind === "hello" && prior.dedupeKey === `hello:${c._id}` && prior.body === FIRST_INVITE;
  const example = prior.dedupeKey?.startsWith("first-shot:") && prior.body === FIRST_EXAMPLE;
  if (!initial && !example) return null;
  const incoming = burstOf(rows, last._id);
  if (
    !incoming.length ||
    incoming.length > 3 ||
    incoming.at(-1)?._id !== last._id ||
    incoming.some(
      (m) =>
        m.kind !== "inbound" ||
        m.surface !== "imessage" ||
        m.direction !== "in" ||
        m.fileId ||
        m.fileMime ||
        m.draftIncomingUntil ||
        m.draftIssue ||
        m.withdrawnAt ||
        m.memoryExcludedAt ||
        (m.contactEpoch ?? 0) !== (c.contactEpoch ?? 0),
    )
  )
    return null;
  if (
    await ctx.db
      .query("ideas")
      .withIndex("by_creator_status", (q) => q.eq("creatorId", c._id).eq("status", "hearted"))
      .first()
  )
    return null;

  const body = incoming.map((m) => m.body).join("\n");
  const key = [prior._id, ...incoming.map((m) => m._id)].join(":");
  return { c, example, body, replyKey, key };
}

async function freeChoice(ctx: QueryCtx, c: Doc<"creators">, body: string, key: string): Promise<Request | null> {
  const offer = offeredSubject(body);
  if (!offer || c.creativePrefs) return null;
  // Keep personalized constraints on the regular path where they are available.
  const rule = await ctx.db
    .query("directives")
    .withIndex("by_creator_and_active", (q) => q.eq("creatorId", c._id).eq("active", true))
    .first();
  if (rule) return null;
  return { ...offer, key };
}

export const requestedShot = internalQuery({
  args: turn,
  handler: async (ctx, a): Promise<Request | null> => {
    const current = await opening(ctx, a);
    if (!current || current === "duplicate") return null;
    return freeChoice(ctx, current.c, current.body, current.key);
  },
});

/** One new invocation at most per attempt. No history, profiles, account or
 * message identifiers are put into model input. Never publish raw output. */
export async function tryOpening(ctx: ActionCtx, a: Turn, words: string): Promise<boolean> {
  if (!offeredSubject(words)) return ctx.runMutation(internal.onboarding.starter.fromText, a);
  const request: Request | null = await ctx.runQuery(internal.onboarding.starter.requestedShot, a);
  if (!request) return ctx.runMutation(internal.onboarding.starter.fromText, a);
  const response = await callModel(ctx, {
    creatorId: a.creatorId,
    purpose: "first_shot",
    model: REGISTRY.writer.primary,
    ...shotRequest(request),
    apiKey: process.env.OPENROUTER_API_KEY ?? "",
  });
  const proposed = response.ok ? readProposal(response.content, request.subject) : null;
  return ctx.runMutation(internal.onboarding.starter.fromText, {
    ...a,
    request,
    proposal: JSON.stringify(proposed),
  });
}

/** Admit the reply and the project together. A stale model response must
 * neither save work nor fall through into a second unsolicited answer. */
export const fromText = internalMutation({
  args: {
    ...turn,
    request: v.optional(
      v.object({
        subject: v.string(),
        camera,
        minutes: v.number(),
        key: v.string(),
      }),
    ),
    proposal: v.optional(v.string()),
  },
  returns: v.boolean(),
  handler: async (ctx, a): Promise<boolean> => {
    const current = await opening(ctx, a);
    if (!current || current === "duplicate") return current === "duplicate" || !!a.request;
    const { c, body: raw, example, replyKey, key } = current;
    let choice: ReturnType<typeof firstAnswer> | Omit<StartingPoint, "scene"> = firstAnswer(raw);
    if (example && choice && "text" in choice && choice.text === FIRST_EXAMPLE) return false;
    let plan = choice && "scene" in choice ? firstShoot(choice.format, choice.subject, choice.camera, choice) : null;
    let written: { atHome: boolean; minutes: number } | undefined;
    if (a.request) {
      const fresh = await freeChoice(ctx, c, raw, key);
      if (
        !fresh ||
        fresh.key !== a.request.key ||
        fresh.camera !== a.request.camera ||
        fresh.minutes !== a.request.minutes ||
        fresh.subject !== a.request.subject
      )
        return true;
      const draft = readProposal(a.proposal ?? "", fresh.subject);
      if (!draft) return false;
      const { shots, why } = composeShots(draft);
      const presentation = presentationFor(fresh.camera);
      plan = {
        shots,
        hook: draft.hook,
        why,
        presentation,
        shotList: [...shots, presentation].join("\n"),
      };
      choice = {
        subject: fresh.subject,
        camera: fresh.camera,
        format: "routine",
      };
      written = { atHome: draft.atHome, minutes: fresh.minutes };
    }
    if (!choice) return false;
    const body =
      "text" in choice
        ? choice.text
        : plan!.shots[0] +
          (choice.camera === "voice"
            ? " Add the voiceover after."
            : choice.camera === "face"
              ? " Say the opener to camera."
              : "") +
          " I saved all three shots in Today.";
    const result = await ctx.runMutation(internal.core.messages.send, {
      creatorId: c._id,
      surface: "imessage",
      kind: "reply",
      proactive: false,
      answering: a.messageId,
      body,
      dedupeKey: replyKey,
    });
    if (result.sent && plan && choice && "subject" in choice) {
      await save(ctx, c, { ...choice, minutes: 10 }, plan, false, written);
    }
    return true;
  },
});
