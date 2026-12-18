import { createElement } from "react";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Landing from "../Landing";
import Join from "../../join/page";
import Terms from "../../terms/page";
import Privacy from "../../privacy/page";
import Support from "../../support/page";
import OpenGuide from "../../open/[guide]/page";
import { paymentLine } from "../platformCopy";
import { siteMetadata } from "../siteMetadata";
import { INTERNAL_NAMES } from "../../../convex/core/plainLanguage";

const store = "https://apps.apple.com/us/app/maya/id6740000000";
const beta = "https://testflight.apple.com/join/Ab12cD34";
const home = () => renderToStaticMarkup(createElement(Landing));
const join = async () => renderToStaticMarkup(await Join());
const copy = (html: string) => html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");
beforeEach(() => {
  for (const key of [
    "NEXT_PUBLIC_APP_STORE_URL",
    "NEXT_PUBLIC_TESTFLIGHT_URL",
    "NEXT_PUBLIC_APP_STORE_ID",
    "MAYA_SUPPORT_EMAIL",
    "MAYA_BETA_INSTALL_STATE",
    "MAYA_SITE_METRICS_KEY",
  ])
    vi.stubEnv(key, undefined);
});
afterEach(() => vi.unstubAllEnvs());

describe("the invitation-only site", () => {
  it("tells one coherent, specific story and labels the sample", () => {
    const text = copy(home());
    expect(text).toContain("Your TikTok assistant.");
    expect(text).toContain("Can I start from zero?");
    expect(text).toContain("feedback on your rough cut");
    expect(text).toContain("See Maya’s feedback");
    expect(text).toContain("Maya suggests where to cut. You make the edit.");
    expect(text).toContain("Maya never edits or posts your videos.");
    expect(text).not.toMatch(/try a sample edit|your shot lists, edits|Maya (?:edits|renders|finishes) your/i);
    expect(text).toContain("No followers needed");
    expect(text).toContain("How does Maya learn my style?");
    expect(text).toMatch(/10 mins.*iced coffee.*no face/);
    expect(text).toContain("ice hitting the glass");
    expect(text).toContain("milk pour");
    expect(text).toContain("clink of the ice");
    expect(text).toContain("Replay the whole swirl.");
    expect(text).toContain("Film the ice falling in.");
    expect(text.indexOf("Film the ice falling in.")).toBeLessThan(text.indexOf("Stop recording. Add the coffee."));
    expect(text.indexOf("Stop recording. Add the coffee.")).toBeLessThan(text.indexOf("Film the milk pour."));
    expect(home()).toContain("Silent illustrated example.");
    expect(text).toContain("Views alone");
    expect(text).toContain("Today");
    expect(text).toContain("Messages");
    expect(text).toContain("calendar access");
  });
  it("shows a beginner why a lead fits, what is unknown and how an optional pitch works", () => {
    const html = home(),
      text = copy(html);
    expect(html).toContain('id="example"');
    expect(html.indexOf('id="opportunities"')).toBeGreaterThan(html.indexOf('id="example"'));
    expect(html.indexOf('id="opportunities"')).toBeLessThan(html.indexOf('id="beta"'));
    expect(text).toContain("Find brands that fit.");
    expect(text).toContain("Your first clip can be a sample");
    expect(text).toContain("Fictional example");
    expect(text).toContain("Cold inquiry");
    expect(text).toContain("hands-only pour");
    expect(text).toContain("No confirmed brief or budget");
    expect(text).toContain("Check once or weekly");
    expect(text).toContain("Gmail if it’s your default");
    expect(text).toContain("Nothing is sent");
    expect(text).toContain("Are you commissioning videos?");
    expect(html).not.toMatch(/mailto:|<form|[?&]subject=|type="submit"/);
  });
  it("does not name retired surfaces, internal tools or invent an endorsement", () => {
    const text = copy(home());
    expect(text).not.toMatch(
      /Telegram|Instagram|Reels|mission control|dashboard|\bAI\b|\bbaseline\b|million views|going viral/i,
    );
    for (const name of INTERNAL_NAMES)
      expect(text).not.toMatch(new RegExp("\\b" + name.replace(/[.*+?^$(){}|[\]\\]/g, "\\$&") + "\\b", "i"));
  });
  it("offers one free beta with a human in charge of sharing and sending", () => {
    const html = home(),
      text = copy(html);
    expect(text).toMatch(/50 creators/);
    expect(text).toContain("18 and up");
    expect(text).toContain("Free during the beta");
    expect(text).toContain("No card or automatic renewal");
    expect(text).toContain("Maya never edits or posts your videos.");
    expect(text).toContain("You decide whether to send");
    expect(text).toContain("Reply STOP");
    expect(text).toContain("Only when I ask");
    expect(text).not.toMatch(/\$\d|7 days free|credit card required|Maya \+ Deals|tracks.*replies/i);
    expect(html).not.toMatch(/href="\/(sign-up|start|telegram|app|sign-in|api|go)/);
  });
  it("has visible links to working targets and avoids disabled tracking", () => {
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_KEY", "legacy-setting");
    const html = home();
    for (const [, id] of html.matchAll(/href="#([a-z]+)"/g)) expect(html).toContain('id="' + id + '"');
    for (const path of ["join", "privacy", "terms", "support"]) expect(html).toContain('href="/' + path + '"');
    expect(html).not.toMatch(/legacy-setting|posthog|Website stats|<form|<iframe/i);
  });
  it("keeps the script-free shot list available and provides reduced-motion styles", () => {
    const html = home();
    expect(html).toContain('<details class="sample-plan">');
    expect(html).toContain("See the sample shot list");
    expect(html).toContain("Start close.");
    expect(html).toContain("Rewind.");
    expect(html).toContain("Finish the pour.");
    expect(readFileSync(new URL("../landing.css", import.meta.url), "utf8")).toContain("prefers-reduced-motion");
  });
  it("a missing installation URL leads to instructions, never a loop, QR or checkout", async () => {
    const html = await join();
    expect(copy(html)).toContain("private installation link");
    expect(copy(html)).toContain("code in the app");
    expect(copy(html)).toContain("payment screen");
    expect(copy(html)).toContain("Open Messages and press Send.");
    expect(copy(html)).toContain("No TikTok account needed.");
    expect(copy(html)).not.toMatch(/pick a first video|enter your name/i);
    expect(copy(html)).toContain("Message and data rates may apply");
    expect(html).not.toMatch(/href="\/join|install-qr|apple\.com|<form|mailto:|checkout/);
  });
  it.each([
    [store, "App Store"],
    [beta, "TestFlight"],
  ])("requires a deliberate install click for %s", async (url, label) => {
    vi.stubEnv(
      label === "App Store" ? "NEXT_PUBLIC_APP_STORE_URL" : "NEXT_PUBLIC_TESTFLIGHT_URL",
      url + "?ref=ignore#secret",
    );
    const html = await join();
    expect(copy(html)).toContain("Open " + label);
    expect(html).toContain("install-qr");
    expect(html).not.toMatch(/ignore|secret|refresh|utm_|<\/?script/i);
    expect(html).toContain('href="' + url + '"');
    expect(home()).not.toContain(url);
  });
  it("can pause a valid handoff without suggesting a new install", async () => {
    vi.stubEnv("NEXT_PUBLIC_TESTFLIGHT_URL", beta);
    vi.stubEnv("MAYA_BETA_INSTALL_STATE", "paused");
    const html = await join();
    expect(home()).toContain("Invitations are paused");
    expect(html).toContain("New invitations are paused");
    expect(html).not.toMatch(/testflight|install-qr|Join the pilot/i);
  });
  it("explains the difference between invited access and existing subscriptions", () => {
    const html = renderToStaticMarkup(createElement(Terms));
    expect(html.indexOf("No card or automatic renewal")).toBeGreaterThan(0);
    expect(html).toContain(paymentLine());
    expect(html.indexOf(paymentLine())).toBeGreaterThan(html.indexOf("Existing paid subscriptions"));
    expect(html).not.toContain("Telegram");
  });
  it("offers specific help, accurate retention wording and an explicit private support route", () => {
    const privacy = copy(renderToStaticMarkup(createElement(Privacy))),
      support = copy(renderToStaticMarkup(createElement(Support)));
    expect(privacy).toContain("seven days");
    expect(privacy).toContain("30 days");
    expect(privacy).toMatch(/optional/i);
    expect(privacy).toContain("private analytics");
    expect(privacy).not.toMatch(/Telegram|never train|everything is gone|no data/i);
    expect(support).toContain("RESUME");
    expect(support).toContain("Delete account");
    expect(support).toContain("Reply privately");
    vi.stubEnv("MAYA_SUPPORT_EMAIL", "help@example.invalid");
    expect(renderToStaticMarkup(createElement(Support))).toContain('href="mailto:help@example.invalid"');
  });
  it("never includes a shared item’s ID or installs based on a private link", async () => {
    vi.stubEnv("NEXT_PUBLIC_APP_STORE_URL", "https://example.invalid/download");
    const html = renderToStaticMarkup(
      await OpenGuide({
        params: Promise.resolve({ guide: "private-item-id" }),
      }),
    );
    expect(html).toContain('href="/join"');
    expect(html).not.toMatch(/private-item-id|example.invalid|Ask Maya for an invite/);
  });
  it("uses a canonical production origin while the invitation page stays out of search", () => {
    expect(siteMetadata("/join", "Invite", "desc").robots).toEqual({
      index: false,
      follow: false,
    });
    expect(String(siteMetadata("/support", "Support", "desc").alternates?.canonical)).toBe(
      "https://hey-maya.ai/support",
    );
  });
});
