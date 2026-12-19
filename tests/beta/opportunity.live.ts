/**
 * MAYA_QA_PUBLIC_OPPORTUNITY=official-pages-only node_modules/.bin/vitest run \
 *   --config tests/beta/live.config.ts tests/beta/opportunity.live.ts --minWorkers=1 --maxWorkers=1
 *
 * Only the two anonymous page GETs are real. Stop at the server permission
 * for a human-reviewed handoff. No reply transport, mail app or submission.
 */
import { convexTest } from "convex-test";
import { afterEach, expect, it, vi } from "vitest";
import { api, internal } from "../../convex/_generated/api";
import { changeProject } from "../../convex/core/projects";
import type { Change } from "../../convex/partnerships/pilotChat";
import { DAY, PROGRAM_TTL, SOURCE_KIND } from "../../convex/partnerships/programs";
import schema from "../../convex/schema";
import { modules } from "../_modules";
import { seedCreator } from "../lib/creatorRow";

const enabled = process.env.MAYA_QA_PUBLIC_OPPORTUNITY === "official-pages-only";
const coody = "https://coody.us/pages/collaboration";
const soona = "https://support.soona.co/welcome-to-soona-ugc-creator-guide";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it.skipIf(!enabled)("checks a published creator contact and reviews an unsent camping pitch", async () => {
  vi.stubEnv("PARTNERSHIP_TOPIC_SEARCH_ENABLED", "false");
  vi.stubEnv("PARTNERSHIP_EMAIL_SEND_ENABLED", "false");
  vi.stubEnv("MODEL_FAKE", "1");
  const get = globalThis.fetch;
  const remaining = new Set([coody, soona]);
  const observed = new Map<string, number | string>();
  let blocked = 0;
  vi.stubGlobal("fetch", async (url: unknown, init?: RequestInit) => {
    if (
      typeof url !== "string" || !remaining.has(url) || init?.redirect !== "error" ||
      !init.signal || Object.keys(init).some((key) => key !== "signal" && key !== "redirect")
    ) {
      blocked++;
      throw Error("Unexpected request blocked");
    }
    remaining.delete(url);
    try {
      const response = await get(url, { redirect: "error", credentials: "omit", signal: init.signal });
      observed.set(url, response.status);
      return response;
    } catch (error) {
      const cause = error instanceof Error ? error.cause as NodeJS.ErrnoException | undefined : undefined;
      observed.set(url, cause?.code ?? "fetch failed");
      throw error;
    }
  });

  const t = convexTest({ schema, modules, transactionLimits: true });
  const now = Date.now();
  const owner = await t.run((ctx) => seedCreator(ctx, "fictionalcamps", {
    beta: { slot: 1, joinedAt: now - DAY, adultConfirmedAt: now - DAY },
    plan: { status: "comped", tier: "partner", founding: false },
    laneConfirmedAt: now,
    niche: "Camping tips for first-time campers",
  }));
  const project = await t.run(async (ctx) => changeProject(
    ctx, (await ctx.db.get(owner))!, { title: "My tent setup before sunset", stage: "ready" }, "chat",
  ));
  expect(project.ok).toBe(true);
  const app = t.withIdentity({ subject: "u_fictionalcamps" });
  const view = async () => {
    const current = await app.query(api.ui.opportunities, {});
    if (!current || !("pilot" in current) || !current.pilot) throw Error("Missing pilot view");
    return current.pilot;
  };
  const update = async (change: Change) => app.mutation(api.partnerships.opportunities.update, {
    ...change, owner, revision: (await view()).revision,
  });
  const inbound = async (body: string) => {
    const { messageId } = await t.mutation(internal.core.messages.recordInbound, {
      creatorId: owner, surface: "imessage", body,
    });
    return t.mutation(internal.partnerships.opportunities.fromMessage, {
      creatorId: owner, messageId, burst: [messageId],
    });
  };

  expect(await view()).toMatchObject({ enabled: false, cards: [], topic: "outdoors" });
  expect(remaining.size).toBe(2);
  const check = await inbound("Find me outdoor brands");
  if (!check?.ticket) throw Error("Missing creator-initiated check");
  await t.action(internal.partnerships.opportunities.refresh, check.ticket);
  expect(blocked).toBe(0);
  expect(remaining.size).toBe(0);
  expect(Object.fromEntries(observed)).toEqual({ [coody]: 200, [soona]: 200 });
  const cards = (await view()).cards;
  expect(cards.find((c) => c.key === "coody")).toMatchObject({
    valid: true, route: "inquiry", kind: "Cold inquiry", source: "coody.us",
  });
  expect(cards.find((c) => c.key === "soona")).toMatchObject({ valid: true, route: "application" });
  expect((await update({ op: "draft", key: "soona" })).ok).toBe(false);
  const key = "coody";
  expect((await update({ op: "open", key })).url).toBe(coody);
  expect((await update({ op: "save", key })).ok).toBe(true);
  expect((await update({ op: "handoff", key })).ok).toBe(false);
  const requested = await inbound("Draft a pitch to Coody");
  const review = await update({ op: "draft", key });
  expect(review.ok).toBe(true);
  expect(review.draft).toMatchObject({
    email: "collaboration@coody.us",
    subject: expect.stringMatching(/Coody/i),
    body: expect.stringMatching(/commissioning paid vertical videos/i),
  });
  expect(review.draft).toEqual(requested?.reply.draft);
  expect(review.draft?.body).toContain("I’ve made a camping video.");
  expect(review.draft?.body).toContain("first-time campers arriving just before dark");
  expect(review.draft?.body).not.toMatch(/I can share|My tent setup|fictionalcamps|https?:|@|followers/i);
  expect(review.draft?.body).toMatch(/budget.*intended use.*paid ads/i);
  expect((await update({ op: "handoff", key })).draft).toEqual(review.draft);
  expect((await view()).history).toEqual([]);

  await t.run(async (ctx) => {
    const state = (await ctx.db.query("partnershipProfiles").unique())!.data.discovery;
    expect(state.cadence).toBe("off");
    expect(state.dueAt).toBeUndefined();
    expect(await ctx.db.system.query("_scheduled_functions").first()).toBeNull();
    expect(state.items).toContainEqual(expect.objectContaining({ key, handoffAt: expect.any(Number) }));
    expect(JSON.stringify(state)).not.toMatch(/sentAt|@coody|Hi Coody|fictionalcamps/);
    expect((await ctx.db.query("messages").collect()).every((m) => m.direction === "in")).toBe(true);
    for (const table of ["jobs", "partnershipDrafts", "partnershipMailboxes", "partnershipEvents", "costEvents"] as const)
      expect(await ctx.db.query(table).first()).toBeNull();
    const cache = await ctx.db.query("readCache").collect();
    expect(cache).toHaveLength(2);
    for (const row of cache)
      expect(row).toMatchObject({ kind: SOURCE_KIND, value: true, params: {}, credits: 0 });
  });
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.now() + PROGRAM_TTL + 1);
  expect((await update({ op: "handoff", key })).ok).toBe(false);
  expect(blocked).toBe(0);
});
