import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "../route";
import { SITE_EVENTS } from "../../../../lib/siteEvents";
import { signature } from "../../../../lib/siteProof";
import { siteCounters } from "../../../../lib/siteConfig";

const key = "ce".repeat(32);
const origin = "http://127.0.0.1:3433";
const db = "http://127.0.0.1:3444";
const local = { MAYA_SITE_METRICS_KEY: key, MAYA_SITE_METRICS_ORIGIN: origin, NEXT_PUBLIC_CONVEX_URL: db };
const production = {
  ...local,
  VERCEL_ENV: "production",
  MAYA_SITE_METRICS_ORIGIN: "https://hey-maya.ai",
  NEXT_PUBLIC_CONVEX_URL: "https://resilient-mandrill-621.convex.cloud",
};
const staging = {
  ...local,
  VERCEL_ENV: "preview",
  MAYA_SITE_METRICS_ORIGIN: "https://staging.hey-maya.ai",
  NEXT_PUBLIC_CONVEX_URL: "https://precise-canary-781.convex.cloud",
};
const send = vi.fn<(url: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(async () =>
  Response.json({ status: "success", value: true }),
);
function request(body = "visit", headers: Record<string, string> = {}, suffix = "") {
  return new Request(origin + "/api/site-usage" + suffix, {
    method: "POST",
    headers: {
      "content-type": "text/plain",
      host: "127.0.0.1:3433",
      origin,
      "x-maya-opt-in": "yes",
      "sec-fetch-site": "same-origin",
      ...headers,
    },
    body,
  });
}
beforeEach(() => {
  vi.stubGlobal("fetch", send);
  vi.stubEnv("VERCEL_ENV", undefined);
  for (const [name, value] of Object.entries(local)) vi.stubEnv(name, value);
});
afterEach(() => {
  send.mockClear();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("optional public website stats", () => {
  it("won’t send to unknown deployments or cross production and staging", () => {
    expect(siteCounters(local)?.environment).toBe("local");
    expect(siteCounters(staging)?.environment).toBe("staging");
    expect(siteCounters(production)?.environment).toBe("production");
    for (const env of [
      {},
      { ...local, MAYA_SITE_METRICS_KEY: "short" },
      { ...local, MAYA_SITE_METRICS_ORIGIN: "http://127.0.0.1:90000" },
      { ...production, NEXT_PUBLIC_CONVEX_URL: staging.NEXT_PUBLIC_CONVEX_URL },
      { ...staging, NEXT_PUBLIC_CONVEX_URL: production.NEXT_PUBLIC_CONVEX_URL },
      { ...production, MAYA_SITE_METRICS_ORIGIN: staging.MAYA_SITE_METRICS_ORIGIN },
      { ...staging, VERCEL_ENV: "production" },
      { ...local, NEXT_PUBLIC_CONVEX_URL: staging.NEXT_PUBLIC_CONVEX_URL },
      { ...production, VERCEL_ENV: "development" },
      { ...local, NEXT_PUBLIC_CONVEX_URL: origin },
    ])
      expect(siteCounters(env)).toBeNull();
  });
  it("is closed without a signing key", async () => {
    vi.stubEnv("MAYA_SITE_METRICS_KEY", undefined);
    expect((await POST(request())).status).toBe(404);
    expect(send).not.toHaveBeenCalled();
  });
  it("rejects cross-site traffic, a missing opt-in, queries and privacy signals", async () => {
    for (const headers of [
      { "x-maya-opt-in": "no" },
      { origin: "null" },
      { origin: "https://untrusted.invalid" },
      { host: "localhost:3433" },
      { "sec-fetch-site": "cross-site" },
      { "sec-gpc": "1" },
      { dnt: "1" },
    ] as Record<string, string>[])
      expect((await POST(request("visit", headers))).status).toBe(403);
    const missing = request();
    missing.headers.delete("x-maya-opt-in");
    expect((await POST(missing)).status).toBe(403);
    expect((await POST(request("visit", {}, "?where=discard"))).status).toBe(403);
    expect(send).not.toHaveBeenCalled();
  });
  it("accepts only fixed short names, including for a body without a declared size", async () => {
    for (const body of [
      "",
      " visit",
      "visit\n",
      "visit:code",
      "hello",
      "Δ",
      "a".repeat(4096),
      JSON.stringify({ event: "visit" }),
    ])
      expect((await POST(request(body))).status).toBe(400);
    expect((await POST(request("visit", { "content-type": "application/json" }))).status).toBe(400);
    expect((await POST(request("visit", { "content-length": "1200" }))).status).toBe(400);
    expect(send).not.toHaveBeenCalled();
  });
  it.each(SITE_EVENTS)("forwards only the signed %s action, without request headers or identifiers", async (event) => {
    const res = await POST(
      request(event, {
        cookie: "ignore=private",
        referer: origin + "/join?private",
        "user-agent": "synthetic-private",
        "x-forwarded-for": "192.0.2.11",
      }),
    );
    expect(res.status).toBe(204);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.text()).toBe("");
    expect(send).toHaveBeenCalledTimes(1);
    const [url, init] = send.mock.calls[0];
    expect(String(url)).toBe(db + "/api/mutation");
    expect(init?.redirect).toBe("error");
    expect(JSON.stringify(init)).not.toContain(key);
    expect(JSON.stringify(init)).not.toMatch(/private|192\.0\.2\.11|cookie|referer|authorization/i);
    const {
      path,
      args: [payload],
    } = JSON.parse(String(init?.body));
    expect(path).toBe("siteUsage:count");
    expect(Object.keys(payload).sort()).toEqual(["event", "minute", "proof", "slot"]);
    expect(payload.event).toBe(event);
    expect(payload.proof).toBe(await signature(key, "local", payload));
  });
  it("does not retry or expose server errors", async () => {
    send.mockRejectedValueOnce(new Error("synthetic downstream error"));
    const res = await POST(request());
    expect(res.status).toBe(503);
    expect(await res.text()).toBe("");
    expect(send).toHaveBeenCalledTimes(1);
  });
});
