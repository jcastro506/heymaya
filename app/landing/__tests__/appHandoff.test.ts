import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { appTabs, returnQuery, type ReturnFields } from "@/lib/appHandoff";
import { GET as association } from "../../.well-known/apple-app-site-association/route";
import OpenGuide from "../../open/[guide]/page";
import BillingReturn from "../../o/billing/page";
import OpenInApp from "../../o/[kind]/[id]/page";

const guidePage = async (guide: string) =>
  renderToStaticMarkup(await OpenGuide({ params: Promise.resolve({ guide }) }));
const returnPage = async (fields: ReturnFields) =>
  renderToStaticMarkup(await BillingReturn({ searchParams: Promise.resolve(fields) }));

afterEach(() => vi.unstubAllEnvs());

describe("Links from Messages", () => {
  it("limits Apple association to known app destinations and excludes provider returns", async () => {
    vi.stubEnv("APPLE_TEAM_ID", "ABC1234567");
    const result = association();
    expect(result.status).toBe(200);
    expect(result.headers.get("content-type")).toContain("application/json");
    const paths = [
      "/app/today",
      "/app/ideas",
      "/app/lane",
      "/app/results",
      "/app/plan",
      "/app/settings",
      "/app/you",
      "/app/billing",
      "/app/calendar",
      "/app/deals",
      "/o/idea/*",
      "/o/post/*",
    ];
    expect(await result.json()).toEqual({
      applinks: {
        details: [{ appIDs: ["ABC1234567.ai.heymaya.maya"], components: paths.map((path) => ({ "/": path })) }],
      },
    });
  });

  it.each([undefined, "MALFORMED", "ABC1234567.hijack", "ABC1234!67"])("fails closed for team %s", async (team) => {
    vi.stubEnv("APPLE_TEAM_ID", team);
    const response = association();
    expect(response.status).toBe(404);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.text()).toBe("not configured");
  });

  it.each([...appTabs, "idea", "post", "help", "tiktok", "gmail"])(
    "shows an unmeasured manual path for %s",
    async (guide) => {
      vi.stubEnv("MAYA_SITE_METRICS_KEY", "c3".repeat(32));
      vi.stubEnv("MAYA_SITE_METRICS_ORIGIN", "http://127.0.0.1:3433");
      vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", "http://127.0.0.1:3444");
      const html = await guidePage(guide);
      expect(html).toContain("Open Maya on your iPhone");
      expect(html).toContain('aria-label="Where to go in Maya"');
      expect(html).toContain('href="/support#links"');
      expect(html).toContain('href="/join"');
      expect(html).not.toMatch(
        /Clerk|Website stats|<form|maya:\/\/|http-equiv="refresh"|href="\/(app|sign-in|api|start)/i,
      );
    },
  );

  it("keeps the calendar optional and discoverable", async () => {
    const html = await guidePage("calendar");
    expect(html).toMatch(/You.*Settings.*Your calendar/);
    expect(html).toContain("Choose an iPhone calendar");
    expect(html).toContain("Google Calendar");
    expect(html).toContain("skip this");
  });

  it("uses a fixed route if a Next page is rendered without the proxy", async () => {
    await expect(OpenInApp({ params: Promise.resolve({ kind: "post", id: "private" }) })).rejects.toMatchObject({
      digest: expect.stringContaining(";/open/post#maya;"),
    });
  });
});

describe("Untrusted provider return parameters", () => {
  it.each([
    [{ state: "connected" }, "maya://onboarding/connected"],
    [{ state: "started" }, "maya://onboarding/paid"],
    [{ state: "canceled" }, "maya://onboarding/canceled"],
    [{ state: "calendar" }, "maya://calendar/google"],
    [{ state: "calendar_pending" }, "maya://calendar/google"],
    [{ state: "calendar_pending", calendar_error: "failed" }, "maya://calendar/declined"],
  ] as const)("allows only the specific app callback for %o", async (fields, back) => {
    const html = await returnPage({ ...fields, auto: "1" });
    expect(html).toContain('content="0;url=' + back + '"');
    expect(html).toContain('href="' + back + '"');
    expect(html).toContain("can’t confirm");
    expect(html).not.toMatch(/Google Calendar connected|You.re in|Plan changed|No charge|>Connected<|All set/);
  });

  it.each([
    { state: "unknown", auto: "1" },
    { state: "__proto__", auto: "1" },
    { state: "constructor", auto: "1" },
    { state: ["started", "connected"], auto: "1" },
    { state: "connected", auto: ["1", "2"] },
    { state: "calendar_pending", auto: "https://outside.invalid" },
    { state: "changed", auto: "1" },
    { state: "done" },
    {},
  ])("does not auto-open, echo provider data, or claim success for %o", async (fields) => {
    const html = await returnPage(fields);
    expect(html).not.toMatch(/http-equiv="refresh"|outside.invalid|Plan changed|>Connected<|All set|No charge/i);
  });

  it("does not echo an error, access code or continuation URL", () => {
    const q = new URLSearchParams(
      "state=calendar_pending&auto=1&calendar_error=&code=private&next=https://outside.invalid",
    );
    expect(returnQuery(q)).toBe("?state=calendar_pending&auto=1&calendar_error=failed");
  });
});
