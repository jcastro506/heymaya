import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { messageGuide } from "../../../lib/appHandoff";
import { MISSION_CONTROL_TABS } from "../../../convex/agent/missionControl";

const signIn = readFileSync(new URL("../../sign-in/[[...sign-in]]/page.tsx", import.meta.url), "utf8");
const proxy = readFileSync(new URL("../../../proxy.ts", import.meta.url), "utf8");

// Sign-up, onboarding and the old web screens live in the iPhone app now (app spec §5, M3).
describe("the web hands people to the app", () => {
  it.each(MISSION_CONTROL_TABS)("gives old %s texts an in-app route if they open on the web", (tab) => {
    expect(messageGuide("/app/" + tab, new URLSearchParams())).toBe(tab);
  });

  it("keeps web sign-in only as plumbing (the calendar hand-off), landing on the app download", () => {
    expect(signIn).toContain('fallbackRedirectUrl="/join?where=signin"');
    expect(signIn).not.toContain("forceRedirectUrl");
    expect(proxy).toContain("auth.protect()");
  });
});
