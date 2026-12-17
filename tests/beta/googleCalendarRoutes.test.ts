// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { GET as start } from "../../app/api/google-calendar/start/route";
import { GET as callback } from "../../app/api/google-calendar/callback/route";
import { callbackPath, cookieName, pendingReturn } from "../../app/api/google-calendar/redirect";

const mock = vi.hoisted(() => ({
  auth: vi.fn(), setAuth: vi.fn(), mutation: vi.fn(), action: vi.fn(),
}));
vi.mock("@clerk/nextjs/server", () => ({ auth: mock.auth }));
vi.mock("convex/browser", () => ({
  ConvexHttpClient: class {
    setAuth = mock.setAuth;
    mutation = mock.mutation;
    action = mock.action;
  },
}));

const site = "https://unit.invalid";
const state = "s".repeat(43);
const verifier = "v".repeat(43);
const returnUrl = "/o/billing?state=calendar";
function browser(path: string, cookie = false) {
  return new NextRequest(site + path, { headers: cookie ? { cookie: cookieName + "=" + verifier } : {} });
}
function consent(origin = site) {
  const params = new URLSearchParams({ state, code_challenge_method: "S256", redirect_uri: origin + callbackPath });
  return { token: state, verifier, url: "https://accounts.google.com/o/oauth2/v2/auth?" + params };
}
function location(response: Response) {
  expect(response.status).toBe(302);
  expect(response.headers.get("cache-control")).toContain("no-store");
  expect(response.headers.get("referrer-policy")).toBe("no-referrer");
  expect(response.headers.get("x-robots-tag")).toContain("noindex");
  return new URL(response.headers.get("location")!);
}

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", "https://example.invalid");
  mock.auth.mockResolvedValue({ userId: "example", getToken: async () => "local-only" });
  mock.mutation.mockResolvedValue(consent());
});
afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks(); });

describe("Google Calendar redirects", () => {
  it("binds an authenticated browser to an HTTP-only verifier and ignores arbitrary return targets", async () => {
    const reply = await start(browser("/api/google-calendar/start?return=//another"));
    const target = location(reply);
    expect(target.origin).toBe("https://accounts.google.com");
    expect(target.searchParams.get("redirect_uri")).toBe(site + callbackPath);
    expect(mock.mutation.mock.calls[0][1]).toEqual({});
    const cookie = reply.cookies.get(cookieName);
    expect(cookie?.value === verifier).toBe(true);
    expect(cookie?.httpOnly && cookie.secure && cookie.sameSite === "lax" && cookie.path === callbackPath).toBe(true);
    expect(target.href.includes(verifier)).toBe(false);
  });

  it("fails safely for cross-deployment callbacks, configuration errors and signed-out users", async () => {
    mock.mutation.mockResolvedValueOnce(consent("https://other.invalid")).mockRejectedValueOnce(new Error("never-reflect"));
    for (let i = 0; i < 2; i++) {
      const target = location(await start(browser("/api/google-calendar/start?return=//another")));
      expect(target.href).toBe(site + returnUrl + "&calendar_error=failed");
    }
    mock.auth.mockResolvedValueOnce({ userId: null });
    const login = location(await start(browser("/api/google-calendar/start?return=//another")));
    expect(login.origin).toBe(site);
    expect(login.pathname).toBe("/sign-in");
    expect(login.searchParams.get("redirect_url")).toBe("/api/google-calendar/start");
  });

  it("stages a native callback without assuming the browser is the signed-in phone", async () => {
    mock.action.mockResolvedValueOnce({ ok: true, returnTo: pendingReturn });
    const target = location(await callback(browser(callbackPath + "?code=example&state=" + state)));
    expect(target.href).toBe(site + pendingReturn);
    expect(mock.auth).not.toHaveBeenCalled();
    expect(mock.setAuth).not.toHaveBeenCalled();
    expect(mock.action.mock.calls[0][1].verifier).toBeUndefined();
  });

  it("requires browser auth on return and clears the verifier after the exchange", async () => {
    mock.action.mockResolvedValueOnce({ ok: true, returnTo: "//outside" });
    const response = await callback(browser(callbackPath + "?code=example&state=" + state, true));
    expect(location(response).href).toBe(site + returnUrl);
    expect(mock.setAuth).toHaveBeenCalledOnce();
    expect(mock.action.mock.calls[0][1].verifier === verifier).toBe(true);
    expect(response.cookies.get(cookieName)?.maxAge).toBe(0);
    mock.auth.mockResolvedValueOnce({ userId: null });
    const failed = await callback(browser(callbackPath + "?code=example&state=" + state, true));
    expect(location(failed).href).toBe(site + returnUrl + "&calendar_error=failed");
    expect(mock.action).toHaveBeenCalledOnce();
  });

  it("uses fixed failure messages, consumes a decline, rejects malformed state and leaks no provider error", async () => {
    mock.action.mockResolvedValueOnce({ returnTo: pendingReturn }).mockRejectedValueOnce(new Error("provider-error"));
    const declined = await callback(browser(callbackPath + "?state=" + state + "&error=provider-error"));
    expect(location(declined).href).toBe(site + pendingReturn + "&calendar_error=failed");
    expect(mock.action.mock.calls[0][1].code).toBeUndefined();
    const failed = await callback(browser(callbackPath + "?code=example&state=" + state));
    expect(location(failed).href).toBe(site + returnUrl + "&calendar_error=failed");
    const invalid = await callback(browser(callbackPath + "?code=example&state=invalid"));
    expect(location(invalid).href).toBe(site + returnUrl + "&calendar_error=failed");
    expect(mock.action).toHaveBeenCalledTimes(2);
  });
});
