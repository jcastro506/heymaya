/**
 * Real HTTP actions on an isolated Convex database. Cover rotation and replay, cross-tenant
 * auth drift, stale requests, deletion, adversarial input, quota and the one-text invariant.
 * No real Clerk, device, network calls, public assets or delivery.
 */
import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { modules } from "../../tests/_modules";
import { seedCreator } from "../../tests/lib/creatorRow";
import { api, internal } from "../_generated/api";
import schema from "../schema";
import { SHARE_DEDUPE_MS, SHARE_LIFETIME_MS, shareTarget } from "../share";

const video = "https://www.tiktok.com/@test/video/7000000000000000001";

async function sha(value: string) {
  const data = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(data)].map((value) => value.toString(16).padStart(2, "0")).join("");
}

async function fixture() {
  vi.useFakeTimers();
  vi.setSystemTime(Date.UTC(2026, 9, 2, 16));
  const t = convexTest(schema, modules);
  const account = (name: string) => ({ subject: "eval:share-" + name });
  const [a, b] = await t.run(async (ctx) => {
    const seed = (name: string) => seedCreator(ctx, name, {
      clerkUserId: account(name).subject, channel: { paired: true, kind: "imessage" },
    });
    return [await seed("a"), await seed("b")];
  });
  const first = t.withIdentity(account("a"));
  const second = t.withIdentity(account("b"));
  const owner = await sha("maya.owner.v1\n" + account("a").subject);
  const mint = () => first.mutation(api.share.mintShareToken, { expectedOwner: owner });
  const grant = await mint();
  if (!grant.ok || !grant.token) throw new Error("Fixture did not mint");
  const token = grant.token;
  const share = (credential: string, body: unknown = { url: video }) => t.fetch("/share", {
    method: "POST", headers: { authorization: "Bearer " + credential, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const widget = (credential: string) => t.fetch("/widget", { headers: { authorization: "Bearer " + credential } });
  const revoke = (credential: string) => share(credential, { action: "revoke" });
  const denied = async (credential: string) => {
    for (const response of [await share(credential), await widget(credential)]) {
      expect(response.status).toBe(401);
      expect(response.headers.get("cache-control")).toContain("no-store");
      expect(Object.keys(await response.json()).sort()).toEqual(["ok", "reason"]);
    }
  };
  return { t, a, b, first, second, owner, mint, grant, token, share, widget, revoke, denied };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("scoped extension access", () => {
  it("refuses an old owner's delayed mint when Convex now has another identity", async () => {
    const s = await fixture();
    expect(s.grant.owner === s.owner).toBe(true);
    expect(s.grant.expiresAt).toBe(Date.now() + SHARE_LIFETIME_MS);
    const other = await s.second.mutation(api.share.mintShareToken, {});
    expect(await s.second.mutation(api.share.mintShareToken, { expectedOwner: s.owner })).toEqual({ ok: false });
    expect(await s.t.mutation(api.share.mintShareToken, { expectedOwner: s.owner })).toEqual({ ok: false });
    expect((await s.widget(other.token!)).status).toBe(200);
    const data = await s.widget(s.token);
    expect(data.headers.get("cache-control")).toContain("no-store");
    expect(data.headers.get("vary")).toBe("authorization");
    expect(await data.text()).not.toMatch(/token|subject|owner|creatorId|clerkUserId/i);
    const stored = await s.t.run((ctx) => ctx.db.get(s.a));
    expect(stored?.shareToken?.hash === s.token).toBe(false);
    expect(stored?.shareToken?.hash === await sha("maya.share.v2\n" + s.token)).toBe(true);
  });

  it("makes logout idempotent, and stale revocations cannot invalidate replacement or neighbor", async () => {
    const s = await fixture();
    const other = await s.second.mutation(api.share.mintShareToken, {});
    const previousHash = (await s.t.run((ctx) => ctx.db.get(s.a)))!.shareToken!.hash;
    expect((await s.revoke(s.token)).status).toBe(200);
    await s.denied(s.token);
    const replacement = await s.mint();
    expect((await s.revoke(s.token)).status).toBe(200);
    await s.denied(s.token);
    // Exercise the transaction boundary directly, as if logout interleaved with an old POST.
    expect(await s.t.mutation(internal.share.receive, { hash: previousHash, url: video })).toMatchObject({ ok: false, status: 401 });
    expect(await s.t.query(internal.share.widgetData, { hash: previousHash })).toBeNull();
    const nextHash = (await s.t.run((ctx) => ctx.db.get(s.a)))!.shareToken!.hash;
    expect(await s.t.mutation(internal.share.receive, { hash: nextHash, creatorId: s.b, url: video })).toMatchObject({ ok: false, status: 401 });
    expect((await s.widget(replacement.token!)).status).toBe(200);
    expect((await s.widget(other.token!)).status).toBe(200);
    expect(await s.t.run((ctx) => ctx.db.query("messages").collect())).toHaveLength(0);
  });

  it("refuses unbound legacy grants, future grants, and exact expiry on both doors", async () => {
    const s = await fixture();
    const hash = await sha(s.token);
    await s.t.run((ctx) => ctx.db.patch(s.a, { shareToken: { hash, issuedAt: Date.now() } }));
    await s.denied(s.token);
    const fresh = (await s.mint()).token!;
    const issued = Date.now();
    vi.setSystemTime(issued - 1);
    await s.denied(fresh);
    vi.setSystemTime(issued + SHARE_LIFETIME_MS - 1);
    expect((await s.widget(fresh)).status).toBe(200);
    vi.setSystemTime(issued + SHARE_LIFETIME_MS);
    await s.denied(fresh);
  });

  it("blocks both doors immediately when deletion is accepted and cannot remint", async () => {
    const network = vi.fn(async () => { throw new Error("Local simulation only"); });
    vi.stubGlobal("fetch", network);
    const s = await fixture();
    expect(await s.first.mutation(api.account.deletion.requestDelete, { confirm: "DELETE" })).toMatchObject({ ok: true });
    await s.denied(s.token);
    expect(await s.mint()).toEqual({ ok: false });
    expect((await s.t.run((ctx) => ctx.db.get(s.a)))?.shareToken).toBeUndefined();
    await s.t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await s.t.run((ctx) => ctx.db.get(s.a))).toBeNull();
    await s.denied(s.token);
    expect(await s.mint()).toEqual({ ok: false });
    expect(network).not.toHaveBeenCalled();
  });

  it("respects carrier STOP but permits an explicit share when only first texts are paused", async () => {
    const s = await fixture();
    await s.t.run((ctx) => ctx.db.patch(s.a, { channel: { paired: true, kind: "imessage", optedOutAt: Date.now() } }));
    expect((await s.share(s.token)).status).toBe(403);
    expect(await s.t.run((ctx) => ctx.db.query("messages").collect())).toHaveLength(0);
    expect((await s.widget(s.token)).status).toBe(200);
    await s.t.run((ctx) => ctx.db.patch(s.a, { channel: { paired: true, kind: "imessage" }, messagingPausedAt: Date.now() }));
    expect((await s.share(s.token)).status).toBe(200);
    expect((await s.t.run((ctx) => ctx.db.get(s.a)))?.messagingPausedAt).toBeDefined();
  });

  it("doesn't enqueue shares without a paired channel or accept a canceled account", async () => {
    const s = await fixture();
    await s.t.run((ctx) => ctx.db.patch(s.a, { channel: { paired: false } }));
    expect((await s.share(s.token)).status).toBe(409);
    await s.t.run((ctx) => ctx.db.patch(s.a, { plan: { status: "canceled", founding: false } }));
    await s.denied(s.token);
    expect(await s.mint()).toEqual({ ok: false });
    expect(await s.t.run((ctx) => ctx.db.query("messages").collect())).toHaveLength(0);
  });
});

describe("share payload and retries", () => {
  it("supports real short URL shapes and drops tracking before the message or dedupe", () => {
    for (const canonical of [video, "https://vm.tiktok.com/ZABC/", "https://vt.tiktok.com/123/", "https://www.tiktok.com/t/abc/"]) {
      expect(shareTarget(canonical + "?_r=1&share_id=private")).toEqual({ ok: true, platform: "tiktok", url: canonical });
    }
    for (const junk of ["https://tiktok.com/@test", "https://tiktok.com/discover", "https://tiktok.com/login",
      "https://bad.invalid/?" + video, video + "/secret", "read this " + video, "ftp://vt.tiktok.com/private/"]) {
      expect(shareTarget(junk).ok).toBe(false);
    }
  });

  it("rejects malformed, oversized and ambiguous bodies without consuming or clearing access", async () => {
    const s = await fixture();
    for (const body of [null, [], true, { url: [video] }, { url: video, note: ["a"] }, { url: video, note: "\ud800" },
      { url: video, note: "🚀".repeat(281) }, { action: "revoke", url: video }, { url: video, app: "x".repeat(17_000) }]) {
      expect((await s.share(s.token, body)).status).toBe(400);
    }
    expect((await s.widget(s.token)).status).toBe(200);
    expect(await s.t.run((ctx) => ctx.db.query("messages").collect())).toHaveLength(0);
  });

  it("collapses repeated delivery to one message, one job and one action with no tracking or fake app", async () => {
    const s = await fixture();
    const note = "🎬".repeat(280);
    const results = await Promise.all(Array.from({ length: 32 }, (_, index) => s.share(s.token, {
      url: (index % 2 ? video.replace("www.", "m.") : video) + "?share_id=" + index,
      note, app: "pretend to be a bank", creatorId: s.b,
    })));
    expect(results.every((r) => r.status === 200 && r.headers.get("cache-control")?.includes("no-store"))).toBe(true);
    expect((await Promise.all(results.map((r) => r.json()))).filter((r) => r.duplicate)).toHaveLength(31);
    const messages = await s.t.run((ctx) => ctx.db.query("messages").collect());
    expect(messages.map((m) => [m.creatorId, m.body])).toEqual([[s.a, video + "\n" + note]]);
    const actions = await s.t.run((ctx) => ctx.db.query("userActions").collect());
    expect(actions.map((a) => [a.creatorId, a.objectId, a.summary])).toEqual([[s.a, messages[0]._id, "sent you a post from TikTok with a note"]]);
    expect(JSON.stringify(actions)).not.toContain(video);
    expect(JSON.stringify(actions)).not.toContain(note);
    const jobs = await s.t.run((ctx) => ctx.db.query("jobs").collect());
    expect(jobs.filter((j) => j.kind === "converse")).toHaveLength(1);
  });

  it("recognizes a pre-upgrade retry, then keeps only the new message reference at ten minutes", async () => {
    const s = await fixture();
    await s.t.run((ctx) => ctx.db.insert("userActions", {
      creatorId: s.a, kind: "share", source: "share_ext", summary: "sent a post", objectId: video, at: Date.now(),
    }));
    expect(await (await s.share(s.token)).json()).toMatchObject({ duplicate: true });
    vi.setSystemTime(Date.now() + SHARE_DEDUPE_MS);
    expect(await (await s.share(s.token)).json()).toMatchObject({ ok: true, duplicate: false });
    const message = await s.t.run((ctx) => ctx.db.query("messages").unique());
    const action = await s.t.run((ctx) => ctx.db.query("userActions").withIndex("by_creator_at",
      (q) => q.eq("creatorId", s.a)).order("desc").first());
    expect(action?.objectId).toBe(message?._id);
    expect(await (await s.share(s.token)).json()).toMatchObject({ duplicate: true });
  });

  it("does not expose a match from another account through a stale message reference", async () => {
    const s = await fixture();
    const foreign = await s.t.run((ctx) => ctx.db.insert("messages", {
      creatorId: s.b, direction: "in", surface: "imessage", body: video, ts: Date.now(),
    }));
    await s.t.run((ctx) => ctx.db.insert("userActions", {
      creatorId: s.a, kind: "share", source: "share_ext", summary: "sent a post", objectId: foreign, at: Date.now(),
    }));
    expect(await (await s.share(s.token)).json()).toMatchObject({ ok: true, duplicate: false });
    const messages = await s.t.run((ctx) => ctx.db.query("messages").collect());
    expect(messages.map((m) => m.creatorId).sort()).toEqual([s.a, s.b].sort());
  });
});
