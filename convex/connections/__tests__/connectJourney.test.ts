/** Exercise the iPhone's public Convex actions. Only the provider transport is synthetic. */
import { createHmac } from "node:crypto";
import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { modules } from "../../../tests/_modules";
import { api, internal } from "../../_generated/api";
import schema from "../../schema";

const social = api.connections.zernio;
const start = { platform: "tiktok", returnTo: "app" } as const;
const authUrl = "https://www.tiktok.com/v2/auth/authorize/?state=fixture";
const account = { profileId: "profile_1", platform: "tiktok", username: "studio.test" };
const accountId = "account_test";
const secret = "fixture-webhook-secret";

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function setup() {
  // Keep analytics and catalogue workers queued. This suite stops at the grant boundary.
  vi.useFakeTimers({ now: Date.UTC(2026, 11, 18) });
  vi.stubEnv("ZERNIO_API_KEY", "fixture");
  vi.stubEnv("ZERNIO_WEBHOOK_SECRET", secret);
  vi.stubEnv("ZERNIO_BASE_URL", "https://provider.invalid");
  vi.stubEnv("APP_URL", "https://app.invalid");
  const provider = { profiles: 0, listed: false, tokenValid: true, authUrl };
  const calls: string[] = [];
  const unexpected: string[] = [];
  const fetch = vi.fn(async (input: string, init: RequestInit) => {
    const url = new URL(input);
    const path = init.method + " " + url.pathname;
    calls.push(path);
    if (url.origin === "https://provider.invalid") {
      switch (path) {
        case "POST /api/v1/profiles":
          return Response.json({ profile: { _id: "profile_" + ++provider.profiles } });
        case "GET /api/v1/connect/tiktok":
          return Response.json({ authUrl: provider.authUrl, state: "fixture" });
        case "GET /api/v1/accounts":
          return Response.json({ accounts: provider.listed ? [{ ...account, _id: accountId }] : [], hasAnalyticsAccess: true });
        case "GET /api/v1/accounts/health":
          return Response.json({ accounts: [{ ...account, accountId, tokenValid: provider.tokenValid,
            canFetchAnalytics: true, scopeAreas: { analytics: "granted", posting: "missing" } }] });
        case "DELETE /api/v1/accounts/" + accountId:
        case "DELETE /api/v1/profiles/" + account.profileId:
          return Response.json({ ok: true });
      }
    }
    unexpected.push(path);
    return Response.json({}, { status: 403 });
  });
  vi.stubGlobal("fetch", fetch);

  const t = convexTest(schema, modules);
  await t.mutation(internal.onboarding.beta.configure, { mode: "open" });
  async function join(subject: string) {
    const app = t.withIdentity({ subject, email: subject + "@test.invalid" });
    const created = await app.mutation(api.onboarding.start.ensureCreator, {});
    const invite = await t.action(internal.onboarding.beta.issue, {});
    expect(await app.mutation(api.onboarding.beta.redeem, { code: invite!.code, adult: true, aiConsent: true }))
      .toMatchObject({ ok: true });
    return { app, creatorId: created.creatorId };
  }
  const event = JSON.stringify({ type: "account.connected", profileId: account.profileId, data: { account } });
  const notify = () => t.fetch("/zernio/webhook", {
    method: "POST", body: event,
    headers: { "x-zernio-signature": createHmac("sha256", secret).update(event).digest("hex") },
  });
  const owner = () => t.query(internal.connections.sync.accountOwner, { accountId, profileId: account.profileId });
  return { t, join, provider, calls, unexpected, fetch, notify, owner };
}

describe("optional TikTok connection on a redeemed beta account", () => {
  it("creates a profile only on request, verifies analytics on return and ignores replay after disconnect", async () => {
    const w = await setup();
    const { app, creatorId } = await w.join("first");
    expect(await w.t.action(social.startConnect, start)).toMatchObject({ ok: false });
    expect(await app.query(social.status, {})).toMatchObject({ access: "disconnected", accounts: [] });
    expect(await app.action(social.reconcile, {})).toEqual({ status: "disconnected", accounts: 0 });
    await w.t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await w.t.run(ctx => ctx.db.query("connections").collect())).toEqual([]);
    expect(w.fetch).not.toHaveBeenCalled();

    expect(await app.action(social.startConnect, start)).toEqual({ ok: true, url: authUrl });
    expect(w.calls).toEqual(["POST /api/v1/profiles", "GET /api/v1/connect/tiktok"]);
    expect(JSON.parse(String(w.fetch.mock.calls[0][1].body))).toMatchObject({ name: "maya:" + creatorId });
    expect(Object.fromEntries(new URL(w.fetch.mock.calls[1][0]).searchParams)).toEqual({
      profileId: account.profileId, scopes: "analytics,comments",
      redirect_url: "https://app.invalid/o/billing?state=connected&auto=1",
    });
    // Even a signed notification cannot substitute for provider inventory.
    expect(await (await w.notify()).text()).toBe("ok");
    await w.t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(w.calls.at(-1)).toBe("GET /api/v1/accounts");
    expect(await app.query(social.status, {})).toMatchObject({ access: "waiting", accounts: [] });
    expect(await w.owner()).toBeNull();

    w.provider.listed = true;
    w.provider.tokenValid = false;
    expect(await app.action(social.reconcile, {})).toMatchObject({ status: "needs_reconnect" });
    expect(await w.owner()).toBeNull();
    expect(await app.action(social.startConnect, start)).toEqual({ ok: true, url: authUrl });
    expect(new URL(w.fetch.mock.calls.at(-1)![0]).searchParams.get("reconnectAccountId")).toBe(accountId);
    expect(w.provider.profiles).toBe(1);

    w.provider.tokenValid = true;
    for (let i = 0; i < 2; i++) {
      expect(await app.action(social.reconcile, {})).toEqual({ status: "connected", accounts: 1 });
    }
    expect(await app.query(social.status, {})).toMatchObject({
      access: "ready", accounts: [{ accountId, username: account.username, canFetchAnalytics: true }],
    });
    expect(await w.owner()).toMatchObject({ creatorId, accountId });
    const jobs = await w.t.run(ctx => ctx.db.query("jobs").collect());
    expect(jobs.filter(job => job.kind === "ingest_catalogue" && job.creatorId === creatorId)).toHaveLength(1);

    expect(await app.action(social.disconnect, {})).toMatchObject({ ok: true });
    expect(w.calls.filter(path => path.startsWith("DELETE"))).toEqual([
      "DELETE /api/v1/accounts/" + accountId, "DELETE /api/v1/profiles/" + account.profileId,
    ]);
    const beforeReplay = w.calls.length;
    expect(await (await w.notify()).text()).toBe("unknown profile");
    expect(await app.action(social.reconcile, {})).toEqual({ status: "disconnected", accounts: 0 });
    expect(await app.query(social.status, {})).toMatchObject({ access: "disconnected", accounts: [] });
    expect(await w.owner()).toBeNull();
    expect(w.calls).toHaveLength(beforeReplay);
    expect(w.unexpected).toEqual([]);
  });

  it("refuses a lookalike authorization host and cannot attach or delete another user's inventory", async () => {
    const w = await setup();
    const first = await w.join("first");
    const second = await w.join("second");
    expect(await first.app.action(social.startConnect, start)).toMatchObject({ ok: true });
    w.provider.listed = true;
    expect(await first.app.action(social.reconcile, {})).toMatchObject({ status: "connected" });

    w.provider.authUrl = "https://www.tiktok.com.invalid/authorize";
    expect(await second.app.action(social.startConnect, start)).toMatchObject({ ok: false });
    w.provider.authUrl = authUrl;
    expect(await second.app.action(social.startConnect, start)).toEqual({ ok: true, url: authUrl });
    expect(new URL(w.fetch.mock.calls.at(-1)![0]).searchParams.get("profileId")).toBe("profile_2");
    // The simulated provider returns profile_1's account to profile_2.
    expect(await second.app.action(social.reconcile, {})).toEqual({ status: "unreadable", accounts: 0 });
    expect(await second.app.query(social.status, {})).toMatchObject({ accounts: [] });
    expect(await second.app.action(social.disconnect, {})).toMatchObject({ ok: false });
    expect(w.calls.some(path => path.startsWith("DELETE"))).toBe(false);
    expect(await w.owner()).toMatchObject({ creatorId: first.creatorId });
    expect(await first.app.query(social.status, {})).toMatchObject({ access: "ready" });
    expect(w.unexpected).toEqual([]);
  });
});
