/**
 * Zernio, the read half (plan §6 Sprint 4, §12 own-account connections). One
 * transport (bearer, retry on 429/5xx, timeouts), the endpoints a connection needs
 * (profile, connect URL, accounts, health, analytics, follower stats, delete account
 * and profile, webhook subscription) and the HMAC verifier. Adapted from the legacy
 * integration (salvage verdict ADAPT) with the 2026-06-07 bugs in mind: the webhook
 * is the authoritative path, the per-creator profile id is persisted, and accounts
 * never land on the Default profile. Publishing is deliberately absent.
 */

const DEFAULT_BASE_URL = "https://zernio.com";
const TIMEOUT_MS = 30_000;
const MAX_ATTEMPTS = 3;

export class ZernioError extends Error {
  constructor(public readonly status: number, public readonly url: string, public readonly body: string) {
    // Logs and health rows get a reason code, never the URL, cursor, OAuth state or provider response.
    super(`Zernio ${status}`);
    this.name = "ZernioError";
  }
}

export interface ZernioClient {
  request<T = unknown>(path: string, opts?: { method?: "GET" | "POST" | "DELETE"; query?: Record<string, string | number | boolean | undefined>; body?: unknown }): Promise<T>;
}

export function zernioClient(apiKey: string, fetchImpl: typeof fetch = fetch, baseUrl = process.env.ZERNIO_BASE_URL ?? DEFAULT_BASE_URL): ZernioClient {
  if (!apiKey) throw new ZernioError(0, baseUrl, "ZERNIO_API_KEY is not set");
  return {
    async request<T>(path: string, opts: { method?: "GET" | "POST" | "DELETE"; query?: Record<string, string | number | boolean | undefined>; body?: unknown } = {}): Promise<T> {
      const url = new URL(path, baseUrl);
      for (const [k, v] of Object.entries(opts.query ?? {})) if (v !== undefined) url.searchParams.set(k, String(v));
      // A lost response to POST can still have created a profile or webhook.
      const attempts = opts.method === "POST" ? 1 : MAX_ATTEMPTS;
      for (let attempt = 1; attempt <= attempts; attempt++) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
        try {
          const res = await fetchImpl(url.toString(), { method: opts.method ?? "GET", redirect: "error", headers: { authorization: `Bearer ${apiKey}`, accept: "application/json", ...(opts.body !== undefined ? { "content-type": "application/json" } : {}) }, body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined, signal: controller.signal });
          if (res.status === 429 || res.status >= 500) {
            const text = await res.text().catch(() => "");
            const retryAfter = Number(res.headers.get("retry-after"));
            if (attempt === attempts || retryAfter > 15) throw new ZernioError(res.status, url.toString(), text);
            await new Promise((r) => setTimeout(r, Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 500 * 2 ** (attempt - 1)));
            continue;
          }
          if (!res.ok) throw new ZernioError(res.status, url.toString(), await res.text().catch(() => ""));
          const text = await res.text();
          return (text ? JSON.parse(text) : undefined) as T;
        } catch (e) {
          if (e instanceof ZernioError) throw e;
          if (attempt === attempts || e instanceof SyntaxError) throw new ZernioError(0, "request", "network or invalid response");
          await new Promise((r) => setTimeout(r, 500 * 2 ** (attempt - 1)));
        } finally {
          clearTimeout(timer);
        }
      }
      throw new ZernioError(0, "request", "exhausted");
    },
  };
}

export type ZernioPlatform = "tiktok";

export interface ZernioAccount { accountId: string; platform: string; username: string | null; needsReconnect: boolean; canFetchAnalytics: boolean; raw: Record<string, unknown> }

/** Rows come back with `accountId` (health) or `_id`/`id` (list); usernames under a few names. Normalise once. */
export function normalizeAccount(row: Record<string, unknown>, hasAnalyticsAccess?: boolean): ZernioAccount | null {
  if (!row || typeof row !== "object") return null;
  const accountId = row.accountId ?? row._id ?? row.id;
  if (typeof accountId !== "string" || !/^[a-zA-Z0-9_-]{1,160}$/.test(accountId)) return null;
  const platform = String(row.platform ?? "").toLowerCase();
  const status = String(row.status ?? row.health ?? "").toLowerCase();
  const explicitDeny = row.canFetchAnalytics === false || row.hasAnalyticsAccess === false ||
    row.analyticsSupported === false || hasAnalyticsAccess === false;
  return {
    accountId, platform,
    // A display name can belong to somebody else. Only a username is a handle.
    username: typeof row.username === "string" ? row.username : null,
    needsReconnect: row.needsReconnect === true || row.needsReconnection === true ||
      row.tokenValid === false || row.isActive === false || Boolean(row.disconnectReason) ||
      ["needs_reconnect", "expired", "disconnected", "revoked"].includes(status) ||
      (status === "error" && row.needsReconnect !== false),
    canFetchAnalytics: !explicitDeny && (row.canFetchAnalytics === true || row.hasAnalyticsAccess === true || hasAnalyticsAccess === true),
    raw: row,
  };
}

function profileRows(rows: unknown, profileId: string, access?: boolean): ZernioAccount[] {
  if (!Array.isArray(rows)) throw new ZernioError(200, "accounts", "missing accounts");
  const seen = new Set<string>();
  return rows.map(row => {
    const account = normalizeAccount(row, access);
    const profile = row?.profileId;
    const owner = typeof profile === "object" && profile ? profile._id ?? profile.id : profile;
    if (!account?.platform || (profile != null && owner !== profileId) || seen.has(account.accountId)) {
      throw new ZernioError(200, "accounts", "unverified account or profile");
    }
    seen.add(account.accountId);
    return account;
  });
}

export async function createProfile(c: ZernioClient, name: string): Promise<{ id: string }> {
  const raw = await c.request<{ profile?: { _id?: string; id?: string } }>("/api/v1/profiles", { method: "POST", body: { name, description: "Maya creator" } });
  const id = raw?.profile?._id ?? raw?.profile?.id;
  if (typeof id !== "string" || !/^[a-zA-Z0-9_-]{1,160}$/.test(id)) throw new ZernioError(200, "/api/v1/profiles", "no profile id in response");
  return { id };
}

/** Request analytics and comments only. TikTok may still show mandatory video permissions. */
export const CONNECT_SCOPES = "analytics,comments";

/** OAuth kickoff for their TikTok. */
export async function connectUrl(c: ZernioClient, platform: ZernioPlatform, profileId: string, redirectUrl: string, reconnectAccountId?: string): Promise<{ authUrl: string; state: string }> {
  const raw = await c.request<{ authUrl?: string; state?: string }>(`/api/v1/connect/${platform}`, { query: { profileId, redirect_url: redirectUrl, scopes: CONNECT_SCOPES, reconnectAccountId } });
  if (!raw?.authUrl) throw new ZernioError(200, `/api/v1/connect/${platform}`, "no authUrl in response");
  const url = new URL(raw.authUrl);
  if (url.protocol !== "https:" || url.username || url.password || url.port ||
      !/(^|\.)(tiktok\.com|zernio\.com|getlate\.dev)$/.test(url.hostname)) {
    throw new ZernioError(200, "connect", "unexpected authorization domain");
  }
  return { authUrl: raw.authUrl, state: raw.state ?? "" };
}

export async function listAccounts(c: ZernioClient, profileId: string): Promise<ZernioAccount[]> {
  type Row = Record<string, unknown>;
  type Page = { accounts?: Row[]; hasAnalyticsAccess?: boolean; pagination?: { pages?: number; page?: number } };
  const accounts: ZernioAccount[] = [], seen = new Set<string>();
  // Never authorize or delete from a partial inventory. page and limit travel together.
  for (let page = 1; page <= 20; page++) {
    const raw = await c.request<Page | Row[]>("/api/v1/accounts", { query: { profileId, page, limit: 50 } });
    const rows = Array.isArray(raw) ? raw : raw?.accounts;
    const meta = Array.isArray(raw) ? undefined : raw?.pagination;
    const pages = meta?.pages ?? 1;
    if (!Number.isSafeInteger(pages) || pages < 0 || pages > 20 || (meta && meta.pages == null) ||
        (meta?.page != null && meta.page !== page) || (page > 1 && pages < page)) {
      throw new ZernioError(200, "accounts", "invalid paging");
    }
    for (const account of profileRows(rows, profileId, Array.isArray(raw) ? undefined : raw?.hasAnalyticsAccess)) {
      if (seen.has(account.accountId)) throw new ZernioError(200, "accounts", "inconsistent paging");
      seen.add(account.accountId);
      accounts.push(account);
    }
    if (page >= pages) return accounts;
  }
  throw new ZernioError(200, "accounts", "incomplete inventory");
}

/**
 * Pure: Zernio's health flags an account "needs reconnect" for ANY missing permission, posting included
 * (2026-11-03: A tester switched posting off on TikTok's screen; their reads worked, the app showed them stuck on
 * "connect" because of `Missing posting permissions: video.publish`). Maya never posts or reads DMs, so a flag
 * whose only issues are posting or messaging permissions, on a token that still reads, is not a reconnect.
 */
export function onlyOptionalMissing(raw: Record<string, unknown>): boolean {
  const issues = Array.isArray(raw.issues) ? raw.issues.map(String) : [];
  if (issues.length === 0) return false;
  if (raw.tokenValid !== true || raw.canFetchAnalytics !== true || raw.disconnectReason ||
      raw.isActive === false || raw.analyticsSupported === false) return false;
  return issues.every(i => /^missing (?:posting|publishing|messaging|direct message|dm) permissions?:?\s*(?:(?:video\.(?:publish|upload)|message[\w.]*)(?:,\s*)?)*$/i.test(i.trim()));
}

export async function accountsHealth(c: ZernioClient, profileId: string): Promise<{ summary: Record<string, number>; accounts: ZernioAccount[] }> {
  const raw = await c.request<{ summary?: Record<string, number>; accounts?: Array<Record<string, unknown>> }>("/api/v1/accounts/health", { query: { profileId } });
  return { summary: raw?.summary ?? {}, accounts: profileRows(raw?.accounts, profileId) };
}

export async function deleteAccount(c: ZernioClient, accountId: string): Promise<void> {
  await c.request(`/api/v1/accounts/${encodeURIComponent(accountId)}`, { method: "DELETE" });
}

/** 400 while any account remains (§16.5 step 3): the caller deletes accounts first and retries. */
export async function deleteProfile(c: ZernioClient, profileId: string): Promise<void> {
  await c.request(`/api/v1/profiles/${encodeURIComponent(profileId)}`, { method: "DELETE" });
}

export async function postAnalytics(c: ZernioClient, args: { profileId?: string; accountId?: string; platform?: string; fromDate?: string; toDate?: string; limit?: number }): Promise<unknown> {
  return await c.request("/api/v1/analytics", { query: { ...args, page: args.limit ? 1 : undefined } });
}

export async function followerStats(c: ZernioClient, accountIds: string[], profileId?: string): Promise<unknown> {
  return await c.request("/api/v1/accounts/follower-stats", { query: { accountIds: accountIds.join(","), profileId } });
}

// ------------------------------------------------ A1: account-level analytics
// Per the OpenAPI spec 1.69.0 (read 2026-09-24): paths are /v1/analytics/{platform}/... under
// the /api base, like every other call here. They need Zernio's analytics add-on (402 if
// not), return the shared envelope, and are parsed by connections/accountInsights.ts.

export interface AccountInsightsQuery {
  accountId: string;
  fromDate?: string;          // YYYY-MM-DD; the vendor defaults to 30 days ago
  toDate?: string;            // YYYY-MM-DD; defaults to today
  metrics?: readonly string[];
  metricType?: "time_series" | "total_value";
  breakdown?: string;         // total_value only
}

const insightsQuery = (q: AccountInsightsQuery) => ({ accountId: q.accountId, fromDate: q.fromDate, toDate: q.toDate, metrics: q.metrics?.length ? q.metrics.join(",") : undefined, metricType: q.metricType, breakdown: q.breakdown });

/** A page of their post analytics (Zernio ids, platform ids and urls); `page` AND `limit`, or the API answers 400. */
export async function postAnalyticsPage(c: ZernioClient, q: { accountId: string; fromDate: string; limit: number }): Promise<unknown> {
  return await c.request("/api/v1/analytics", { query: { accountId: q.accountId, fromDate: q.fromDate, page: 1, limit: q.limit } });
}

/** TikTok account insights: follower/likes/video counters and gained/lost. Max 89 days; 412 without the user.info.stats scope. */
export async function tiktokAccountInsights(c: ZernioClient, q: Omit<AccountInsightsQuery, "breakdown">): Promise<unknown> {
  return await c.request("/api/v1/analytics/tiktok/account-insights", { query: insightsQuery(q) });
}

// ------------------------------------------------ A2: per-post reads (recorded live 2026-10-01)
// fixtures.live-2026-10-01.json: every one of these answered 200 on the operator's own accounts.

/** One post's daily rows since Zernio started reading it. `postId` is Zernio's id or TikTok's video id. */
export async function postTimeline(c: ZernioClient, postId: string): Promise<unknown> {
  return await c.request("/api/v1/analytics/post-timeline", { query: { postId } });
}

/** Their posts that have comments (id = the platform's post id, with permalink and commentCount). Cached up to 10 minutes by Zernio. */
export async function commentedPosts(c: ZernioClient, q: { accountId: string; profileId?: string; since?: string; minComments?: number; limit?: number }): Promise<unknown> {
  return await c.request("/api/v1/inbox/comments", { query: { accountId: q.accountId, profileId: q.profileId, since: q.since, minComments: q.minComments, limit: q.limit ?? 20, sortBy: "date", sortOrder: "desc" } });
}

/** One post's top-level comments, READ ONLY. Replying, hiding and deleting exist at Zernio and are deliberately absent here. */
export async function postComments(c: ZernioClient, q: { platformPostId: string; accountId: string; limit?: number }): Promise<unknown> {
  return await c.request(`/api/v1/inbox/comments/${encodeURIComponent(q.platformPostId)}`, { query: { accountId: q.accountId, limit: q.limit ?? 50 } });
}

/** The events we care about for connections; publishing events are not subscribed. */
export const CONNECTION_EVENTS = ["account.connected", "account.disconnected", "analytics.synced"] as const;
/**
 * What the deployment's webhook SHOULD carry (2026-10-01): the connection events plus
 * `comment.received`, which `connections/zernio.zernioWebhook` stores. Subscribing is an operator
 * step (PUT /v1/webhooks/settings on the existing subscription); this list is the one place it is named.
 */
export const HANDLED_EVENTS = [...CONNECTION_EVENTS, "comment.received"] as const;

export async function subscribeWebhook(c: ZernioClient, args: { name: string; url: string; secret: string; events?: string[] }): Promise<{ id: string }> {
  const raw = await c.request<{ _id?: string; id?: string }>("/api/v1/webhooks/settings", { method: "POST", body: { name: args.name, url: args.url, events: args.events ?? [...CONNECTION_EVENTS], secret: args.secret, isActive: true } });
  return { id: raw?._id ?? raw?.id ?? "" };
}

export async function listWebhooks(c: ZernioClient): Promise<unknown> {
  return await c.request("/api/v1/webhooks/settings");
}

export const ZERNIO_SIGNATURE_HEADER = "x-zernio-signature";

/** HMAC-SHA256 over the raw body, hex, compared in constant time. The header may carry a `sha256=` prefix. */
export async function verifySignature(rawBody: string, header: string | null, secret: string): Promise<boolean> {
  if (!header || !secret) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(rawBody)));
  const expected = Array.from(sig).map((b) => b.toString(16).padStart(2, "0")).join("");
  const given = header.replace(/^sha256=/i, "").trim().toLowerCase();
  if (given.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ given.charCodeAt(i);
  return diff === 0;
}
