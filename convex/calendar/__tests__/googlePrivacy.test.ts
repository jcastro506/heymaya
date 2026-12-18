/**
 * Real public and internal Convex functions, synthetic Clerk subjects and a fully
 * intercepted Google boundary. Exercise wrong identity, replay, expiry, disconnect,
 * deletion, stale network callbacks, recovery and sibling data isolation.
 */
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { modules } from "../../../tests/_modules";
import { seedCreator } from "../../../tests/lib/creatorRow";
import { api, internal } from "../../_generated/api";
import type { Id } from "../../_generated/dataModel";
import { GOOGLE_SCOPES, calendarBase } from "../../integrations/google/calendar";
import { encrypt } from "../../lib/encryption";
import schema from "../../schema";
import { APP_RETURN, WEB_RETURN } from "../oauth";
import { generation } from "../googleAccess";

const pub = api.calendar.oauth;
const priv = internal.calendar.oauth;
const origin = "https://unit.invalid";
const subject = "eval:calendar-a";
const secondary = "eval:calendar-b";

function barrier() {
  let start!: () => void, resume!: () => void;
  const entered = new Promise<void>((resolve) => { start = resolve; });
  const release = new Promise<void>((resolve) => { resume = resolve; });
  return { entered, resume, async pause() { start(); await release; } };
}

beforeEach(() => {
  vi.useFakeTimers({ now: Date.UTC(2026, 11, 10, 16) });
  vi.stubEnv("GOOGLE_CLIENT_ID", "unit-client");
  vi.stubEnv("GOOGLE_CLIENT_SECRET", "test-only");
  vi.stubEnv("ENCRYPTION_KEY", btoa("m".repeat(32)));
  vi.stubEnv("GOOGLE_CALENDAR_REDIRECT_URI", origin + "/api/google-calendar/callback");
  vi.stubEnv("GOOGLE_CALENDAR_BASE_URL", "https://override.invalid/path");
  vi.stubEnv("ENVIRONMENT_NAME", "local");
  vi.stubEnv("EVAL_FAKES", "1");
  vi.stubEnv("CONVEX_SITE_URL", origin);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function world() {
  const t = convexTest(schema, modules);
  const [a, b] = await t.run(async (ctx) => [
    await seedCreator(ctx, "cal-a", { clerkUserId: subject }),
    await seedCreator(ctx, "cal-b", { clerkUserId: secondary }),
  ]);
  const first = t.withIdentity({ subject });
  const second = t.withIdentity({ subject: secondary });
  const log: string[] = [];
  const google = {
    primary: "primary-a@example.invalid",
    exchangeScope: GOOGLE_SCOPES.join(" "),
    refresh: true,
    primaryPresent: true,
    tokenResponse: 200,
    tokenFailure: "invalid_grant",
    eventsResponse: 200,
    onList: async () => {},
    onToken: async () => {},
    onEvents: async () => {},
    onCreate: async () => {},
    returnedCodeVerifier: "",
    revokedInBody: false,
    violations: 0,
  };
  vi.stubGlobal("fetch", async (target: string | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(target);
    const body = new URLSearchParams(String(init?.body ?? ""));
    if (url.protocol !== "https:" || init?.redirect !== "error" || !init.signal) google.violations++;
    if (url.hostname === "oauth2.googleapis.com" && url.pathname === "/token") {
      log.push("token");
      google.returnedCodeVerifier = body.get("code_verifier") ?? "";
      await google.onToken();
      if (google.tokenResponse !== 200) return Response.json({ error: google.tokenFailure }, { status: google.tokenResponse });
      return Response.json({
        access_token: "fixture-access", refresh_token: google.refresh ? "fixture-refresh" : undefined,
        expires_in: 3600, scope: google.exchangeScope,
      }, { status: google.tokenResponse });
    }
    if (url.hostname === "oauth2.googleapis.com" && url.pathname === "/revoke") {
      log.push("revoke");
      google.revokedInBody = !!body.get("token") && url.search === "" && init?.method === "POST";
      return Response.json({});
    }
    if (url.hostname !== "www.googleapis.com" || !url.pathname.startsWith("/calendar/v3/")) {
      google.violations++;
      throw new Error("Unexpected provider");
    }
    if (url.pathname.endsWith("/calendarList")) {
      log.push("list");
      await google.onList();
      return Response.json({ items: [
        { id: "shared@example.invalid", summary: "Shared", primary: false },
        { id: google.primary, summary: "My calendar", primary: google.primaryPresent },
      ] });
    }
    if (init?.method === "DELETE") { log.push("remove"); return Response.json({}); }
    if (init?.method === "POST") {
      log.push("create");
      await google.onCreate();
      return Response.json({ id: "remote-event", htmlLink: "https://example.invalid" });
    }
    log.push("events");
    await google.onEvents();
    const start = Date.now() + 3 * 86_400_000;
    return Response.json({ items: [
      { id: "sample-event", summary: "Team standup", start: { dateTime: new Date(start).toISOString() }, end: { dateTime: new Date(start + 60000).toISOString() } },
    ] }, { status: google.eventsResponse });
  });

  async function start() {
    const info = await first.mutation(pub.connectApp, { account: subject });
    if (!info.ok || !info.url || !info.requestId || !info.verifier) throw new Error("Missing synthetic challenge");
    const url = new URL(info.url);
    const state = url.searchParams.get("state")!;
    const finish = { requestId: info.requestId as Id<"oauthStates">, verifier: info.verifier, account: subject };
    return { state, finish, url };
  }
  async function stage() {
    const attempt = await start();
    expect(await t.action(pub.exchange, { state: attempt.state, code: "temporary-test-code" })).toEqual({ ok: true, returnTo: APP_RETURN });
    return attempt;
  }
  async function seed(activeFor = 3_600_000) {
    const tokenRef = await encrypt(JSON.stringify({ access: "fixture-access", refresh: "fixture-refresh", expiresAt: Date.now() + activeFor }));
    return t.run((ctx) => ctx.db.insert("connections", {
      creatorId: a, status: "connected", provider: "google_calendar", tokenRef, calendarIds: [google.primary],
      calendars: [{ id: google.primary, selected: true, name: "My calendar" }], updatedAt: Date.now(),
    }));
  }
  const connection = () => t.query(priv.connection, { creatorId: a });
  const imports = () => t.run((ctx) => ctx.db.query("calendarEvents").collect());
  const sync = () => t.action(internal.calendar.sync.syncOne, { creatorId: a });
  return { t, first, second, a, b, log, google, start, stage, seed, connection, imports, sync };
}

describe("proof-bound consent", () => {
  it("stages only encrypted code and requires both a matching Clerk identity and the phone's verifier", async () => {
    const s = await world();
    expect((await s.second.mutation(pub.connectApp, { account: subject })).ok).toBe(false);
    const { state, finish, url } = await s.stage();
    expect(url.searchParams.get("include_granted_scopes")).toBe("false");
    expect(url.searchParams.get("scope")?.includes("gmail")).toBe(false);
    const request = await s.t.run((ctx) => ctx.db.get(finish.requestId));
    const stored = JSON.stringify(request);
    expect(!!request?.calendar?.pendingCode && ![state, finish.verifier, "temporary-test-code"].some((v) => stored.includes(v))).toBe(true);
    expect((await s.t.action(pub.exchange, { state, code: "replay" })).ok).toBe(false);
    expect((await s.t.action(pub.finishApp, finish)).ok).toBe(false);
    expect((await s.second.action(pub.finishApp, finish)).ok).toBe(false);
    expect((await s.first.action(pub.finishApp, { ...finish, verifier: "a".repeat(43) })).ok).toBe(false);
    expect(s.log).toEqual([]);
    expect(await s.connection()).toBeNull();
    expect((await s.first.action(pub.finishApp, finish)).ok).toBe(true);
    expect(s.google.returnedCodeVerifier === finish.verifier).toBe(true);
    expect(s.log).toEqual(["token", "list"]);
    expect((await s.first.action(pub.finishApp, finish)).ok).toBe(false);
    const status = await s.first.query(pub.statusApp, { account: subject });
    expect(status?.status).toBe("connected");
    expect(status?.calendars.filter((c) => c.selected).map((c) => c.id)).toEqual([s.google.primary]);
    expect(JSON.stringify(status)).not.toMatch(/tokenRef|fixture-access|fixture-refresh|pendingCode/);
    expect(await s.second.query(pub.statusApp, { account: subject })).toBeNull();
    await s.t.finishAllScheduledFunctions(vi.runAllTimers);
    expect((await s.imports()).map((event) => event.creatorId)).toEqual([s.a]);
    expect(s.google.violations).toBe(0);
  });

  it("web callbacks require the issuing Clerk account and a verifier, with one completion", async () => {
    const s = await world();
    const request = await s.first.mutation(pub.issueState, {});
    const input = { state: request.token, code: "web-example", verifier: request.verifier };
    expect((await s.t.action(pub.exchange, input)).ok).toBe(false);
    expect((await s.first.action(pub.exchange, { ...input, verifier: undefined })).ok).toBe(false);
    expect((await s.second.action(pub.exchange, input)).ok).toBe(false);
    expect(s.log).toEqual([]);
    expect(await s.first.action(pub.exchange, input)).toEqual({ ok: true, returnTo: WEB_RETURN });
    expect((await s.first.action(pub.exchange, input)).ok).toBe(false);
    expect(s.log).toEqual(["token", "list"]);
  });

  it("rejects superseded, declined, canceled, expired and disconnected attempts before Google", async () => {
    const s = await world();
    const earlier = await s.start(), latest = await s.start();
    expect((await s.t.action(pub.exchange, { state: earlier.state, code: "delayed" })).ok).toBe(false);
    expect(await s.t.action(pub.decline, { state: latest.state })).toEqual({ returnTo: APP_RETURN });
    expect((await s.t.action(pub.exchange, { state: latest.state, code: "delayed" })).ok).toBe(false);
    const canceled = await s.stage();
    await s.first.mutation(pub.cancelApp, { requestId: canceled.finish.requestId, account: subject });
    expect((await s.first.action(pub.finishApp, canceled.finish)).ok).toBe(false);
    const pending = await s.stage();
    expect((await s.first.action(pub.disconnect, { account: subject })).ok).toBe(true);
    expect((await s.first.action(pub.finishApp, pending.finish)).ok).toBe(false);
    const late = await s.stage();
    await s.t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await s.t.run((ctx) => ctx.db.get(late.finish.requestId))).toBeNull();
    expect((await s.first.action(pub.finishApp, late.finish)).ok).toBe(false);
    expect(s.log).toEqual([]);
  });

  it("fails closed on partial or combined grants, absent refresh, unknown primary and wrong account repair", async () => {
    const s = await world();
    await s.seed();
    const original = await s.connection();
    for (const scenario of ["partial", "extra", "missing", "unknown", "switched"]) {
      s.google.exchangeScope = scenario === "partial" ? GOOGLE_SCOPES[0] : GOOGLE_SCOPES.join(" ") + (scenario === "extra" ? " gmail.send" : "");
      s.google.refresh = scenario !== "missing";
      s.google.primaryPresent = scenario !== "unknown";
      if (scenario === "switched") s.google.primary = "different@example.invalid";
      const attempt = await s.stage();
      expect((await s.first.action(pub.finishApp, attempt.finish)).ok, scenario).toBe(false);
      expect(JSON.stringify(await s.connection()) === JSON.stringify(original)).toBe(true);
    }
    expect(s.log).not.toContain("revoke");
    expect(s.google.violations).toBe(0);
  });

  it("a pending grant cannot reconnect a deleting account", async () => {
    const s = await world();
    const attempt = await s.stage();
    expect((await s.first.mutation(api.account.deletion.requestDelete, { confirm: "DELETE" })).ok).toBe(true);
    expect((await s.first.action(pub.finishApp, attempt.finish)).ok).toBe(false);
    expect((await s.first.mutation(pub.connectApp, { account: subject })).ok).toBe(false);
    expect(await s.first.query(pub.statusApp, { account: subject })).toBeNull();
    expect(s.log).toEqual([]);
  });
});

describe("generation checks against late responses", () => {
  it("drops an in-flight exchange after disconnect with a body-only provider revoke", async () => {
    const s = await world(), waiting = barrier();
    const attempt = await s.stage();
    s.google.onList = waiting.pause;
    const completion = s.first.action(pub.finishApp, attempt.finish);
    await waiting.entered;
    expect((await s.first.action(pub.disconnect, {})).ok).toBe(true);
    waiting.resume();
    expect((await completion).ok).toBe(false);
    expect(await s.connection()).toBeNull();
    expect(s.log).toEqual(["token", "list", "revoke"]);
    expect(s.google.revokedInBody).toBe(true);
  });

  it("discards a refresh after disconnect without reviving the token or calling the calendar", async () => {
    const s = await world(), waiting = barrier();
    await s.seed(-1);
    s.google.onToken = waiting.pause;
    const syncing = s.sync();
    await waiting.entered;
    expect((await s.first.action(pub.disconnect, {})).ok).toBe(true);
    waiting.resume();
    expect((await syncing).ok).toBe(false);
    expect((await s.connection())?.status).toBe("disconnected");
    expect((await s.connection())?.tokenRef).toBeUndefined();
    expect(s.log).toEqual(["token", "revoke"]);
  });

  it("discards a page after disconnect, leaving no calendar data, model work or outbound message", async () => {
    const s = await world(), waiting = barrier();
    await s.seed();
    s.google.onEvents = waiting.pause;
    const syncing = s.sync();
    await waiting.entered;
    expect((await s.first.action(pub.disconnect, {})).ok).toBe(true);
    waiting.resume();
    expect((await syncing).ok).toBe(false);
    expect((await s.connection())?.status).toBe("disconnected");
    expect(await s.imports()).toHaveLength(0);
    expect(await s.t.run((ctx) => ctx.db.query("signals").collect())).toHaveLength(0);
    expect(await s.t.run((ctx) => ctx.db.query("messages").collect())).toHaveLength(0);
    expect(s.log).toEqual(["events", "revoke"]);
  });

  it("new selections invalidate delayed imports, disconnects and stale callbacks", async () => {
    const s = await world();
    await s.seed();
    const current = (await s.connection())!;
    const grant = generation(current);
    expect((await s.first.mutation(pub.selectCalendars, { ids: [s.google.primary], grant })).ok).toBe(true);
    expect((await s.first.action(pub.disconnect, { account: subject, grant })).ok).toBe(false);
    const next = generation((await s.connection())!);
    expect((await s.second.action(pub.disconnect, { account: subject, grant: next })).ok).toBe(false);
    expect((await s.t.action(internal.calendar.sync.syncOne, { creatorId: s.a, grant })).ok).toBe(false);
    expect(await s.t.mutation(priv.patchConnection, { id: current._id, grant, status: "needs_reconnect" })).toBe(false);
    expect((await s.connection())?.status).toBe("connected");
    expect(await s.t.mutation(internal.calendar.sync.notifyChanges, { creatorId: s.a, grant, body: "Synthetic", dedupeKey: "stale" })).toEqual({ sent: false });
    expect(s.log).toEqual([]);
  });

  it("never reuses a retained historical event ID against a different calendar", async () => {
    const s = await world();
    await s.seed();
    const grant = generation((await s.connection())!);
    for (const calendarId of ["other@example.invalid", "primary"]) {
      const now = Date.now();
      const blockId = await s.t.run((ctx) => ctx.db.insert("calendarBlocks", {
        creatorId: s.a, status: "confirmed", kind: "film", title: "Past shoot",
        start: now - 90_000, end: now - 60_000, consentAt: now - 120_000, createdAt: now - 180_000,
        externalEventId: "old-event", calendarId,
      }));
      expect(await s.t.query(internal.calendar.blocks.writeAllowed, { blockId, grant, rev: 0, event: "old-event" })).toBe(false);
    }
    expect(s.log).toEqual([]);
  });

  it("a late Google insert cannot recreate the remote link on a disconnected block", async () => {
    const s = await world(), waiting = barrier();
    await s.seed();
    const now = Date.now();
    const id = await s.t.run((ctx) => ctx.db.insert("calendarBlocks", {
      creatorId: s.a, status: "confirmed", kind: "film", title: "Film synthetic session",
      start: now + 90_000, end: now + 300_000, consentAt: now, createdAt: now,
    }));
    s.google.onCreate = waiting.pause;
    const write = s.t.action(internal.calendar.blocks.confirm, { blockId: id });
    await waiting.entered;
    expect((await s.first.action(pub.disconnect, {})).ok).toBe(true);
    waiting.resume();
    expect((await write).ok).toBe(false);
    expect((await s.t.run((ctx) => ctx.db.get(id)))?.externalEventId).toBeUndefined();
    expect(s.log).toEqual(["create", "revoke", "remove"]);
  });

  it("retries transient attention, handles revoked access and clears private imports until recovery", async () => {
    const s = await world();
    await s.seed();
    s.google.eventsResponse = 503;
    expect((await s.sync()).ok).toBe(false);
    expect((await s.connection())?.status).toBe("attention");
    expect((await s.t.query(internal.calendar.sync.connectedCreators, {})).map((p) => p.creatorId)).toEqual([s.a]);
    s.google.eventsResponse = 200;
    expect((await s.sync()).ok).toBe(true);
    expect((await s.connection())?.status).toBe("connected");
    const event = (await s.imports())[0];
    await s.t.run(async (ctx) => {
      await ctx.db.patch(event._id, { class: "filmable" });
      const data = { calendarId: "device", externalId: "device:fixture", title: "", start: event.start, end: event.end,
        class: "private" as const, classifiedBy: "code" as const, status: "active" as const, recurring: false,
        allDay: false, createdAt: Date.now(), updatedAt: Date.now() };
      await ctx.db.insert("calendarEvents", { ...data, creatorId: s.a });
      await ctx.db.insert("calendarEvents", { ...data, creatorId: s.b, calendarId: "primary", externalId: "sample-event" });
    });
    expect(await s.t.mutation(internal.calendar.sync.writeSignals, { creatorId: s.a, timezone: "UTC", now: Date.now() })).toBe(1);
    s.google.eventsResponse = 401;
    expect((await s.sync()).ok).toBe(false);
    const invalid = (await s.connection())!;
    expect(invalid.status).toBe("needs_reconnect");
    expect(invalid.tokenRef).toBeUndefined();
    expect(await s.t.query(internal.calendar.sync.connectedCreators, {})).toEqual([]);
    expect((await s.imports()).map((r) => [r.creatorId, r.externalId])).toEqual([[s.a, "device:fixture"], [s.b, "sample-event"]]);
    expect(await s.t.run((ctx) => ctx.db.query("signals").collect())).toHaveLength(0);
    expect((await s.first.action(pub.disconnect, { account: subject, grant: generation(invalid) })).ok).toBe(true);
    expect((await s.connection())?.status).toBe("disconnected");
    expect(s.google.violations).toBe(0);
  });

  it("compares the right token after a refresh and distinguishes revocation from temporary quota", async () => {
    const s = await world();
    await s.seed(-1);
    s.google.eventsResponse = 403;
    expect((await s.sync()).ok).toBe(false);
    expect((await s.connection())?.status).toBe("attention");
    expect(!!(await s.connection())?.tokenRef).toBe(true);
    expect(s.log).toEqual(["token", "events"]);
    s.google.eventsResponse = 200;
    expect((await s.sync()).ok).toBe(true);
    expect((await s.connection())?.status).toBe("connected");
    vi.setSystemTime(Date.now() + 3_700_000);
    s.google.eventsResponse = 401;
    expect((await s.sync()).ok).toBe(false);
    expect((await s.connection())?.status).toBe("needs_reconnect");
    expect((await s.connection())?.tokenRef).toBeUndefined();
    expect(await s.imports()).toHaveLength(0);
  });

  it("client configuration errors preserve prior access but an invalid grant cannot be reused", async () => {
    const s = await world();
    await s.seed(-1);
    s.google.tokenResponse = 400;
    s.google.tokenFailure = "invalid_client";
    expect((await s.sync()).ok).toBe(false);
    expect((await s.connection())?.status).toBe("attention");
    expect(!!(await s.connection())?.tokenRef).toBe(true);
    s.google.tokenFailure = "invalid_grant";
    expect((await s.sync()).ok).toBe(false);
    expect((await s.connection())?.status).toBe("needs_reconnect");
    expect((await s.connection())?.tokenRef).toBeUndefined();
    expect(s.log).toEqual(["token", "token"]);
  });

  it("never routes a real credential to an eval override or a fake credential to Google", () => {
    expect(calendarBase("ordinary-fixture")).toBe("https://www.googleapis.com/calendar/v3");
    expect(() => calendarBase("fake-access")).toThrow(/fixture/);
    vi.stubEnv("GOOGLE_CALENDAR_BASE_URL", origin + "/fake/gcal");
    expect(calendarBase("fake-access")).toBe(origin + "/fake/gcal");
    vi.stubEnv("ENVIRONMENT_NAME", "production");
    expect(() => calendarBase("fake-access")).toThrow(/fixture/);
  });
});
