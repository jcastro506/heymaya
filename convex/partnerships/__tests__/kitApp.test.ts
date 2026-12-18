/**
 * K1: the app's kit (ui:kit) and its door (appUpdate). Categories: sibling coherence (the app's
 * fixture, apps/ios/Fixtures/kit.json, has the query's real shape, field by field and type by type,
 * so the Swift contract test decodes what the server sends), fail-closed (null below the plan; an op
 * the app doesn't make is refused), cross-tenant (B's session sees B's kit).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import schema from "../../schema";
import { api, internal } from "../../_generated/api";
import { modules } from "../../../tests/_modules";
import { seedCreator } from "../../../tests/lib/creatorRow";

const FIXTURE = JSON.parse(readFileSync(join(__dirname, "../../../apps/ios/Fixtures/kit.json"), "utf8"));

/** Pure: a value's shape (types, keys, the first element of arrays); null matches anything nullable. */
function shape(x: unknown): unknown {
  if (x === null) return "null";
  if (Array.isArray(x)) return x.length ? [shape(x[0])] : [];
  if (typeof x === "object") return Object.fromEntries(Object.entries(x as object).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => [k, shape(v)]));
  return typeof x;
}
function compatible(server: unknown, fixture: unknown): string[] {
  if (server === "null" || fixture === "null") return [];
  if (Array.isArray(server) && Array.isArray(fixture)) return server.length && fixture.length ? compatible(server[0], fixture[0]) : [];
  if (typeof server === "object" && typeof fixture === "object" && server && fixture) {
    const s = server as Record<string, unknown>, f = fixture as Record<string, unknown>;
    const keys = [...new Set([...Object.keys(s), ...Object.keys(f)])];
    return keys.flatMap((k) => (k in s && k in f ? compatible(s[k], f[k]).map((e) => `${k}.${e}`) : [`${k}: ${k in s ? "missing from the fixture" : "not sent by the server"}`]));
  }
  return server === fixture ? [] : [`${String(server)} vs ${String(fixture)}`];
}

async function world(tier: "solo" | "partner") {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const a = await seedCreator(ctx, "a", { clerkUserId: "user_a", plan: { status: "active", founding: false, tier } } as never);
    const b = await seedCreator(ctx, "b", { clerkUserId: "user_b", plan: { status: "active", founding: false, tier: "partner" } } as never);
    for (let i = 0; i < 4; i++) await ctx.db.insert("ownPosts", { creatorId: a, platform: "instagram", postId: `p${i}`, url: `https://www.instagram.com/reel/p${i}/`, createTime: Date.now() - (i + 1) * 86_400_000, contentType: "video", caption: `run ${i}`, hashtags: [], metrics: { views: 1000 * (i + 1), likes: 50, comments: 5, shares: 2 }, metricsAsOf: Date.now(), source: "scrape" } as never);
    await ctx.db.insert("followerSnapshots", { creatorId: a, platform: "instagram", accountId: "x", day: new Date().toISOString().slice(0, 10), followers: 8050, at: Date.now() });
    const opp = await ctx.db.insert("partnershipOpportunities", { creatorId: a, brandDomain: "pacefern.com", data: { brand: "Pacefern", status: "contacted" }, updatedAt: Date.now() });
    await ctx.db.insert("kitVariants", { creatorId: a, opportunityId: opp, slug: "abcdefgh1234", brand: "Pacefern", postUrls: [], idea: "an idea for them", createdAt: Date.now(), openedAt: Date.now() });
    return { a, b };
  });
  return { t, ...ids, asA: t.withIdentity({ subject: "user_a" }), asB: t.withIdentity({ subject: "user_b" }) };
}

describe("ui:kit (the app's contract)", () => {
  it("the fixture has the server's shape, so the Swift decode test means something", async () => {
    const w = await world("partner");
    await w.t.mutation(internal.partnerships.kitSettings.change, { creatorId: w.a, change: { op: "propose_one_line", text: "Honest early-morning running" } });
    await w.t.mutation(internal.partnerships.kitPage.kitLinkFor, { creatorId: w.a, on: true });
    const k = await w.asA.query(api.ui.kit, {});
    expect(k).not.toBeNull();
    expect(compatible(shape(k), shape(FIXTURE))).toEqual([]);
    expect(k?.brandLinks).toEqual([{ brand: "Pacefern", url: expect.stringMatching(/\/k\/abcdefgh1234$/), opened: true, live: true }]);
    expect(k?.oneLine).toEqual({ text: "Honest early-morning running", approved: false });
  });
  it("null below the plan; B sees B's kit", async () => {
    expect(await (await world("solo")).asA.query(api.ui.kit, {})).toBeNull();
    const w = await world("partner");
    expect((await w.asB.query(api.ui.kit, {}))?.brandLinks).toEqual([]);
  });
});

describe("pilot kit privacy", () => {
  const now = Date.now();
  const beta = { slot: 1, joinedAt: now, adultConfirmedAt: now };
  it("checks account and exact image on both app doors, consumes the proof once and refuses other owners' storage IDs", async () => {
    const w = await world("partner");
    const settings = api.partnerships.kitSettings;
    const owner = String(w.a);
    const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0xff, 0xd9]);
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    const store = async (data = bytes, type = "image/jpeg") => {
      const id = await w.t.run(ctx => ctx.storage.store(new Blob([data], {type})));
      // convex-test's storeBlob omits the type that a direct upload records.
      await w.t.run(ctx => ctx.db.patch(id as never, {contentType:type} as never));
      return id;
    };
    await w.t.run(ctx => ctx.db.patch(w.a, {beta}));
    await expect(w.asA.mutation(settings.photoUploadUrl,{sha256})).rejects.toThrow(/account/);
    await expect(w.asB.mutation(settings.photoUploadUrl,{owner,sha256})).rejects.toThrow(/account/);
    await expect(w.asA.mutation(settings.photoUploadUrl,{owner,sha256:"invalid"})).rejects.toThrow(/photo/);
    await expect(w.asA.mutation(settings.appUpdate,{op:"photo",source:"none"})).rejects.toThrow(/account/);
    await expect(w.asA.mutation(settings.update,{owner:String(w.b),change:{op:"photo",source:"none"}})).rejects.toThrow(/account/);
    expect(await w.asA.mutation(settings.photoUploadUrl,{owner,sha256})).toMatch(/^https:/);
    const storageId = await store();
    const foreign = await store();
    await w.t.mutation(internal.partnerships.kitSettings.change,{creatorId:w.b,change:{op:"photo_upload",storageId:foreign}});
    await expect(w.asA.mutation(settings.update,{owner,change:{op:"photo_upload",storageId:foreign}})).rejects.toThrow(/photo/);
    const attach = (id:typeof storageId) => w.asA.mutation(settings.appUpdate,{owner,op:"photo_upload",storageId:id});
    await expect(attach(await store(new Uint8Array([0,1])))).rejects.toThrow(/photo/);
    await expect(attach(await store(bytes,"text/html"))).rejects.toThrow(/photo/);
    expect(await attach(storageId)).toMatchObject({ok:true});
    await expect(attach(storageId)).rejects.toThrow(/photo/);
    expect(await w.asA.query(api.ui.kit,{})).toMatchObject({owner,photoSource:"upload",link:null});
    await w.asA.mutation(settings.appUpdate,{owner,op:"photo",source:"none"});
    expect(await w.t.run(ctx => ctx.db.system.get(storageId))).toBeNull();
    expect(await w.t.run(ctx => ctx.db.system.get(foreign))).not.toBeNull();
  });
  it("only activation by this owner publishes the exact safe preview, and revocation is final", async () => {
    const w = await world("partner");
    const id = await w.t.run(async ctx => {
      await ctx.db.patch(w.a, { beta, ownership: "verified", kitLink: { slug: "prepilot1234", createdAt: now }, dossier: { lane: "personal story", strengths: [{ skill: "private practice" }] } });
      await ctx.db.insert("partnershipProfiles", { creatorId: w.a, data: { region: "home town", dealTypes: ["ugc"] }, updatedAt: now });
      await ctx.db.insert("partnershipMailboxes", { creatorId: w.a, email: "private@example.org", tokenRef: "secret", generation: "first", updatedAt: now });
      await ctx.db.insert("ownPosts", { creatorId: w.a, platform: "tiktok", postId: "12345", url: "https://www.tiktok.com/@tt_a/video/12345", createTime: now - 1000, contentType: "video", caption: "Run #ad @acme private@example.org +1-800-555-1234", hashtags: [], metrics: { views: 0, likes: 0, comments: 0, shares: 0 }, metricsAsOf: now, source: "scrape" });
      return ctx.db.insert("connections", { creatorId: w.a, provider: "zernio", status: "connected", updatedAt: now, zernioGeneration: 1, zernioAccounts: [{ platform: "tiktok", username: "tt_a", accountId: "account-a", canFetchAnalytics: true, needsReconnect: false }] });
    });
    const apiKit = api.partnerships.kitPage;
    const preview = await w.asA.query(api.ui.kit, {});
    expect(preview).toMatchObject({ owner: String(w.a), verified: true, link: null, handle: "tt_a", lane: null, contactEmail: null, region: null, brandWork: [], styles: [], brandLinks: [], samples: [{ caption: "Run #ad", views: 0 }] });
    expect(await w.t.query(apiKit.publicKit, { slug: "prepilot1234" })).toBeNull();
    expect(await w.t.query(apiKit.publicKit, { slug: "abcdefgh1234" })).toBeNull();
    await expect(w.t.mutation(apiKit.kitLink, { on: true, owner: String(w.a) })).rejects.toThrow(/signed in/);
    await expect(w.asB.mutation(apiKit.kitLink, { on: true, owner: String(w.a) })).rejects.toThrow(/Review/);
    await expect(w.asA.mutation(apiKit.kitLink, { on: true })).rejects.toThrow(/Review/);
    await expect(w.t.mutation(internal.partnerships.kitPage.kitLinkFor, { creatorId: w.a, on: true })).rejects.toThrow(/Review/);
    const publish = () => w.asA.mutation(apiKit.kitLink, { on: true, owner: String(w.a) });
    const url = (await publish()).url!;
    const slug = url.split("/k/")[1];
    expect((await publish()).url).toBe(url);
    expect(slug).not.toBe("prepilot1234");
    const page = () => w.t.query(apiKit.publicKit, { slug });
    const publicKit = await page();
    expect(publicKit).toMatchObject({ contactEmail: null, region: null, lane: null, brandWork: [], styles: [], platforms: [{ best: preview!.samples }] });
    expect(JSON.stringify(publicKit)).not.toMatch(/private|secret|home town|acme|555|personal story/);
    await w.t.run(ctx => ctx.db.patch(id, { status: "needs_reconnect" }));
    expect(await page()).toBeNull();
    expect(await w.asA.query(api.ui.kit, {})).toMatchObject({ link: null, canRevoke: true, verified: false });
    await expect(publish()).rejects.toThrow(/Verify/);
    await w.t.run(ctx => ctx.db.patch(id, { status: "connected", zernioAccounts: [{ platform: "tiktok", username: "tt_a", accountId: "new-account", canFetchAnalytics: true, needsReconnect: false }] }));
    expect(await page()).toBeNull();
    expect((await publish()).url).not.toBe(url);
    await w.asA.mutation(apiKit.kitLink, { on: false, owner: String(w.a) });
    expect((await w.asA.query(api.ui.kit, {}))?.link).toBeNull();
    expect(await page()).toBeNull();
  });
  it("allows an approved bio with a chosen contact, never an empty kit or an unverified handle", async () => {
    const w = await world("partner");
    const publish = () => w.asA.mutation(api.partnerships.kitPage.kitLink, { on: true, owner: String(w.a) });
    await w.t.run(ctx => ctx.db.patch(w.a, { beta, handles: {} }));
    await expect(publish()).rejects.toThrow(/Verify/);
    await w.t.run(ctx => ctx.db.insert("mediaKits", { creatorId: w.a, contactEmail: "collabs@example.com", oneLine: { text: "I run every morning", status: "approved", at: now }, updatedAt: now }));
    const slug = (await publish()).url!.split("/k/")[1];
    const page = () => w.t.query(api.partnerships.kitPage.publicKit, { slug });
    expect(await page()).toMatchObject({ oneLine: "I run every morning", contactEmail: "collabs@example.com", platforms: [] });
    await w.t.run(ctx => ctx.db.patch(w.a, { handles: { tiktok: "unverified" } }));
    expect(await page()).toBeNull();
    await expect(publish()).rejects.toThrow(/Verify/);
  });
});

describe("appUpdate (the app's door)", () => {
  it("approve, audience, no photo: the same row the chat changes", async () => {
    const w = await world("partner");
    await w.t.mutation(internal.partnerships.kitSettings.change, { creatorId: w.a, change: { op: "propose_one_line", text: "Honest early-morning running" } });
    await w.asA.mutation(api.partnerships.kitSettings.appUpdate, { op: "approve_one_line" });
    await w.asA.mutation(api.partnerships.kitSettings.appUpdate, { op: "audience", on: true });
    await w.asA.mutation(api.partnerships.kitSettings.appUpdate, { op: "photo", source: "none" });
    const k = await w.asA.query(api.ui.kit, {});
    expect(k).toMatchObject({ oneLine: { approved: true }, showAudience: true, photoSource: "none", photo: null });
  });
  it("refuses what the app doesn't do, and anyone off the plan", async () => {
    const w = await world("partner");
    await expect(w.asA.mutation(api.partnerships.kitSettings.appUpdate, { op: "tiktok_audience" })).rejects.toThrow(/Not an app action/);
    await expect(w.asA.mutation(api.partnerships.kitSettings.appUpdate, { op: "edit_one_line", text: "10k followers" })).rejects.toThrow(/No numbers/);
    const solo = await world("solo");
    await expect(solo.asA.mutation(api.partnerships.kitSettings.appUpdate, { op: "audience", on: true })).rejects.toThrow(/partnerships plan/);
    await expect(solo.asA.mutation(api.partnerships.kitSettings.photoUploadUrl, {})).rejects.toThrow(/partnerships plan/);
  });
});
