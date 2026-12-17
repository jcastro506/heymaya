/**
 * Commands (plan §15.3): stop, resume, forget that, talk to a person, delete. Matched
 * by code in `inbound.ts`, executed here, never by a model. Every one is enforced by
 * a row (plan status, a tombstone, a forwarded message), and answered in one line.
 */

import { v } from "convex/values";
import { internalAction } from "../_generated/server";
import { internalMutation } from "../lib/functions";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { deliverNow } from "../core/scheduler";
import { resolveTelegramBotIdentity, sendTelegramMessage } from "../integrations/telegram/client";
import { forgetEvidence, recordVisible } from "./personalHistory";
import { Draft, Opportunity } from "../partnerships/contracts";
import { MISSION_CONTROL_TABS, type MissionControlTab } from "./missionControl";
import { clip } from "../lib/clip";
import { pauseCreator, RESUME } from "../core/paused";

export const apply = internalMutation({
  args: { creatorId: v.id("creators"), sourceMessageId: v.optional(v.id("messages")), command: v.union(v.literal("stop"), v.literal("resume"), v.literal("forget"), v.literal("delete"), v.literal("mission_control")), topic: v.optional(v.string()) },
  handler: async (ctx, a): Promise<{ body: string; resumed?: boolean }> => {
    const c = (await ctx.db.get(a.creatorId)) as Doc<"creators"> | null;
    if (!c || c.plan.status==="deleting") return { body: "" };
    const now = Date.now();
    if (a.command === "mission_control") {
      const tab = MISSION_CONTROL_TABS.includes(a.topic as MissionControlTab) ? a.topic as MissionControlTab : "today";
      // The web dashboard is retired (2026-10-13): everything lives in their app now.

      return { body: `It's all in your Maya app${tab === "ideas" ? ", under Ideas" : tab === "today" ? ", on Today" : ""}.` };
    }
    // Their pause is its own field (core/paused): billing events can't undo it, and resume can't turn a
    // trial into "active". STOP is honored every time (it's the opt-out word); the reply says it like a
    // person and leaves the door open for what they may have meant.
    if (a.command === "stop") {
      await pauseCreator(ctx, c);
      return { body: "I’ll stop texting you first, including reminders. I’ll still answer your questions. Text resume to turn messages back on." };
    }
    if (a.command === "resume") {
      if (c.channel.optedOutAt !== undefined || a.sourceMessageId) {
        const msg = a.sourceMessageId ? await ctx.db.get(a.sourceMessageId) : null;
        if (msg?.creatorId===c._id && (msg.ts < Math.max(c.channel.optedOutAt??0,c.messagingPausedAt??0) ||
          (msg.surface==="imessage" && (msg.ts<(c.channel.pairedAt??0) || (msg.contactEpoch??0)!==(c.contactEpoch??0))))) {
          return {body:""};
        }
        if (!msg || msg.creatorId !== c._id || msg.direction !== "in" || msg.kind !== "inbound" ||
          msg.withdrawnAt || !RESUME.test(msg.body) ||
          (c.channel.optedOutAt !== undefined && (msg.surface !== "imessage" || (msg.contactEpoch ?? 0) !== (c.contactEpoch ?? 0)))) {
          return { body: "To turn texts back on, send RESUME from the phone you paired." };
        }
      }
      const wasPaused = c.messagingPausedAt !== undefined || c.channel.optedOutAt !== undefined;
      if (!wasPaused) return { body: "Your message settings are unchanged." };
      await ctx.db.patch(c._id, { messagingPausedAt: undefined, channel: { ...c.channel, optedOutAt: undefined }, updatedAt: now });
      return { body: "I’ll follow your saved texting preferences again.", resumed: true };
    }
    if (a.command === "forget") {
      if(a.sourceMessageId) {
        const m=await ctx.db.get(a.sourceMessageId);
        if(!m || m.creatorId!==c._id || m.direction!=="in" || m.memoryExcludedAt) return {body:""};
        await ctx.db.patch(m._id,{memoryExcludedAt:now});
      }
      const live = (c.notes ?? []).filter((n) => !n.tombstonedAt).sort((x, y) => y.at - x.at);
      // A named thing ("about my sister") forgets the newest note that carries those words; an empty match is said plainly, nothing else is touched.
      if (a.topic) {
        // This is an explicit whole-domain request, not a fuzzy match for one ordinary note.
        // Partnership records can exist before the background note extractor has run.
        if (/^(?:(?:all )?my )?(?:partnerships?|brands?|brand deals?|sponsorships?)(?: and (?:partnerships?|brands?|brand deals?|sponsorships?))?$/i.test(a.topic.trim())) {
          const relationships = await ctx.db.query("partnershipOpportunities").withIndex("by_creator", q => q.eq("creatorId", c._id)).collect();
          const sourceMessageIds = new Set<Id<"messages">>();
          const drafts = await ctx.db.query("partnershipDrafts").withIndex("by_creator", q => q.eq("creatorId", c._id)).collect();
          for (const row of drafts) {
            const draft = Draft.parse(row.data);
            if (draft.sourceMessageId) sourceMessageIds.add(draft.sourceMessageId as Id<"messages">);
          }
          const needles = ["partnership", "sponsorship", "brand deal"];
          for (const r of relationships) {
            const o = Opportunity.parse(r.data);
            needles.push(o.brand, r.brandDomain);
            for (const e of o.assessment.creatorEvidence) {
              if (e.kind === "message") sourceMessageIds.add(e.id as Id<"messages">);
              else if (e.kind === "personalRecord") {
                const record = await ctx.db.get(e.id as Id<"personalRecords">);
                if (record?.creatorId === c._id) for (const id of record.sourceMessageIds) sourceMessageIds.add(id);
              }
            }
          }
          await forgetEvidence(ctx, c, { id: "partnership-scope", text: "partnership", kind: "fact", at: now }, { sourceMessageIds, needles, allPartnerships: true });
          return { body: "i've cleared your partnership preferences and personal pitch details, paused partnerships, and canceled pending approvals. i'll keep the basic contact history so we don't accidentally pitch someone twice." };
        }
        const words = a.topic.toLowerCase().split(/[^a-z0-9']+/).filter((w) => w.length >= 3 && !["the", "that", "this", "about", "what", "told", "said", "you", "and", "for", "with", "thing"].includes(w));
        const hit = live.find((n) => words.some((w) => n.text.toLowerCase().includes(w)));
        if (!hit) return { body: "I couldn’t match that to a note. You can pick the exact memory under You in the app." };
        await forgetEvidence(ctx, c, hit);
        return { body: "I’ve removed that from memory." };
      }
      let last = live[0];
      const records = await ctx.db.query("personalRecords").withIndex("by_creator", (q) => q.eq("creatorId", c._id)).order("desc").take(30);
      for (const record of records) {
        if (record.kind !== "style" && (!last || record.at > last.at) && await recordVisible(ctx, record, c._id)) {
          last = { id: String(record._id), text: record.text, kind: "fact", at: record.at, sourceMessageId: record.sourceMessageIds[0] };
        }
      }
      if (!last) return { body: "nothing recent to forget. tell me what you mean and i'll drop it." };
      await forgetEvidence(ctx, c, last);
      return { body: "I’ve removed the last thing I saved about you." };
    }
    // delete: the nine-step procedure (§16.5) runs from Settings after a confirm; never from a text alone.
    return { body: "deleting everything is one tap in your Maya app, under You, so it can't happen by accident from a text." };
  },
});

/** "Talk to a person": the thread goes to the operator chat, and she says so. */
export const person = internalAction({
  args: { creatorId: v.id("creators"), messageId: v.id("messages") },
  handler: async (ctx, a): Promise<{ forwarded: boolean }> => {
    const g = await ctx.runQuery(internal.agent.context.gather, { creatorId: a.creatorId, messageId: a.messageId });
    if (!g) return { forwarded: false };
    const operator = process.env.TELEGRAM_OPERATOR_CHAT_ID;
    const identity = resolveTelegramBotIdentity();
    let forwarded = false;
    if (operator && identity) {
      const thread = g.recent.slice(-8).map((m) => `${m.direction === "in" ? "them" : "maya"}: ${clip(m.body, 300)}`).join("\n");
      const r = await sendTelegramMessage(identity, { chatId: operator, text: `👤 ${g.creator.handles.tiktok ? "@" + g.creator.handles.tiktok : g.creator.email} asked for a person (creator ${g.creator._id}).\n\n${thread}` }).catch(() => null);
      forwarded = Boolean(r && r.ok);
    }
    await ctx.runMutation(internal.core.messages.send, { creatorId: a.creatorId, surface: "telegram", body: forwarded ? "a person will reply here. i've sent them the thread." : "i've flagged this for a person; they'll reply here.", dedupeKey: `person:${a.messageId}`, proactive: false, kind: "reply" });
    await deliverNow(ctx as never);
    return { forwarded };
  },
});

export type CommandId = Id<"messages">;
