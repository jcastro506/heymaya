/**
 * A public Google callback can stage an encrypted code. Only the initiating app
 * or browser, with its original PKCE verifier and the same authenticated creator,
 * can exchange it. Disconnect invalidates pending requests before any network work.
 */
import { v } from "convex/values";
import { action, internalQuery, query, type ActionCtx, type MutationCtx, type QueryCtx } from "../_generated/server";
import { internalMutation, mutation } from "../lib/functions";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { decrypt, encrypt } from "../lib/encryption";
import { creatorForIdentity } from "../core/identity";
import { buildAuthUrl, deleteEvent, exchangeCode, listCalendars, refreshAccessToken, revokeToken, GoogleCalendarApiError } from "../integrations/google/calendar";
import { clearGoogleImports, connectionFor, currentGrant, eligible, generation, invalidateCalendarRequests, sufficientScope, usable } from "./googleAccess";

const STATE_TTL_MS = 15 * 60_000;
const CODE_TTL_MS = 2 * 60_000;
const URL_SAFE = /^[a-zA-Z0-9_-]{43}$/;
const UNAVAILABLE = "Google Calendar isn't available right now. Try again later.";
const STALE = "Open Maya and start connecting again.";
const WRONG_ACCOUNT = "Choose your previous Google account or disconnect it first in Settings.";

interface TokenBundle { access: string; refresh?: string; expiresAt: number; scope?: string }
type Mode = "app" | "web";
type Start = { token: string; verifier: string; requestId: Id<"oauthStates">; url: string };
type Claim = { requestId: Id<"oauthStates">; creatorId: Id<"creators">; mode: Mode; returnTo: string; redirectUri: string };
type Completion = { ok: true; returnTo: string } | { ok: false; reason: string; returnTo?: string };

function base64url(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

async function digest(value: string) {
  return base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))));
}

function random() {
  return base64url(crypto.getRandomValues(new Uint8Array(32)));
}

export function calendarRedirectUri(env: Record<string, string | undefined> = process.env): string {
  return env.GOOGLE_CALENDAR_REDIRECT_URI || (env.APP_URL || "https://hey-maya.ai").replace(/\/+$/, "") + "/api/google-calendar/callback";
}

export const APP_RETURN = "/o/billing?state=calendar_pending&auto=1";
export const WEB_RETURN = "/o/billing?state=calendar";

function configured() {
  const { GOOGLE_CLIENT_ID: clientId, GOOGLE_CLIENT_SECRET: clientSecret, ENCRYPTION_KEY: key } = process.env;
  if (!clientId || !clientSecret || !key) return null;
  try {
    const uri = new URL(calendarRedirectUri());
    const local = process.env.ENVIRONMENT_NAME === "local" && ["localhost", "127.0.0.1"].includes(uri.hostname);
    if ((uri.protocol !== "https:" && !(local && uri.protocol === "http:"))
        || uri.username || uri.password || uri.search || uri.hash || uri.pathname !== "/api/google-calendar/callback") return null;
    return { clientId, clientSecret, redirectUri: uri.href };
  } catch { return null; }
}

async function issue(ctx: MutationCtx, creatorId: Id<"creators">, mode: Mode): Promise<Start | null> {
  const config = configured();
  const now = Date.now();
  if (!config || ((await connectionFor(ctx, creatorId))?.calendarCleanupUntil ?? 0) > now) return null;
  const token = random(), verifier = random(), challenge = await digest(verifier);
  const { redirectUri, clientId } = config;
  // Only the most recent consent screen for this creator can ever complete.
  await invalidateCalendarRequests(ctx, creatorId);
  const requestId = await ctx.db.insert("oauthStates", {
    creatorId, provider: "google", token: await digest(token), calendar: { mode, challenge },
    returnTo: mode === "app" ? APP_RETURN : WEB_RETURN, redirectUri,
    expiresAt: now + STATE_TTL_MS, createdAt: now,
  });
  return { token, verifier, requestId, url: buildAuthUrl({ clientId, redirectUri, state: token, challenge }) };
}

export const issueState = mutation({
  args: {},
  handler: async (ctx): Promise<Start> => {
    const c = await creatorForIdentity(ctx);
    if (!eligible(c)) throw new Error("Sign in first.");
    const result = await issue(ctx, c._id, "web");
    if (!result) throw new Error(UNAVAILABLE);
    return result;
  },
});

export const connectApp = mutation({
  args: { account: v.optional(v.string()) },
  handler: async (ctx, { account }): Promise<{ ok: boolean; url?: string; verifier?: string; requestId?: string; reason?: string }> => {
    const c = await creatorForIdentity(ctx);
    if (!eligible(c) || c.clerkUserId !== account) return { ok: false, reason: STALE };
    const request = await issue(ctx, c._id, "app");
    if (!request) return { ok: false, reason: UNAVAILABLE };
    return { ok: true, url: request.url, verifier: request.verifier, requestId: request.requestId };
  },
});

export const expirePending = internalMutation({
  args: { id: v.id("oauthStates") },
  handler: async (ctx, { id }): Promise<void> => {
    const row = await ctx.db.get(id);
    if (row?.provider === "google" && row.expiresAt <= Date.now()) await ctx.db.delete(id);
  },
});

/** The first callback consumes state even on refusal. A web callback needs the
 * same Clerk login and browser cookie. An app callback gets no provider access. */
export const claimState = internalMutation({
  args: { token: v.string(), code: v.optional(v.string()), verifier: v.optional(v.string()) },
  handler: async (ctx, a): Promise<Claim | null> => {
    if (!URL_SAFE.test(a.token)) return null;
    const hash = await digest(a.token);
    const row = await ctx.db.query("oauthStates").withIndex("by_token", (q) => q.eq("token", hash)).unique();
    const now = Date.now();
    if (!row || row.provider !== "google" || !row.calendar || row.claimedAt !== undefined
        || row.expiresAt <= now || !row.redirectUri || !eligible(await ctx.db.get(row.creatorId))) return null;
    const mode = row.calendar.mode;
    if (mode === "web" && ((await creatorForIdentity(ctx))?._id !== row.creatorId
        || !a.verifier || !URL_SAFE.test(a.verifier) || await digest(a.verifier) !== row.calendar.challenge)) return null;
    if (a.code && a.code.length <= 4096) {
      const expiresAt = Math.min(row.expiresAt, now + CODE_TTL_MS);
      await ctx.db.patch(row._id, { claimedAt: now, expiresAt, calendar: { ...row.calendar, pendingCode: await encrypt(a.code) } });
      await ctx.scheduler.runAt(expiresAt, internal.calendar.oauth.expirePending, { id: row._id });
    } else {
      await ctx.db.delete(row._id);
    }
    return { requestId: row._id, creatorId: row.creatorId, mode, redirectUri: row.redirectUri, returnTo: mode === "app" ? APP_RETURN : WEB_RETURN };
  },
});

export const decline = action({
  args: { state: v.string(), verifier: v.optional(v.string()) },
  handler: async (ctx, a): Promise<{ returnTo: string | null }> => {
    const claim = await ctx.runMutation(internal.calendar.oauth.claimState, { token: a.state, verifier: a.verifier });
    return { returnTo: claim?.returnTo ?? null };
  },
});

const finishArgs = { requestId: v.id("oauthStates"), verifier: v.string(), account: v.optional(v.string()) };
type Finish = { requestId: Id<"oauthStates">; verifier: string; account?: string };

export const authorizeExchange = internalMutation({
  args: { ...finishArgs, mode: v.union(v.literal("app"), v.literal("web")) },
  handler: async (ctx, a): Promise<{ codeRef: string; creatorId: Id<"creators">; redirectUri: string } | null> => {
    const c = await creatorForIdentity(ctx);
    const row = await ctx.db.get(a.requestId);
    if (!eligible(c) || !row || row.creatorId !== c._id || row.provider !== "google" || row.calendar?.mode !== a.mode
        || !row.calendar.pendingCode || !row.redirectUri || row.expiresAt <= Date.now() || row.calendar.exchanging
        || (a.mode === "app" && c.clerkUserId !== a.account)
        || !URL_SAFE.test(a.verifier) || await digest(a.verifier) !== row.calendar.challenge) return null;
    await ctx.db.patch(row._id, { calendar: { mode: a.mode, challenge: row.calendar.challenge, exchanging: true } });
    return { codeRef: row.calendar.pendingCode, creatorId: c._id, redirectUri: row.redirectUri };
  },
});

export const cancelApp = mutation({
  args: { requestId: v.id("oauthStates"), account: v.string() },
  handler: async (ctx, a): Promise<void> => {
    const c = await creatorForIdentity(ctx);
    const row = await ctx.db.get(a.requestId);
    if (c && c.clerkUserId === a.account && row?.creatorId === c._id && row.provider === "google" && row.calendar?.mode === "app") {
      await ctx.db.delete(row._id);
    }
  },
});

/** No refresh token is ever copied from another grant. Partial scopes and an
 * unidentified calendar are rejected while the previous connection stays intact. */
async function complete(ctx: ActionCtx, input: Finish, mode: Mode): Promise<Completion> {
  const config = configured();
  const failure = (reason: string): Completion => ({ ok: false, reason, returnTo: mode === "app" ? APP_RETURN : WEB_RETURN });
  if (!config) return failure(UNAVAILABLE);
  const claim = await ctx.runMutation(internal.calendar.oauth.authorizeExchange, { ...input, mode });
  if (!claim || claim.redirectUri !== config.redirectUri) return failure(STALE);
  let rejected: string | undefined;
  try {
    const tokens = await exchangeCode({
      code: await decrypt(claim.codeRef), verifier: input.verifier, redirectUri: claim.redirectUri,
      clientId: config.clientId, clientSecret: config.clientSecret,
    });
    rejected = tokens.refresh_token ?? tokens.access_token;
    if (!sufficientScope(tokens.scope) || !tokens.refresh_token) return failure("Grant both Calendar permissions and try again.");
    const list = await listCalendars(tokens.access_token);
    const primary = list.find((entry) => entry.primary === true && entry.id && entry.id !== "primary");
    if (!primary) return failure("Google couldn't confirm your primary calendar.");
    const calendars = list.filter((entry) => entry.id).map((entry) => ({
      id: entry.id, name: entry.summary || entry.id, selected: entry.id === primary.id,
    }));
    const bundle: TokenBundle = {
      access: tokens.access_token, refresh: tokens.refresh_token,
      expiresAt: Date.now() + (tokens.expires_in ?? 3600) * 1000, scope: tokens.scope,
    };
    const outcome = await ctx.runMutation(internal.calendar.oauth.storeConnection, {
      creatorId: claim.creatorId, requestId: input.requestId, tokenRef: await encrypt(JSON.stringify(bundle)),
      calendars, primary: primary.id,
    });
    if (outcome !== "saved") return failure(outcome === "different" ? WRONG_ACCOUNT : STALE);
    rejected = undefined;
    return { ok: true, returnTo: mode === "app" ? APP_RETURN : WEB_RETURN };
  } catch {
    return failure("Google Calendar didn't connect. Please try again.");
  } finally {
    if (rejected) {
      // A project-wide revocation can damage a grant retained by this creator.
      const safe = await ctx.runMutation(internal.calendar.oauth.discardExchange, {
        creatorId: claim.creatorId, requestId: input.requestId,
      });
      if (safe) await revokeToken(rejected);
    }
  }
}

export const discardExchange = internalMutation({
  args: { creatorId: v.id("creators"), requestId: v.id("oauthStates") },
  handler: async (ctx, a): Promise<boolean> => {
    const attempt = await ctx.db.get(a.requestId);
    if (attempt?.creatorId === a.creatorId && attempt.provider === "google") await ctx.db.delete(attempt._id);
    const pending = await ctx.db.query("oauthStates").withIndex("by_creator", (q) => q.eq("creatorId", a.creatorId)).collect();
    if (pending.some((r) => r.provider === "google" && r.expiresAt > Date.now())) return false;
    const current = await connectionFor(ctx, a.creatorId);
    return !current || current.status === "disconnected";
  },
});

export const exchange = action({
  args: { state: v.string(), code: v.string(), verifier: v.optional(v.string()) },
  handler: async (ctx, a): Promise<Completion> => {
    if (!a.code || a.code.length > 4096) return { ok: false, reason: STALE };
    const claim = await ctx.runMutation(internal.calendar.oauth.claimState, {
      token: a.state, code: a.code, verifier: a.verifier,
    });
    if (!claim) return { ok: false, reason: STALE };
    if (claim.mode === "app") return { ok: true, returnTo: APP_RETURN };
    return await complete(ctx, { requestId: claim.requestId, verifier: a.verifier ?? "" }, "web");
  },
});

export const finishApp = action({
  args: finishArgs,
  handler: async (ctx, a): Promise<Completion> => await complete(ctx, a, "app"),
});

export const storeConnection = internalMutation({
  args: {
    creatorId: v.id("creators"), requestId: v.id("oauthStates"), tokenRef: v.string(), primary: v.string(),
    calendars: v.array(v.object({ id: v.string(), name: v.string(), selected: v.boolean() })),
  },
  handler: async (ctx, a): Promise<"saved" | "different" | "stale"> => {
    const now = Date.now();
    const request = await ctx.db.get(a.requestId);
    const creator = await creatorForIdentity(ctx);
    if (!eligible(creator) || creator._id !== a.creatorId || !request || request.provider !== "google"
        || request.creatorId !== creator._id || request.expiresAt <= now || !request.calendar?.exchanging) return "stale";
    const existing = await connectionFor(ctx, a.creatorId);
    if ((existing?.calendarCleanupUntil ?? 0) > now) return "stale";
    let calendars = a.calendars;
    if (existing && existing.status !== "disconnected") {
      // Older grants did not store primary explicitly. Only a positive identity
      // match can preserve event IDs. Otherwise require an explicit disconnect.
      const oldPrimary = existing.calendarPrimary ?? (existing.calendars?.length === 1 ? existing.calendars[0].id : undefined);
      if (!oldPrimary || oldPrimary !== a.primary) return "different";
      const selected = existing.calendarIds;
      if (selected?.length && selected.some((id) => calendars.some((item) => item.id === id))) {
        calendars = calendars.map((item) => ({ ...item, selected: selected.includes(item.id) }));
      }
    }
    const calendarIds = calendars.filter((item) => item.selected).map((item) => item.id);
    if (calendarIds.length === 0) return "stale";
    await clearGoogleImports(ctx, a.creatorId, new Set(calendarIds));
    const calendarGeneration = crypto.randomUUID();
    const patch = {
      provider: "google_calendar" as const, status: "connected" as const, tokenRef: a.tokenRef,
      calendars, calendarIds, calendarGeneration, calendarPrimary: a.primary, calendarCleanupUntil: undefined,
      lastSyncedAt: undefined, detail: undefined, updatedAt: now,
    };
    if (existing) await ctx.db.patch(existing._id, patch);
    else await ctx.db.insert("connections", { creatorId: a.creatorId, ...patch });
    await ctx.db.delete(request._id);
    await ctx.scheduler.runAfter(0, internal.calendar.sync.syncOne, { creatorId: a.creatorId, grant: calendarGeneration });
    await ctx.scheduler.runAfter(0, internal.calendar.blocks.backfillGoogle, { creatorId: a.creatorId, grant: calendarGeneration });
    return "saved";
  },
});

export const connection = internalQuery({
  args: { creatorId: v.id("creators") },
  handler: async (ctx, a): Promise<Doc<"connections"> | null> => connectionFor(ctx, a.creatorId),
});

export const current = internalQuery({
  args: { creatorId: v.id("creators"), grant: v.string() },
  handler: async (ctx, a): Promise<boolean> => currentGrant(ctx, a.creatorId, a.grant),
});

/** Compare the generation on every write. A late refresh or sync can never
 * re-enable a disconnected grant or replace a newer token. */
export const patchConnection = internalMutation({
  args: {
    id: v.id("connections"), grant: v.string(), expectedToken: v.optional(v.string()),
    tokenRef: v.optional(v.string()), lastSyncedAt: v.optional(v.number()),
    status: v.optional(v.union(v.literal("connected"), v.literal("attention"), v.literal("needs_reconnect"))),
  },
  handler: async (ctx, a): Promise<boolean> => {
    const conn = await ctx.db.get(a.id);
    if (!usable(conn) || generation(conn) !== a.grant || !eligible(await ctx.db.get(conn.creatorId))
        || (a.expectedToken !== undefined && conn.tokenRef !== a.expectedToken)) return false;
    const patch: Partial<Doc<"connections">> = { updatedAt: Date.now() };
    if (a.status) {
      patch.status = a.status;
      patch.detail = a.status === "attention" ? "Google Calendar is temporarily unavailable. Maya will retry."
        : a.status === "needs_reconnect" ? "Reconnect Google Calendar or disconnect it in Settings." : undefined;
    }
    if (a.status === "needs_reconnect") {
      patch.tokenRef = undefined;
      patch.calendarGeneration = crypto.randomUUID();
      await clearGoogleImports(ctx, conn.creatorId);
    } else if (a.tokenRef) patch.tokenRef = a.tokenRef;
    if (a.lastSyncedAt !== undefined) patch.lastSyncedAt = a.lastSyncedAt;
    await ctx.db.patch(conn._id, patch);
    return true;
  },
});

export async function reportGoogleFailure(ctx: ActionCtx, conn: Doc<"connections">, e: unknown) {
  const expired = e instanceof GoogleCalendarApiError && e.accessDenied;
  await ctx.runMutation(internal.calendar.oauth.patchConnection, {
    id: conn._id, grant: generation(conn), expectedToken: conn.tokenRef, status: expired ? "needs_reconnect" : "attention",
  });
}

export type CalendarAccess = { token: string; used: Doc<"connections"> };

export async function ensureAccessToken(ctx: ActionCtx, conn: Doc<"connections">): Promise<CalendarAccess> {
  const current = await ctx.runQuery(internal.calendar.oauth.connection, { creatorId: conn.creatorId });
  if (!usable(current) || generation(current) !== generation(conn)) throw new Error(STALE);
  let bundle: TokenBundle;
  try {
    bundle = JSON.parse(await decrypt(current.tokenRef)) as TokenBundle;
    if (!bundle.access || !Number.isFinite(bundle.expiresAt)) throw new Error();
  } catch {
    await reportGoogleFailure(ctx, current, new GoogleCalendarApiError(401, STALE));
    throw new Error(STALE);
  }
  const grant = generation(current);
  if (!(await ctx.runQuery(internal.calendar.oauth.current, { creatorId: conn.creatorId, grant }))) throw new Error(STALE);
  if (bundle.expiresAt - Date.now() > 60_000) return { token: bundle.access, used: current };
  if (!bundle.refresh) {
    await reportGoogleFailure(ctx, current, new GoogleCalendarApiError(401, STALE));
    throw new Error(STALE);
  }
  const clientId = process.env.GOOGLE_CLIENT_ID, clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret) throw new Error(UNAVAILABLE);
  try {
    const t = await refreshAccessToken({ refreshToken: bundle.refresh, clientId, clientSecret });
    if (t.scope && !sufficientScope(t.scope)) throw new GoogleCalendarApiError(403, STALE);
    const next: TokenBundle = {
      access: t.access_token, refresh: t.refresh_token ?? bundle.refresh,
      expiresAt: Date.now() + (t.expires_in ?? 3600) * 1000, scope: t.scope ?? bundle.scope,
    };
    const tokenRef = await encrypt(JSON.stringify(next));
    const saved = await ctx.runMutation(internal.calendar.oauth.patchConnection, {
      id: current._id, grant, expectedToken: current.tokenRef, tokenRef,
    });
    if (!saved) throw new Error(STALE);
    return { token: next.access, used: { ...current, tokenRef } };
  } catch (e) {
    await reportGoogleFailure(ctx, current, e);
    throw new Error(UNAVAILABLE);
  }
}

async function connectionStatus(ctx: QueryCtx, account?: string) {
  const c = await creatorForIdentity(ctx);
  if (!eligible(c) || (account !== undefined && c.clerkUserId !== account)) return null;
  const conn = await connectionFor(ctx, c._id);
  if (!conn) return { status: "disconnected" as const, calendars: [], lastSyncedAt: null, detail: null, grant: null };
  return { status: conn.status, calendars: conn.calendars ?? [], lastSyncedAt: conn.lastSyncedAt ?? null,
    detail: conn.detail ?? null, grant: generation(conn) };
}

export const status = query({
  args: {},
  handler: async (ctx) => connectionStatus(ctx),
});

export const statusApp = query({
  args: { account: v.string() },
  handler: async (ctx, a) => connectionStatus(ctx, a.account),
});

export const selectCalendars = mutation({
  args: { ids: v.array(v.string()), grant: v.optional(v.string()) },
  handler: async (ctx, a): Promise<{ ok: boolean }> => {
    const c = await creatorForIdentity(ctx);
    if (!eligible(c)) return { ok: false };
    const conn = await connectionFor(ctx, c._id);
    if (!usable(conn) || (a.grant !== undefined && a.grant !== generation(conn))) return { ok: false };
    const calendars = (conn.calendars ?? []).map((k) => ({ ...k, selected: a.ids.includes(k.id) }));
    const calendarIds = calendars.filter((k) => k.selected).map((k) => k.id);
    if (a.ids.some((id) => !calendarIds.includes(id))) return { ok: false };
    await ctx.db.patch(conn._id, { calendars, calendarIds, calendarGeneration: crypto.randomUUID(), updatedAt: Date.now() });
    await clearGoogleImports(ctx, c._id, new Set(calendarIds));
    return { ok: true };
  },
});

export const meForAction = internalQuery({
  args: { account: v.optional(v.string()) },
  handler: async (ctx, { account }): Promise<Id<"creators"> | null> => {
    const c = await creatorForIdentity(ctx);
    return c && (account === undefined || c.clerkUserId === account) ? c._id : null;
  },
});

export const disconnect = action({
  args: { account: v.optional(v.string()), grant: v.optional(v.string()) },
  handler: async (ctx, a): Promise<{ ok: boolean }> => {
    const me = await ctx.runQuery(internal.calendar.oauth.meForAction, { account: a.account });
    if (!me) return { ok: false };
    return { ok: await disconnectFor(ctx, me, a.grant) };
  },
});

type Retired = { tokenRef?: string; generation?: string; events: Array<{ calendarId: string; eventId: string }> };

/** Clear local access, in-flight consent, event identities and imports atomically.
 * Remote cleanup receives only the detached grant and the events that went with it. */
export const forget = internalMutation({
  args: { creatorId: v.id("creators"), grant: v.optional(v.string()) },
  handler: async (ctx, a): Promise<Retired | null> => {
    const conn = await connectionFor(ctx, a.creatorId);
    if (a.grant !== undefined && (!conn || generation(conn) !== a.grant)) return null;
    await invalidateCalendarRequests(ctx, a.creatorId);
    await clearGoogleImports(ctx, a.creatorId);
    if (!conn || conn.status === "disconnected") return { events: [] };
    const now = Date.now();
    const events: Retired["events"] = [];
    const blocks = await ctx.db.query("calendarBlocks").withIndex("by_creator", (q) => q.eq("creatorId", a.creatorId).gte("start", now)).collect();
    for (const b of blocks) {
      if (!b.externalEventId) continue;
      if (b.consentAt && b.status !== "deleted") {
        events.push({ calendarId: b.calendarId ?? conn.calendarIds?.[0] ?? "primary", eventId: b.externalEventId });
      }
      await ctx.db.patch(b._id, { externalEventId: undefined, calendarId: undefined, rev: (b.rev ?? 0) + 1 });
    }
    const retired = crypto.randomUUID();
    await ctx.db.patch(conn._id, {
      status: "disconnected", tokenRef: undefined, calendars: [], calendarIds: [], detail: undefined,
      calendarPrimary: undefined, calendarGeneration: retired, calendarCleanupUntil: conn.tokenRef ? now + 90_000 : undefined,
      watchChannels: undefined, syncToken: undefined, lastSyncedAt: undefined, updatedAt: now,
    });
    return { tokenRef: conn.tokenRef, generation: retired, events };
  },
});

export const endCleanup = internalMutation({
  args: { creatorId: v.id("creators"), retired: v.string() },
  handler: async (ctx, a): Promise<void> => {
    const conn = await connectionFor(ctx, a.creatorId);
    if (conn?.status === "disconnected" && generation(conn) === a.retired) {
      await ctx.db.patch(conn._id, { calendarCleanupUntil: undefined });
    }
  },
});

export async function disconnectFor(ctx: ActionCtx, creatorId: Id<"creators">, grant?: string): Promise<boolean> {
  const retired = await ctx.runMutation(internal.calendar.oauth.forget, { creatorId, grant });
  if (!retired) return false;
  if (!retired.tokenRef || !retired.generation) return true;
  const deadline = Date.now() + 45_000;
  try {
    const bundle = JSON.parse(await decrypt(retired.tokenRef)) as TokenBundle;
    let access = bundle.access;
    let revoke = bundle.refresh ?? access;
    try {
      const clientId = process.env.GOOGLE_CLIENT_ID, clientSecret = process.env.GOOGLE_CLIENT_SECRET;
      if (retired.events.length && bundle.expiresAt <= Date.now() + 60_000 && clientId && clientSecret && bundle.refresh) {
        const result = await refreshAccessToken({ refreshToken: bundle.refresh, clientId, clientSecret });
        access = result.access_token;
        revoke = result.refresh_token ?? revoke;
      }
      for (let i = 0; i < retired.events.length && Date.now() < deadline; i += 6) {
        await Promise.allSettled(retired.events.slice(i, i + 6).map((event) => deleteEvent(access, event)));
      }
    } finally {
      await revokeToken(revoke);
    }
  } catch {
    // A revoked or unreadable grant may leave Google copies. Local access stays closed.
  } finally {
    await ctx.runMutation(internal.calendar.oauth.endCleanup, { creatorId, retired: retired.generation });
  }
  return true;
}
