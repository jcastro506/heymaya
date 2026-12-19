import { describe, expect, it, vi } from "vitest";
import { v } from "convex/values";

// On a fresh worker the app can complete onboarding before a text loads
// moment.run. The reverse order is possible on the next worker.
describe("filming limits on a fresh worker", () => {
  it.each(["starter", "moment"])("loads %s first with complete shot validators", async (first) => {
    vi.resetModules();
    if (first === "starter") await import("../../convex/onboarding/starter");
    const { shootFields, briefFields } = await import("../../convex/agent/filmable");
    await import("../../convex/agent/moment");
    await import("../../convex/calendar/creatorBriefs");
    if (first === "moment") await import("../../convex/onboarding/starter");
    expect(v.object(shootFields).fields.camera.kind).toBe("union");
    expect(v.object(briefFields).fields.minutes.kind).toBe("union");
  });
});
