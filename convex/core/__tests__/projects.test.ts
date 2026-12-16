import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import schema from "../../schema";
import { api, internal } from "../../_generated/api";
import { modules } from "../../../tests/_modules";
import { seedCreator } from "../../../tests/lib/creatorRow";
import { mootReason } from "../../calendar/liveness";
import type { Id } from "../../_generated/dataModel";

async function people() {
  const t = convexTest(schema, modules);
  const creatorId = await t.run(ctx => seedCreator(ctx, "maker"));
  const other = await t.run(ctx => seedCreator(ctx, "other"));
  const a = t.withIdentity({ subject: "u_maker" });
  const b = t.withIdentity({ subject: "u_other" });
  const first = await a.mutation(api.ui.project, { title: "Desk on a budget", stage: "planned" });
  const ideaId = first.ideaId!;
  const { messageId } = await t.mutation(internal.core.messages.recordInbound, { creatorId, surface: "imessage", body: "filmed the desk, stuck on the edit" });
  return { t, creatorId, other, a, b, ideaId, sourceMessageId: messageId };
}

describe("work shared across the app, chat, calendar and idea inventory", () => {
  it("preserves one active project across a retry, chat edits and a flood of new finds", async () => {
    const { t, creatorId, a, ideaId, sourceMessageId } = await people();
    expect(await a.mutation(api.ui.project, { title: "desk on a budget", stage: "planned" })).toMatchObject({ ideaId, changed: false });
    const old = await a.query(api.ui.idea, { id: ideaId });
    const change = { creatorId, sourceMessageId, ideaId, stage: "editing", blocker: "clips" };
    expect(await t.mutation(internal.agent.ideaTools.project, change)).toMatchObject({ ok: true, changed: true });
    expect(await t.mutation(internal.agent.ideaTools.project, change)).toMatchObject({ ok: true, changed: false });
    expect((await a.mutation(api.ui.project, { ideaId, stage: "planned", revision: old?.project?.changedAt })).ok).toBe(false);
    await t.run(async ctx => {
      for (let i = 0; i < 125; i++) await ctx.db.insert("ideas", {
        creatorId, version: { hook: "New " + i }, evidenceLinks: [], fit: "yes", fitWhy: "test", messageText: "new",
        status: "sent", createdAt: Date.now() + i, produced: { skillVersion: "t", model: "t", thresholdsVersion: "t" },
      });
    });
    expect((await a.query(api.ui.ideas, {}))?.find(i => i.id === ideaId)?.project).toMatchObject({ stage: "editing", blocker: "clips", filmedAt: expect.any(Number) });
    const context = await t.query(internal.agent.context.gather, { creatorId });
    expect(context?.history).toContain("Desk on a budget");
    expect(context?.history).toContain('"stuckOn":"clips"');
    expect((await t.query(internal.agent.ideaTools.list, { creatorId, filter: "open", query: "" }))[0].id).toBe(ideaId);
    expect((await a.mutation(api.ui.project, { ideaId, stage: "ready" })).ok).toBe(true);
    const done = await a.query(api.ui.idea, { id: ideaId });
    expect(done?.project?.blocker).toBeUndefined();
    expect(done?.project?.readyAt).toBeDefined();
    expect((await t.mutation(internal.agent.ideaTools.project, change)).ok).toBe(false);
    expect((await a.mutation(api.taste.events.markPosted, { ideaId })).ok).toBe(true);
    expect((await a.query(api.ui.idea, { id: ideaId }))?.project).toBeNull();
    expect((await a.mutation(api.ui.project, { ideaId, stage: "editing" })).ok).toBe(false);
    expect((await t.mutation(internal.agent.ideaTools.status, { creatorId, ideaId, act: "pass" })).ok).toBe(false);
  });

  it("keeps someone else's work and messages out and bounds creation", async () => {
    const { t, creatorId, a, b, ideaId, other, sourceMessageId } = await people();
    expect(await b.query(api.ui.idea, { id: ideaId })).toBeNull();
    expect((await b.mutation(api.ui.project, { ideaId, stage: "filmed" })).ok).toBe(false);
    expect((await t.mutation(internal.agent.ideaTools.project, { ideaId, stage: "editing", creatorId: other, sourceMessageId })).ok).toBe(false);
    const foreign = await t.mutation(internal.core.messages.recordInbound, { creatorId: other, surface: "imessage", body: "filmed" });
    expect((await t.mutation(internal.agent.ideaTools.project, { ideaId, stage: "editing", creatorId, sourceMessageId: foreign.messageId })).ok).toBe(false);
    for (const title of ["", "<tag>", "x".repeat(5000), "test\n---\ninjected"]) expect((await a.mutation(api.ui.project, { title, stage: "planned" })).ok).toBe(false);
    for (const stage of ["gone", "posted", ""]) expect((await a.mutation(api.ui.project, { ideaId, stage })).ok).toBe(false);
    for (let i = 1; i <= 10; i++) expect((await a.mutation(api.ui.project, { title: "Video " + i, stage: "planned" })).ok).toBe(i < 10);
  });

  it("setting aside is reversible and does not teach dislike", async () => {
    const { t, a, ideaId, creatorId } = await people();
    await a.mutation(api.ui.project, { ideaId, stage: "parked" });
    expect((await t.query(internal.agent.context.gather, { creatorId }))?.history).not.toContain("Desk on a budget");
    expect(await t.run(ctx => ctx.db.query("tasteEvents").collect())).toHaveLength(0);
    await a.mutation(api.ui.project, { ideaId, stage: "filmed" });
    await t.mutation(internal.taste.events.expireIgnored, { now: Date.now() + 100 * 86_400_000 });
    expect((await a.query(api.ui.idea, { id: ideaId }))?.project?.stage).toBe("filmed");
    await a.mutation(api.ui.passIdea, { id: ideaId });
    expect(await t.run(ctx => ctx.db.query("tasteEvents").collect())).toHaveLength(1);
    await a.mutation(api.ui.restoreIdea, { id: ideaId });
    expect((await a.query(api.ui.idea, { id: ideaId }))?.project).toBeNull();
  });

  it("does not remind someone to film footage they already have", () => {
    const block = { _id: "b" as Id<"calendarBlocks">, ideaId: "i" as Id<"ideas">, start: 1, end: 2, status: "confirmed", kind: "film" } as const;
    expect(mootReason(block, [], { stage: "filmed" })).toBeTruthy();
    expect(mootReason({ ...block, kind: "edit" }, [], { stage: "filmed" })).toBeNull();
    expect(mootReason({ ...block, kind: "edit" }, [], { stage: "ready" })).toBeTruthy();
    expect(mootReason({ ...block, kind: "post" }, [], { stage: "parked" })).toBeTruthy();
  });
});
