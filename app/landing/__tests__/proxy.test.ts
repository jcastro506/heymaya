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
  it.each([
    "/sign-in",
    "/g/one-use",
    "/m/one-use",
    "/k/kit",
    "/o/idea/example",
    "/o/billing",
    "/api/google-calendar/callback",
  ])("preserves the existing handler and its own credential checks on %s", async (path) => {
    await run(path);
    expect(session).toHaveBeenCalledTimes(1);
    expect(protect).not.toHaveBeenCalled();
  });
  it.each(["/ops", "/ops/taste"])("drops retired secrets before sign-in on %s", async path => {
    const res = await run(path + "?token=retired&foo=1");
    if (!(res instanceof Response)) throw new Error("expected a redirect");
    expect(res.status).toBe(303);
    expect(res.headers.get("Location")).toBe("https://site.test" + path);
    expect(res.headers.get("Referrer-Policy")).toBe("no-referrer");
    expect(res.headers.get("Cache-Control")).toContain("no-store");
    expect(session).not.toHaveBeenCalled();
  });
  it.each(["/app", "/app/settings", "/sign-up", "/sign-up/complete", "/start"])(
    "retired %s cannot open old checkout or forward an invite parameter",
    async (path) => {
      const response = await run(path + "?sensitive=discard");
      expect(response?.status).toBe(307);
      expect(response?.headers.get("location")).toBe("https://site.test/join?where=web");
      expect(session).not.toHaveBeenCalled();
    },
  );
});
