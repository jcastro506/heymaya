import { convexTest } from "convex-test";
import { describe, expect, it, vi } from "vitest";
import { modules } from "../../../tests/_modules";
import { seedCreator } from "../../../tests/lib/creatorRow";
import { internal } from "../../_generated/api";
import type { ActionCtx } from "../../_generated/server";
import { converseSkillFor } from "../../agent/converse";
import { DEFAULT_BUDGET, runTool, TOOLS } from "../../agent/tools";
import schema from "../../schema";
import { availabilitySection, bestHoursLine, freeWindows } from "../availability";
import { atLocalHour } from "../postTime";

const TZ = "America/New_York";
const MON_10AM = atLocalHour(Date.UTC(2026, 8, 7, 12, 0), 10, TZ);
const MON_8PM = atLocalHour(Date.UTC(2026, 8, 7, 12, 0), 20, TZ);

describe("her calendar sense (2026-09-07: next open slot on a monday was thursday)", () => {
  it("today counts: at 10am the first window is today at their usual hour, then tomorrow", () => {
    const w = freeWindows({ now: MON_10AM, timeZone: TZ, busy: [], filmHour: 17 });
    expect(w[0].label).toBe("today 5 pm");
    expect(w[0].why).toBe("your usual filming hour"); // filmHour given
    expect(w[1].label).toBe("tomorrow 5 pm");
    expect(w.length).toBe(4);
  });

  it("after the cutoff today is skipped; a busy usual hour moves to the nearest free slot; quiet hours are never offered", () => {
    const w = freeWindows({ now: MON_8PM, timeZone: TZ, busy: [], filmHour: 17 });
    expect(w[0].label).toBe("tomorrow 5 pm");
    const tue5 = atLocalHour(MON_10AM + 86_400_000, 17, TZ);
    const busy = freeWindows({ now: MON_10AM, timeZone: TZ, busy: [{ start: tue5, end: tue5 + 3_600_000 }], filmHour: 17 });
    expect(busy[1].label).not.toBe("tomorrow 5 pm");
    expect(busy[1].why).toMatch(/closest option to your usual/);
    const late = freeWindows({ now: MON_10AM, timeZone: TZ, busy: [], filmHour: 23, quiet: { start: "22:00", end: "07:00" } });
    expect(late.every((x) => !/1[01] pm|12 am/.test(x.label))).toBe(true);
  });

  it("best hours come from their numbers, or say they are a default", () => {
    expect(bestHoursLine({ hours: [], confidence: "none", defaultHour: 20 }, TZ)).toMatch(/default/);
    expect(bestHoursLine({ hours: [{ hour: 20, n: 3, medianMultiple: 1.8 }, { hour: 12, n: 2, medianMultiple: 1.1 }], confidence: "thin", defaultHour: 20 }, TZ)).toBe("8 pm (3 posts) and 12 pm (2 posts) from their own posts (thin read)");
    const section = availabilitySection(freeWindows({ now: MON_10AM, timeZone: TZ, busy: [], filmHour: 17 }), "8 pm (3 posts) from their own posts (thin read)");
    expect(section).toMatch(/FIRST suggestion/);
    expect(section).toMatch(/- today 5 pm/);
  });

  it("a pilot without a calendar gets the 6 pm suggestion without any promise of availability", async () => {
    const now = Date.UTC(2026, 11, 18, 22, 15); // 5:15 pm Eastern
    vi.useFakeTimers({ now, toFake: ["Date"] });
    try {
      const t = convexTest(schema, modules);
      const creatorId = await t.run(ctx => seedCreator(ctx, "film", {
        timezone: TZ, beta: { slot: 1, joinedAt: now, adultConfirmedAt: now },
      }));
      const gathered = await t.query(internal.agent.context.gather, { creatorId });
      const ctx = { runQuery: t.query.bind(t) } as ActionCtx;
      const result = await runTool(ctx, creatorId, { name: "calendar_free", args: { why: "timing" } }, DEFAULT_BUDGET(), []);
      for (const evidence of [gathered?.personal, result]) {
        expect(evidence).toContain("today 6 pm");
        expect(evidence).toContain("if that works for you");
        expect(evidence).not.toMatch(/their free filming windows|next free hour|nothing free/i);
      }
      expect(TOOLS.find(t => t.function.name === "calendar_free")?.function.description).toMatch(/suggestions/i);
      expect(converseSkillFor(false, true)).toContain("Never claim they have an open slot");
    } finally {
      vi.useRealTimers();
    }
  });

  it("an empty list doesn't imply the creator is busy", () => {
    const section = availabilitySection([], "no posting-hour data yet");
    expect(section).toContain("ask what time works");
    expect(section).not.toMatch(/nothing free|FIRST suggestion/);
  });
});
