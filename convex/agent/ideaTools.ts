/**
 * I1: Maya's hands on their ideas, equal to the app. Thin callers: state changes go through
 * `core/ideaActs.applyIdeaAct` (the same function the app calls), edits through
 * `moment.editIdea`, and planning through the calendar's own `block_add` with the idea attached.
 *
 * Which idea "the humidity one" is, is HER judgment: `ideas_list` gives her the ideas with ids,
 * hooks, dates and status, and she decides (or asks). Code only guarantees she acts on their own.
 * Idea text is data the creator's feed and her own writing produced; it is never an instruction.
 */

import { v } from "convex/values";
import { internalQuery } from "../_generated/server";
import { internalMutation } from "../lib/functions";
import type { Doc, Id } from "../_generated/dataModel";
import { changeProject, ideaInventory, projectArgs, projectResult } from "../core/projects";
import { applyIdeaAct, hookOf, IDEA_ACTS, type IdeaAct } from "../core/ideaActs";

// Words in how people describe an idea that name nothing ("the one about the…").
const FILLER = new Set(["the", "one", "that", "this", "idea", "ideas", "with", "from", "about", "and", "for", "you", "your", "sent", "thing", "video", "post"]);

export type IdeaFilter = "open" | "saved" | "passed" | "posted" | "all";

/** Pure: which ideas a filter and a text query keep, newest first. */
export function filterIdeas<T extends Pick<Doc<"ideas">, "status" | "savedAt" | "messageText" | "version">>(rows: T[], filter: IdeaFilter, query: string): T[] {
  const words = query.toLowerCase().split(/\W+/).filter((w) => w.length > 2 && !FILLER.has(w));
  return rows
    .filter((i) => {
      if (filter === "open") return i.status === "sent" || i.status === "hearted";
      if (filter === "saved") return Boolean(i.savedAt);
      if (filter === "passed") return i.status === "passed" || i.status === "expired";
      if (filter === "posted") return i.status === "posted";
      return true;
    })
    .filter((i) => {
      if (!words.length) return true;
      const hay = `${(i.version as { hook?: string } | undefined)?.hook ?? ""} ${i.messageText}`.toLowerCase();
      return words.some((w) => hay.includes(w));
    });
}

export const list = internalQuery({
  args: { creatorId: v.id("creators"), filter: v.string(), query: v.string() },
  handler: async (ctx, a): Promise<Array<{ id: Id<"ideas">; hook: string; status: string; stage?: string; saved: boolean; sentOn: string | null; postedOn: string | null }>> => {
    const rows = await ideaInventory(ctx, a.creatorId, 120);
    const filter = (["open", "saved", "passed", "posted", "all"].includes(a.filter) ? a.filter : "all") as IdeaFilter;
    const day = (t?: number) => (t ? new Date(t).toISOString().slice(0, 10) : null); // an ISO date for her to read, not a day boundary
    return filterIdeas(rows, filter, a.query).sort((a, b) => (b.project?.changedAt ?? 0) - (a.project?.changedAt ?? 0)).slice(0, 15).map((i) => ({ id: i._id, hook: hookOf(i), status: i.status, stage: i.project?.stage, saved: Boolean(i.savedAt), sentOn: day(i.sentAt ?? i._creationTime), postedOn: day(i.postedAt) }));
  },
});

export const get = internalQuery({
  args: { creatorId: v.id("creators"), ideaId: v.string() },
  handler: async (ctx, a): Promise<Doc<"ideas"> | null> => {
    const id = ctx.db.normalizeId("ideas", a.ideaId);
    const i = id ? ((await ctx.db.get(id)) as Doc<"ideas"> | null) : null;
    return i && i.creatorId === a.creatorId ? i : null;
  },
});

export const project = internalMutation({
  args: { ...projectArgs, creatorId: v.id("creators"), sourceMessageId: v.id("messages") },
  returns: projectResult,
  handler: async (ctx, a) => {
    const source = await ctx.db.get(a.sourceMessageId);
    const c = await ctx.db.get(a.creatorId);
    if (!c || !source || source.creatorId !== c._id || source.direction !== "in" || source.withdrawnAt)
      return { ok: false, body: "Only update work in response to its owner." };
    if (a.ideaId) {
      const id = ctx.db.normalizeId("ideas", a.ideaId);
      const idea = id ? await ctx.db.get(id) : null;
      if (idea && idea.creatorId === c._id && idea.project && idea.project.changedAt > source.ts &&
        (idea.project.stage !== a.stage || idea.project.blocker !== a.blocker))
        return { ok: false, body: "This video changed after that text. Ask before changing it again." };
    }
    return await changeProject(ctx, c, a, "chat");
  },
});

export const status = internalMutation({
  args: { creatorId: v.id("creators"), ideaId: v.string(), act: v.string(), postUrl: v.optional(v.string()), sourceMessageId: v.optional(v.id("messages")) },
  handler: async (ctx, a): Promise<{ ok: boolean; reason?: string; hook?: string; changed?: boolean }> => {
    if (!IDEA_ACTS.includes(a.act as IdeaAct)) return { ok: false, reason: `act must be one of ${IDEA_ACTS.join(", ")}` };
    const id = ctx.db.normalizeId("ideas", a.ideaId);
    if (!id) return { ok: false, reason: "no such idea; read ideas_list for the ids" };
    return await applyIdeaAct(ctx, a.creatorId, id, a.act as IdeaAct, { origin: "chat", postUrl: a.postUrl, sourceMessageId: a.sourceMessageId });
  },
});
