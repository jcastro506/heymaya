import { afterEach, describe, expect, it, vi } from "vitest";
import { type NextFetchEvent, NextRequest } from "next/server";
import { proxy } from "../../../proxy";

// Keep the installed route matcher and Next responses. Stub only the session
// boundary so no secret key, hosted sign-in, cookie or network is needed.
const { protect, session } = vi.hoisted(() => ({ protect: vi.fn(), session: vi.fn() }));
vi.mock("@clerk/nextjs/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@clerk/nextjs/server")>()),
  clerkMiddleware:
    (handler: (auth: { protect: typeof protect }, request: NextRequest) => Promise<unknown>) => (req: NextRequest) => {
      session();
      return handler({ protect }, req);
    },
}));

const run = (path: string) => proxy(new NextRequest("https://site.test" + path), {} as NextFetchEvent);
afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("route boundaries", () => {
  it.each([
    "/",
    "/join",
    "/privacy",
    "/terms",
    "/support",
    "/opengraph-image",
    "/apple-icon",
    "/api/site-usage",
    "/api/health",
  ])("serves %s without an account session or a staging search listing", async (path) => {
    vi.stubEnv("VERCEL_ENV", "preview");
    const response = await run(path);
    expect(response?.headers.get("x-middleware-next")).toBe("1");
    expect(response?.headers.get("referrer-policy")).toBe("no-referrer");
    expect(response?.headers.get("x-robots-tag")).toContain("noindex");
    expect(session).not.toHaveBeenCalled();
  });
  it.each([
    "/telegram",
    "/api/account/export",
    "/api/account/delete",
    "/api/google-calendar/start",
    "/support/private",
    "/terms/private",
    "/privacy/private",
    "/join/new",
    "/api/site-usage/stats",
    "/api/admin",
    "/ops-new",
    "/ops",
    "/ops/taste",
  ])("still checks the signed-in session on %s", async (path) => {
    await run(path);
    expect(session).toHaveBeenCalledTimes(1);
    expect(protect).toHaveBeenCalledTimes(1);
  });
  it.each(["/sign-in", "/g/one-use", "/m/one-use", "/k/kit", "/api/google-calendar/callback"])(
    "preserves the existing handler and its own credential checks on %s",
    async (path) => {
      await run(path);
      expect(session).toHaveBeenCalledTimes(1);
      expect(protect).not.toHaveBeenCalled();
    },
  );
  it.each(["/ops", "/ops/taste"])("drops retired secrets before sign-in on %s", async (path) => {
    const res = await run(path + "?token=retired&foo=1");
    if (!(res instanceof Response)) throw new Error("expected a redirect");
    expect(res.status).toBe(303);
    expect(res.headers.get("Location")).toBe("https://site.test" + path);
    expect(res.headers.get("Referrer-Policy")).toBe("no-referrer");
    expect(res.headers.get("Cache-Control")).toContain("no-store");
    expect(session).not.toHaveBeenCalled();
  });
  it.each([
    ["/g/done?state=connected", "/g/done"],
    ["/app/calendar", "/open/calendar"],
    ["/app/today", "/open/today"],
    ["/app/deals", "/open/deals"],
    ["/app/settings", "/open/settings"],
    ["/app/settings?connect=back", "/open/tiktok"],
    ["/app/settings?billing=started", "/open/billing"],
    ["/start?step=2&connect=back", "/open/tiktok"],
    ["/start?step=1&billing=canceled", "/open/billing"],
    ["/o/idea/private-id", "/open/idea"],
    ["/o/post/private-id", "/open/post"],
    ["/app/settings/extra", "/open/help"],
    ["/o/post/expiring.token", "/open/help"],
    ["/o/idea/%2F%2Foutside.invalid", "/open/help"],
    ["/o/idea", "/open/help"],
    ["/open/__proto__", "/open/help"],
    ["/open/idea", "/open/idea"],
    ["/o/billing?state=connected&auto=1", "/o/billing?state=connected&auto=1"],
    [
      "/o/billing?state=calendar_pending&auto=1&error=secret",
      "/o/billing?state=calendar_pending&auto=1&calendar_error=failed",
    ],
    ["/o/billing?state=connected&state=calendar&auto=1", "/o/billing"],
    ["/o/billing?state=connected&auto=1&auto=1", "/o/billing?state=connected"],
    ["/o/billing?state=__proto__&auto=1", "/o/billing"],
  ])("cleans %s before rendering or sign-in", async (path, target) => {
    const url = new URL("https://site.test" + path);
    url.searchParams.set("next", "https://outside.invalid/secret");
    url.searchParams.set("code", "private-token");
    const response = await proxy(
      new NextRequest(url, { headers: { "x-forwarded-host": "outside.invalid" } }),
      {} as NextFetchEvent,
    );
    expect(response?.status).toBe(303);
    expect(response?.headers.get("location")).toBe("https://site.test" + target + "#maya");
    expect(response?.headers.get("cache-control")).toContain("no-store");
    expect(response?.headers.get("referrer-policy")).toBe("no-referrer");
    expect(response?.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(session).not.toHaveBeenCalled();
  });

  it.each(["/open/calendar", "/open/idea", "/g/done", "/o/billing", "/o/billing?state=calendar_pending&auto=1"])(
    "never starts a browser session or indexes the private handoff at %s",
    async (path) => {
      vi.stubEnv("VERCEL_ENV", "production");
      const response = await run(path);
      expect(response?.headers.get("x-middleware-next")).toBe("1");
      expect(response?.headers.get("cache-control")).toContain("no-store");
      expect(response?.headers.get("x-robots-tag")).toContain("noindex");
      expect(session).not.toHaveBeenCalled();
    },
  );

  it.each(["/sign-up", "/sign-up/complete", "/start"])(
    "retired %s cannot open old checkout or forward an invite parameter",
    async (path) => {
      const response = await run(path + "?sensitive=discard");
      expect(response?.status).toBe(303);
      expect(response?.headers.get("location")).toBe("https://site.test/join?where=web#maya");
      expect(session).not.toHaveBeenCalled();
    },
  );
});
