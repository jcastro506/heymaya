import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { modules } from "../../tests/_modules";
import { api, internal } from "../_generated/api";
import { signature, type SiteProof } from "../../lib/siteProof";
import schema from "../schema";

const weekStart = Date.UTC(2026, 11, 14); // Monday midnight UTC
const minute = weekStart / 60000 + 22;
const WEEK = 7 * 86_400_000;
const key = "ab".repeat(32);
const harness = () => convexTest(schema, modules);
const list = (t: ReturnType<typeof harness>) => t.run((ctx) => ctx.db.query("syncState").collect());
async function signed(overrides: Partial<SiteProof> = {}, environment = "local") {
  const request: SiteProof = { event: "visit", minute, slot: 100, ...overrides };
  return { ...request, proof: await signature(key, environment, request) };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(minute * 60_000);
  vi.stubEnv("ENVIRONMENT_NAME", "local");
  vi.stubEnv("MAYA_SITE_METRICS_KEY", key);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("website action counters", () => {
  it("requires a deployment-bound signature and rejects changed events, unknown slots and expired times", async () => {
    const t = harness();
    const valid = await signed();
    for (const bad of [
      { ...valid, proof: "" },
      { ...valid, event: "install" as const },
      { ...valid, slot: 101 },
      await signed({}, "production"),
      await signed({ minute: minute - 2 }),
      await signed({ minute: minute + 1 }),
      await signed({ slot: -1 }),
      await signed({ slot: 8192 }),
      await signed({ slot: 1.5 }),
    ])
      expect(await t.mutation(api.siteUsage.count, bad)).toBe(false);
    vi.stubEnv("ENVIRONMENT_NAME", "development");
    expect(await t.mutation(api.siteUsage.count, valid)).toBe(false);
    vi.stubEnv("ENVIRONMENT_NAME", "local");
    vi.stubEnv("MAYA_SITE_METRICS_KEY", undefined);
    expect(await t.mutation(api.siteUsage.count, valid)).toBe(false);
    expect(await list(t)).toEqual([]);
  });
  it("only retains a weekly four-field total and a bounded bitset, even after repeated delivery", async () => {
    const t = harness();
    const request = await signed({ slot: 8191 });
    for (let i = 0; i < 10; i++) expect(await t.mutation(api.siteUsage.count, request)).toBe(true);
    expect(await t.mutation(api.siteUsage.count, await signed({ slot: 0, event: "install" }))).toBe(true);
    const rows = await list(t);
    expect(rows).toHaveLength(2);
    const retry = rows.find((r) => r.key.endsWith("retry:" + minute))!;
    expect(atob(retry.value)).toHaveLength(1024);
    const weekly = rows.find((r) => r.updatedAt === weekStart)!;
    expect(JSON.parse(weekly.value)).toEqual({ visit: 1, try_edit: 0, access: 0, install: 1 });
    expect(JSON.stringify(rows)).not.toContain(request.proof);
    expect(await t.run((ctx) => ctx.db.query("creators").collect())).toEqual([]);
    const jobs = await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect());
    expect(jobs.map((job) => job.scheduledTime).sort()).toEqual([(minute + 2) * 60000, weekStart + 5 * WEEK]);
    await t.mutation(internal.siteUsage.expire, { minute });
    expect(await list(t)).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(120_000);
    await t.finishInProgressScheduledFunctions();
    expect(await list(t)).toEqual([weekly]);
    expect(await t.mutation(api.siteUsage.count, request)).toBe(false);
    // The test scheduler uses setTimeout, whose 32-bit limit is shorter than
    // 35 days. Check the persisted job and exercise its boundary separately.
  });
  it("reports four completed UTC weeks, suppresses values below five and removes only expired weeks", async () => {
    const t = harness();
    for (let slot = 0; slot < 9; slot++) {
      const request = await signed({ slot, event: slot < 5 ? "try_edit" : "access" });
      await t.mutation(api.siteUsage.count, request);
    }
    const current = await t.query(internal.siteUsage.report, {});
    expect(current).toHaveLength(4);
    expect(current[0].weekOf).toBe("2026-12-07");
    vi.setSystemTime(weekStart + WEEK);
    const [week] = await t.query(internal.siteUsage.report, {});
    expect(week).toEqual({ weekOf: "2026-12-14", actions: { visit: null, try_edit: 5, access: null, install: null } });
    await t.mutation(api.siteUsage.count, await signed({ minute: (weekStart + WEEK) / 60000 }));
    const priorKey = "site-usage:v1:" + weekStart;
    const latestKey = "site-usage:v1:" + (weekStart + WEEK);
    vi.setSystemTime(weekStart + WEEK * 5 - 1);
    await t.mutation(internal.siteUsage.expire, { week: weekStart });
    expect((await list(t)).map((r) => r.key)).toContain(priorKey);
    vi.setSystemTime(weekStart + WEEK * 5);
    await t.mutation(internal.siteUsage.expire, { week: weekStart });
    expect((await list(t)).map((r) => r.key)).not.toContain(priorKey);
    expect((await list(t)).map((r) => r.key)).toContain(latestKey);
  });
});
