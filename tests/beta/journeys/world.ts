/** Local creator rehearsal. The transport only returns in-memory responses.
 * Never load deployment variables or send a test event to a provider. */
import { convexTest } from "convex-test";
import { vi } from "vitest";
import schema from "../../../convex/schema";
import { api, internal } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { signWebhook } from "../../../convex/integrations/linq/client";
import { pairingText } from "../../../convex/core/imessage";
import { modules } from "../../_modules";

export const HOUR = 3_600_000,
  DAY = 24 * HOUR;
export const FALL = Date.UTC(2026, 9, 19, 15),
  SPRING = Date.UTC(2027, 2, 1, 15);
const LINE = "+12025550199";
const SECRET = btoa("journey test signature only");
const ORIGIN = "https://phone.invalid";
export const numberAt = (seat: number) => "+12025550" + String(100 + seat);
export const chatAt = (phone: string) => "qa-" + phone.slice(-4);
export const fixtureHost = "https://media.invalid";

export function check(value: unknown, issue: string): asserts value {
  if (!value) throw Error(issue);
}
export function roll(seed: number) {
  let state = seed >>> 0;
  // Deterministic SplitMix32. Sample choices use a per-creator sequence so
  // adding an action to one creator leaves every other scenario unchanged.
  return () => {
    state = (state + 0x9e3779b9) >>> 0;
    let v = state ^ (state >>> 16);
    v = Math.imul(v, 0x21f0aaad);
    v = Math.imul(v ^ (v >>> 15), 0x735a2d97);
    return ((v ^ (v >>> 15)) >>> 0) / 4294967296;
  };
}
function database() {
  return convexTest({ schema, modules, transactionLimits: true });
}
export type TestDb = ReturnType<typeof database>;
export type Account = {
  app: ReturnType<TestDb["withIdentity"]>;
  creatorId: Id<"creators">;
  phone: string;
  seat: number;
};
export type Part = { type: "text"; value: string } | { type: "media"; url: string; mime_type: string; size_bytes?: number };
type Send = { to: string[]; message: { idempotency_key: string; parts: Part[] }; override_optout?: boolean };
type Attempt = { to: string; key: string; at: number; override: boolean; partCount: number };
type Accepted = Attempt & { id: string };
type Failure = "overloaded" | "rate-limit" | "accepted-timeout" | "provider-stop";

export function newWorld(now = FALL, seed = 1) {
  vi.useFakeTimers({ now });
  vi.spyOn(Math, "random").mockImplementation(roll(seed));
  // This process has no business with production credentials, billing or accounts.
  for (const name of Object.keys(process.env))
    if (
      /^(LINQ_|CLAW_|CLERK_|STRIPE_|TELEGRAM_|EVAL_|SCRAPE_|GOOGLE_|GEMINI_|ZERNIO_|OPENROUTER_|TAVILY_|MODEL_|PARTNERSHIP_)/.test(
        name,
      )
    )
      vi.stubEnv(name, undefined);
  for (const [name, value] of Object.entries({
    ENVIRONMENT_NAME: "test",
    MODEL_FAKE: "1",
    SCRAPE_FIXTURES: "spec",
    LINQ_LINE_NUMBER: LINE,
    LINQ_WEBHOOK_SECRET: SECRET,
    LINQ_API_KEY: "fixture",
    LINQ_BASE_URL: ORIGIN,
    PART_GAP_SCALE: "0",
    BURST_SETTLE_SCALE: "0",
    OPENROUTER_API_KEY: "fixture",
    GOOGLE_API_KEY: "fixture",
  }))
    vi.stubEnv(name, value);
  const t = database();
  const accounts = new Map<string, Account>();
  const attempts: Attempt[] = [];
  const accepted = new Map<string, Accepted>();
  const failures = new Map<string, Failure>();
  const media = new Map<string, () => Promise<Response>>();
  const downloads = new Map<string, number>();
  const blocked: string[] = [];
  let retries = 0,
    typing = 0,
    contactCards = 0,
    signed = 0;
  let watch: ((body: unknown) => Response) | undefined;
  let afterAccept: ((entry: Accepted) => Promise<void>) | undefined;
  function unexpected(reason: string): never {
    blocked.push(reason);
    throw Error(reason);
  }
  const respond = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.origin === fixtureHost && media.has(url.pathname)) {
      downloads.set(url.pathname, (downloads.get(url.pathname) ?? 0) + 1);
      return await media.get(url.pathname)!();
    }
    if (watch && url.origin === "https://generativelanguage.googleapis.com" && url.pathname.endsWith(":generateContent"))
      return watch(JSON.parse(String(init?.body)));
    if (url.origin !== ORIGIN || init?.method !== "POST") return unexpected("non-fixture request");
    if (url.pathname.endsWith("/typing")) {
      typing++;
      return new Response(null, { status: 204 });
    }
    if (url.pathname.endsWith("/share_contact_card")) {
      contactCards++;
      return new Response(null, { status: 204 });
    }
    if (url.pathname !== "/v3/messages") return unexpected("unexpected fixture method");
    const message = JSON.parse(String(init.body)) as Send;
    const key = message.message.idempotency_key,
      to = message.to[0];
    if (!accounts.has(to) || message.to.length !== 1 || !key || message.message.parts.length !== 1)
      return unexpected("unrecognized recipient or missing idempotency key");
    const attempt = {
      key,
      to,
      at: Date.now(),
      override: !!message.override_optout,
      partCount: message.message.parts.length,
    };
    attempts.push(attempt);
    const fault = failures.get(to);
    failures.delete(to);
    if (fault === "overloaded") return Response.json({ code: 3001 }, { status: 503 });
    if (fault === "rate-limit") return Response.json({ code: 1007 }, { status: 429, headers: { "retry-after": "1" } });
    if (fault === "provider-stop") return Response.json({ code: 2024 }, { status: 400 });
    // The fixture implements the provider's idempotency contract. Retried
    // attempts remain visible separately from confirmed provider acceptance.
    const existing = accepted.get(key);
    if (existing && existing.to !== to) return unexpected("reused provider key across creators");
    if (existing) retries++;
    const row = existing ?? { ...attempt, id: "sent-" + accepted.size };
    accepted.set(key, row);
    if (afterAccept && !existing) await afterAccept(row);
    if (fault === "accepted-timeout") throw Error("fixture: response lost after acceptance");
    return Response.json(
      {
        chat_id: chatAt(to),
        created_new_chat: false,
        service: "iMessage",
        from: LINE,
        from_selection: { reason: "reused_active_chat" },
        message: { id: row.id },
      },
      { status: 202 },
    );
  };
  vi.stubGlobal("fetch", respond);

  const create = async (seat: number, timezone = "America/New_York") => {
    const subject = "journey-" + seed + "-" + seat;
    const app = t.withIdentity({ subject, email: subject + "@example.invalid" });
    const ensured = await app.mutation(api.onboarding.start.ensureCreator, { timezone });
    check(ensured.creatorId, "account could not be created");
    const c = { app, seat, creatorId: ensured.creatorId as Id<"creators">, phone: numberAt(seat) };
    accounts.set(c.phone, c);
    return c;
  };
  const admit = async (c: Account, verifyGate = false) => {
    const invite = await t.action(internal.onboarding.beta.issue, {});
    check(invite, "unexpectedly exhausted admissions");
    const pass = { code: invite.code, adult: true, aiConsent: true };
    if (verifyGate) {
      const refused = await c.app.mutation(api.onboarding.beta.redeem, { ...pass, adult: false });
      check(!refused.ok, "admitted without adult acknowledgement");
    }
    const ok = await c.app.mutation(api.onboarding.beta.redeem, pass);
    check(ok.ok, "eligible admission failed");
    return pass;
  };
  const signedEvent = async (event: Record<string, unknown>, eventId: string, skew = 0, tamper = false) => {
    const body = JSON.stringify({ ...event, event_id: eventId });
    const ts = Math.floor(Date.now() / 1000) + skew;
    const signature = await signWebhook(SECRET, eventId, ts, body);
    const headers = { "webhook-id": eventId, "webhook-timestamp": String(ts), "webhook-signature": signature };
    const r = await t.fetch("/linq/webhook", { method: "POST", headers, body: tamper ? body + " " : body });
    signed++;
    return r.status;
  };
  const incoming = async (
    c: Account,
    id: string,
    text: string,
    options: { parts?: Part[]; ts?: number; skew?: number; tamper?: boolean; group?: boolean; eventId?: string } = {},
  ) => {
    const parts: Part[] = [...(text ? [{ type: "text" as const, value: text }] : []), ...(options.parts ?? [])];
    return signedEvent(
      {
        event_type: "message.received",
        data: {
          chat: { id: chatAt(c.phone), is_group: !!options.group, health_status: { status: "HEALTHY" } },
          direction: "inbound",
          sender_handle: { handle: c.phone, is_me: false },
          id,
          parts,
          service: "iMessage",
          sent_at: new Date(options.ts ?? Date.now()).toISOString(),
        },
      },
      options.eventId ?? "ev-" + id,
      options.skew,
      options.tamper,
    );
  };
  const pairByText = async (c: Account) => {
    const link = await c.app.mutation(api.core.pairing.createPairingLink, {});
    check(link.ok && link.token, "no pairing link");
    const body = pairingText(link.token);
    check((await incoming(c, "pair-" + c.seat, body)) === 200, "starter webhook rejected");
    return body;
  };
  const settle = async () => {
    // Avoid leaping to the two-minute memory sweep while another worker is
    // computing a turn. During active handlers only tick the virtual clock
    // enough to unblock short sleeps. Jump to the next job once they finish.
    let active = false;
    await t.finishAllScheduledFunctions(() => {
      if (!vi.getTimerCount()) return;
      if (active) {
        // A digest/Blob can wait on a real worker under CPU pressure.
        // Even all 10,000 pumps must fit inside the 130s upload deadline.
        // Jump to later scheduled jobs only once ongoing workers settle.
        vi.advanceTimersByTime(5);
        return;
      }
      vi.advanceTimersToNextTimer();
      active = true;
      void t.finishInProgressScheduledFunctions().then(() => {
        active = false;
      });
    }, 500);
    check(!blocked.length, blocked[0] ?? "external call attempted");
  };
  const history = async (c: Account) =>
    t.run((ctx) =>
      ctx.db
        .query("messages")
        .withIndex("by_creator_and_ts", (q) => q.eq("creatorId", c.creatorId))
        .collect(),
    );
  const jobs = async () => t.run((ctx) => ctx.db.query("jobs").collect());
  const audit = async () => {
    const [all, scheduled, queue] = await t.run(async (ctx) =>
      Promise.all([
        ctx.db.query("messages").collect(),
        ctx.db.system.query("_scheduled_functions").collect(),
        ctx.db.query("jobs").collect(),
      ]),
    );
    check(!blocked.length, blocked[0] ?? "unhandled vendor call");
    check(!scheduled.some((s) => s.state.kind === "failed"), "scheduled function failed");
    check(
      !scheduled.some((s) => s.state.kind === "pending" || s.state.kind === "inProgress"),
      "scheduled function still pending",
    );
    const messages = new Map(all.map((m) => [String(m._id), m]));
    for (const { key, to, override } of accepted.values()) {
      if (override) {
        const receipt = all.find((m) => m.kind === "optout" && key === "optout:" + m.channelMessageId);
        check(receipt && receipt.creatorId === accounts.get(to)?.creatorId, "unowned STOP override");
        continue;
      }
      const m = messages.get(key.split(":")[0]);
      check(
        m && m.direction === "out" && m.creatorId === accounts.get(to)?.creatorId,
        "unowned or wrong-recipient delivery",
      );
      check(m.deliveredAt !== undefined || !!m.deliveryError, "provider acceptance not persisted");
    }
    const keys = new Set<string>();
    for (const m of all) {
      if (m.direction !== "out" || !m.dedupeKey) continue;
      const key = m.creatorId + ":" + m.dedupeKey;
      check(!keys.has(key), "duplicate outbound persisted");
      keys.add(key);
      if (m.deliveredAt !== undefined) check(accepted.has(m._id + ":0"), "delivery marked without acceptance");
      else check(m.withdrawnAt !== undefined || m.deliveryError, "outbound silently undelivered");
    }
    return { queue, all, scheduled };
  };
  return {
    t,
    accounts,
    attempts,
    accepted,
    failures,
    media,
    downloads,
    blocked,
    create,
    admit,
    signedEvent,
    incoming,
    pairByText,
    settle,
    history,
    jobs,
    audit,
    setWatch: (fn: typeof watch) => {
      watch = fn;
    },
    setAfterAccept: (fn: typeof afterAccept) => {
      afterAccept = fn;
    },
    counters: () => ({
      acceptedParts: accepted.size,
      attempts: attempts.length,
      providerReplays: retries,
      typing,
      contactCards,
      signed,
    }),
  };
}
export type World = ReturnType<typeof newWorld>;
export function cleanup() {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
}
