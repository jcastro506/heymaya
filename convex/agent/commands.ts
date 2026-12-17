/**
 * Commands (plan §15.3): stop, resume, forget that, talk to a person, delete. Matched
 * by code in `inbound.ts`, executed here, never by a model. Every one is enforced by
 * the caller’s own records or answered directly. Contacting support stays up to them.
 */

import { v } from "convex/values";
import { internalAction } from "../_generated/server";
import { internalMutation } from "../lib/functions";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { deliverNow } from "../core/scheduler";
import { supportEmail } from "../../lib/appLink";
import { classifyInbound } from "./inbound";
import { forgetEvidence, normalizeMemory, recordVisible } from "./personalHistory";
import { Draft, Opportunity } from "../partnerships/contracts";
import { MISSION_CONTROL_TABS, type MissionControlTab } from "./missionControl";
import { pauseCreator, RESUME } from "../core/paused";

export const apply = internalMutation({
  args: {
    creatorId: v.id("creators"), sourceMessageId: v.optional(v.id("messages")),
    command: v.union(
      v.literal("stop"), v.literal("resume"), v.literal("forget"), v.literal("person"),
      v.literal("identity"), v.literal("dismiss"), v.literal("delete"), v.literal("mission_control"),
    ),
    topic: v.optional(v.string()),
  },
  handler: async (ctx, a): Promise<{ body: string; resumed?: boolean }> => {
    const c = (await ctx.db.get(a.creatorId)) as Doc<"creators"> | null;
    if (!c || c.plan.status==="deleting") return { body: "" };
    const now = Date.now();
    if (a.command === "dismiss") return { body: "Okay, I’ll leave it there." };
    if (a.command === "identity") return { body: "I’m Maya, an AI assistant for TikTok creators." };
    if (a.command === "person") {
      const source = a.sourceMessageId ? await ctx.db.get(a.sourceMessageId) : null;
      if (!source || source.creatorId !== c._id || source.direction !== "in" ||
          source.withdrawnAt !== undefined || source.memoryExcludedAt !== undefined ||
          (source.surface === "imessage" && (source.contactEpoch ?? 0) !== (c.contactEpoch ?? 0))) return { body: "" };
      const route = classifyInbound({ text: source.body, kind: source.kind ?? "inbound", handles: {} });
      if (route.route !== "command" || route.command !== "person") return { body: "" };
      const address = supportEmail();
      return { body: address
        ? `You can email Maya support at ${address}. I haven’t shared this chat with support.`
        : "I can’t transfer this chat. For help, reply privately to the person who invited you." };
    }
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
      const choose = { body: "Which memory do you mean? You can pick the exact one under You in the app." };
      let previousInput: Id<"messages"> | undefined;
      let domainRequest = !a.sourceMessageId;
      if (a.sourceMessageId) {
        const m = await ctx.db.get(a.sourceMessageId);
        if (!m || m.creatorId !== c._id || m.direction !== "in" || m.memoryExcludedAt !== undefined ||
            m.withdrawnAt !== undefined || (m.kind ?? "inbound") !== "inbound" ||
            (m.surface === "imessage" && (m.contactEpoch ?? 0) !== (c.contactEpoch ?? 0))) return { body: "" };
        const route = classifyInbound({ text: m.body, kind: "inbound", handles: {} });
        if (route.route !== "command" || route.command !== "forget" || route.topic !== a.topic) return { body: "" };
        await ctx.db.patch(m._id, { memoryExcludedAt: now });
        // "Forget about brands" might just end the discussion. Clearing every
        // preference and pending approval needs an explicit memory request.
        domainRequest = /^\s*forget\s+(?:everything\s+|what\s+i\s+(?:said|told|mentioned)\s+(?:to\s+)?you\s+)about\b/i.test(m.body);
        if (!a.topic) {
          // "Forget that" can refer to their last message. Never silently remove
          // an unrelated memory from an earlier conversation instead.
          const latest = await ctx.db.query("messages").withIndex("by_creator", q => q.eq("creatorId", c._id))
            .order("desc").take(20);
          const index = latest.findIndex(row => row._id === m._id);
          const previous = index < 0 ? null : latest.slice(index + 1).find(row => row.direction === "in");
          if (!previous || previous.surface !== m.surface || previous.memoryExcludedAt !== undefined ||
              previous.withdrawnAt !== undefined || (previous.kind ?? "inbound") !== "inbound" ||
              (previous.contactEpoch ?? 0) !== (m.contactEpoch ?? 0) || m.ts < previous.ts || m.ts - previous.ts > 10 * 60_000) return choose;
          previousInput = previous._id;
        }
      }
      const live = (c.notes ?? []).filter((n) => !n.tombstonedAt).sort((x, y) => y.at - x.at);
      // A topic has to identify one note. A short substring is not enough.
      if (a.topic) {
        // This is an explicit whole-domain request, not a fuzzy match for one ordinary note.
        // Partnership records can exist before the background note extractor has run.
        if (/^(?:(?:all )?my )?(?:partnerships?|brands?|brand deals?|sponsorships?)(?: and (?:partnerships?|brands?|brand deals?|sponsorships?))?$/i.test(a.topic.trim())) {
          if (!domainRequest) return { body: "To clear partnership preferences and cancel pending approvals, say “forget everything about partnerships”." };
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
        const phrase = normalizeMemory(a.topic).replace(/^(?:my|the|a|an) /, "").replace(/ please$/, "");
        if (phrase.length < 3 || /^(?:my|that|this|please|you|the|what|anything|everything)$/.test(phrase)) return choose;
        const hits = live.filter(n => (" " + normalizeMemory(n.text) + " ").includes(" " + phrase + " "));
        if (hits.length !== 1) return choose;
        await forgetEvidence(ctx, c, hits[0]);
        return { body: "I’ve removed that from memory." };
      }
      let last = live[0];
      const records = await ctx.db.query("personalRecords").withIndex("by_creator", (q) => q.eq("creatorId", c._id)).order("desc").take(30);
      for (const record of records) {
        if (record.kind !== "style" && (!last || record.at > last.at) && await recordVisible(ctx, record, c._id)) {
          last = { id: String(record._id), text: record.text, kind: "fact", at: record.at, sourceMessageId: record.sourceMessageIds[0] };
        }
      }
      if (previousInput && last?.sourceMessageId !== previousInput) return choose;
      if (!last) return { body: "nothing recent to forget. tell me what you mean and i'll drop it." };
      await forgetEvidence(ctx, c, last);
      return { body: "I’ve removed the last thing I saved about you." };
    }
    // delete: the nine-step procedure (§16.5) runs from Settings after a confirm; never from a text alone.
    return { body: "deleting everything is one tap in your Maya app, under You, so it can't happen by accident from a text." };
  },
});

/** Legacy route name. Give them the public contact option in this conversation.
 * Do not gather, forward or queue any transcript, handle, identifier or email. */
export const person = internalAction({
  args: { creatorId: v.id("creators"), messageId: v.id("messages") },
  handler: async (ctx, a): Promise<{ forwarded: boolean }> => {
    const { body } = await ctx.runMutation(internal.agent.commands.apply, {
      creatorId: a.creatorId, command: "person", sourceMessageId: a.messageId,
    });
    if (body) {
      await ctx.runMutation(internal.core.messages.send, {
        creatorId: a.creatorId, surface: "imessage", body, dedupeKey: `person:${a.messageId}`,
        proactive: false, kind: "reply", answering: a.messageId,
      });
      await deliverNow(ctx as never);
    }
    return { forwarded: false };
  },
});

export type CommandId = Id<"messages">;
