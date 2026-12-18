import { describe, expect, it } from "vitest";
import { ADDITIONAL_FITS as fits, ADDITIONAL_PROGRAMS as programs } from "../reviewedRoutes";
import { confirms } from "../verification";

// Offline evidence only. The separate read-only source review is recorded in docs/beta/ROUTES.md.
const page = (cues: string[]) => "<body><p>" + cues.join("</p><p>") + "</p></body>";
const entry = (key: string) => programs.find((p) => p.key === key)!;
const keysWhere = (flag: "feeBased" | "acceptsSamples") =>
  programs
    .filter((p) => fits[p.key][flag])
    .map((p) => p.key)
    .sort();

describe("reviewed creator routes", () => {
  it("keeps a unique, explicit fit for each reviewed source", () => {
    expect(programs.map((p) => p.key).sort()).toEqual(Object.keys(fits).sort());
    expect(new Set(programs.map((p) => p.url)).size).toBe(programs.length);
    expect(new Set(programs.map((p) => p.brand)).size).toBe(programs.length);
    expect(entry("wobo").url).toBe("https://www.wobo.ai/creators/");
    expect(entry("pepper").url).toBe("https://partner.peppertheapp.com/");
  });

  it("separates video fees from commission, optional ad bonuses and points", () => {
    expect(keysWhere("feeBased")).toEqual(["campspot", "cogni", "flipify", "tuxedo", "twirl", "wobo"]);
    expect(keysWhere("acceptsSamples")).toEqual(["twirl", "wobo"]);
    expect(entry("tuxedo").verified).toMatch(/Track B/);
    expect(entry("varlo").missing).toMatch(/selected for ads/);
    expect(entry("inkey")).toMatchObject({ type: "gifting", needsFollowers: 500 });
    expect(entry("inkey").missing).toMatch(/no commission/i);
    expect(entry("pepper").missing).toMatch(/shipping address/i);
    expect(entry("flipify").verified).toMatch(/own account/);
  });

  it("keeps high commitment and privacy constraints visible", () => {
    expect(fits.campspot.subjects).toEqual(["campspot"]);
    expect(entry("campspot").verified).toMatch(/past Campspot booking/);
    expect(entry("campspot").missing).toMatch(/public TikTok or Instagram/);
    expect(entry("cogni").missing).toContain("5–7 videos a week");
    expect(entry("twirl").missing).toMatch(/usage rights/);
    expect(entry("wobo").next).toMatch(/two on-camera samples/);
    expect(entry("tuxedo").missing).toMatch(/measurements/);
  });

  for (const program of programs) {
    describe(program.key, () => {
      const { anchors, key, url, verified, missing, next } = program;
      const fit = fits[key];
      it("links to a fixed public page without contact or user data", () => {
        const parsed = new URL(url);
        expect(url).toBe("https://" + parsed.hostname + parsed.pathname);
        expect(program.route).toBe("application");
        for (const field of ["email", "draft", "subject"]) expect(program).not.toHaveProperty(field);
        expect(fit.subjects.length).toBeGreaterThan(0);
        for (const text of fit.subjects) expect(text).toMatch(/^[a-z]+(?: [a-z]+)*$/);
        for (const text of [verified, missing, next, fit.angle]) {
          expect(text.trim().length).toBeGreaterThan(0);
          expect(text).not.toMatch(/https?:|@|\$\d|\b(?:buy|purchase|order) (?:a |now|first)|guaranteed (?:fee|pay)/i);
        }
      });

      it("requires all visible evidence, including when missing terms survive in scripts", () => {
        expect(anchors.length).toBeGreaterThanOrEqual(4);
        expect(anchors.some((cue) => /^apply\b/i.test(cue))).toBe(true);
        expect(confirms(program, page(anchors))).toBe(true);
        for (const cue of anchors) {
          const partial = page(anchors.filter((a) => a !== cue));
          expect(confirms(program, partial)).toBe(false);
          expect(confirms(program, partial + "<script>" + cue + "</script>")).toBe(false);
        }
      });

      it("suppresses a closed, paused or waitlisted program even with every other cue", () => {
        for (const status of ["Applications are closed", "Program temporarily paused", "Join the waitlist"]) {
          expect(confirms(program, page([...anchors, status]))).toBe(false);
        }
      });
    });
  }

  it.each([
    ["inkey", "500 or more", "1,500 or more"],
    ["wobo", "2+ sample", "12+ sample"],
    ["cogni", "5–7 videos", "12 videos"],
    ["twirl", "100% usage license", "unlimited exclusive ownership"],
    ["tuxedo", "fixed payment", "gift card"],
    ["campspot", "2 videos per month", "12 videos per month"],
    ["varlo", "commission on every sale", "store credit"],
    ["pepper", "for every sign-up", "for every purchase"],
    ["flipify", "verified short video", "first 500 sales"],
  ])("requires fresh review after a material change to %s", (key, before, after) => {
    const program = entry(key);
    const changed = page(program.anchors).replace(before, after);
    expect(confirms(program, changed)).toBe(false);
  });
});
