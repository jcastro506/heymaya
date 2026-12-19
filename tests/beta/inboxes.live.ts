/**
 * MAYA_QA_PUBLIC_OPPORTUNITY=official-pages-only node_modules/.bin/vitest run \
 *   --config tests/beta/live.config.ts tests/beta/inboxes.live.ts --minWorkers=1 --maxWorkers=1
 *
 * Five fictional owners, four anonymous page GETs. Convex runs the scheduled
 * refresh and checks each editable pitch. No delivery runner or mail client.
 */
import { convexTest } from "convex-test";
import { afterEach, expect, it, vi } from "vitest";
import { api } from "../../convex/_generated/api";
import { changeProject } from "../../convex/core/projects";
import { DAY, PROGRAMS, SOURCE_KIND } from "../../convex/partnerships/programs";
import schema from "../../convex/schema";
import { modules } from "../_modules";
import { seedCreator } from "../lib/creatorRow";

const enabled = process.env.MAYA_QA_PUBLIC_OPPORTUNITY === "official-pages-only";
const cases = [
  {
    key: "nudi", topic: "food", niche: "Home coffee brewing", sample: "",
    url: "https://nudicoffee.com/pages/partnerships", email: "contact@nudicoffee.com",
    idea: /mug.*lid/i,
  },
  {
    key: "thryfty", topic: "fashion", niche: "Streetwear", sample: "Three thrifted outfits in navy",
    url: "https://www.thryftydetroit.com/pages/collab-with-us", email: "collabs@thryftydetroit.com",
    idea: /three necklines/i,
  },
  {
    key: "suncore", topic: "food", niche: "Weekend baking", sample: "My blueberry tart recipe",
    url: "https://www.suncorefoods.com/pages/collaborations", email: "connect@suncorefoods.com",
    idea: /three cupcakes/i,
  },
  {
    key: "kgn", topic: "fashion", niche: "Jewelry", sample: "Tiny copper earrings in window light",
    url: "https://kgnonlineshop.com/pages/collab-with-kgn", email: "contact@kgnonlineshop.com",
    idea: /earrings.*cotton.*denim.*knit/i,
  },
];

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it.skipIf(!enabled)("checks four real creator inboxes and reuses public proof across private app drafts", async () => {
  vi.stubEnv("PARTNERSHIP_TOPIC_SEARCH_ENABLED", "false");
  vi.stubEnv("PARTNERSHIP_EMAIL_SEND_ENABLED", "false");
  vi.stubEnv("MODEL_FAKE", "1");
  const get = globalThis.fetch;
  const remaining = new Set(cases.map((c) => c.url));
  const localOnly = new Set(PROGRAMS.filter((p) => p.route === "application").map((p) => p.url));
  const observed = new Map<string, number | string>();
  let blocked = 0;
  vi.stubGlobal("fetch", async (url: unknown, init?: RequestInit) => {
    if (typeof url !== "string" || init?.redirect !== "error" || !init.signal ||
        Object.keys(init).some((k) => k !== "signal" && k !== "redirect")) {
      blocked++;
      throw Error("Unexpected request blocked");
    }
    if (localOnly.has(url)) return new Response(null, { status: 503 });
    if (!remaining.delete(url)) {
      blocked++;
      throw Error("Unknown or duplicate URL blocked");
    }
    try {
      const response = await get(url, { credentials: "omit", redirect: "error", signal: init.signal });
      observed.set(url, response.status);
      return response;
    } catch (error) {
      const cause = error instanceof Error ? error.cause as NodeJS.ErrnoException | undefined : undefined;
      observed.set(url, cause?.code ?? "fetch failed");
      throw error;
    }
  });

  const t = convexTest({ schema, modules, transactionLimits: true });
  const creators = [...cases, { ...cases[0], sample: "My iced coffee pour at sunrise" }];
  let firstReceipt: number | undefined;
  for (const [i, c] of creators.entries()) {
    const name = "fictionalinbox" + i;
    const now = Date.now();
    const owner = await t.run((ctx) => seedCreator(ctx, name, {
      beta: { slot: i + 1, joinedAt: now - DAY, adultConfirmedAt: now - DAY },
      plan: { status: "comped", tier: "partner", founding: false },
      niche: c.niche, laneConfirmedAt: now,
    }));
    if (c.sample) {
      const project = await t.run(async (ctx) => changeProject(
        ctx, (await ctx.db.get(owner))!, { title: c.sample, stage: "ready" }, "chat",
      ));
      expect(project.ok).toBe(true);
    }
    const app = t.withIdentity({ subject: "u_" + name });
    const view = async () => {
      const current = await app.query(api.ui.opportunities, {});
      if (!current || !("pilot" in current) || !current.pilot) throw Error("Missing pilot view");
      return current.pilot;
    };
    const update = async (op: "checkV2" | "draft" | "handoff") =>
      app.mutation(api.partnerships.opportunities.update, {
        owner, op, revision: (await view()).revision,
        ...(op === "checkV2" ? { topic: c.topic } : { key: c.key }),
      });
    expect(await view()).toMatchObject({ enabled: false, cards: [], history: [] });
    // Fire only the zero-delay Convex refresh. Keep real network timeouts.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    expect((await update("checkV2")).ok).toBe(true);
    vi.advanceTimersByTime(1);
    vi.useRealTimers();
    await t.finishInProgressScheduledFunctions();
    expect(blocked).toBe(0);
    expect(observed.get(c.url), c.key).toBe(200);
    const { cards } = await view();
    expect(cards.map((card) => card.key)).toEqual([c.key]);
    expect(cards[0]).toMatchObject({ valid: true, route: "inquiry", state: "new", saved: false });
    expect(cards[0].fit).toMatch(c.sample ? /sample/i : /coffee as a focus/i);
    if (i === 0) firstReceipt = cards[0].checkedAt;
    if (i === cases.length) expect(cards[0].checkedAt).toBe(firstReceipt);
    expect((await update("handoff")).ok).toBe(false);
    const review = await update("draft");
    expect(review.ok).toBe(true);
    expect(review.draft).toMatchObject({
      email: c.email, subject: c.key === "kgn" ? "Collab" : expect.stringMatching(/\S/),
      body: expect.stringMatching(c.idea), tip: expect.stringMatching(/\S/),
    });
    expect(review.draft?.body).not.toMatch(/fictionalinbox|@|https?:|followers|\$\d/i);
    if (c.sample) expect(review.draft?.body).not.toContain(c.sample);
    const permission = await update("handoff");
    expect(permission.ok).toBe(true);
    expect(permission.draft).toEqual(review.draft);
    expect(await view()).toMatchObject({ cadence: "off", cards: [{ state: "handoff" }], history: [] });
  }

  expect(remaining.size).toBe(0);
  expect(blocked).toBe(0);
  await t.run(async (ctx) => {
    const proof = (await ctx.db.query("readCache").collect()).filter((r) => r.value === true);
    expect(proof.map((r) => r.key).sort()).toEqual(cases.map((c) => c.key).sort());
    for (const row of proof) {
      expect(row).toMatchObject({ kind: SOURCE_KIND, params: {}, credits: 0 });
      expect(row.creatorId).toBeUndefined();
    }
    const profiles = await ctx.db.query("partnershipProfiles").collect();
    expect(profiles).toHaveLength(creators.length);
    expect(JSON.stringify(profiles)).not.toMatch(/sentAt|repliedAt|fictionalinbox|@|https?:/i);
    const scheduled = await ctx.db.system.query("_scheduled_functions").collect();
    expect(scheduled).toHaveLength(creators.length);
    for (const task of scheduled)
      expect(task).toMatchObject({ name: "partnerships/opportunities:refresh", state: { kind: "success" } });
    for (const table of ["messages", "jobs", "partnershipDrafts", "partnershipMailboxes", "partnershipEvents", "costEvents"] as const)
      expect(await ctx.db.query(table).first()).toBeNull();
  });
});
