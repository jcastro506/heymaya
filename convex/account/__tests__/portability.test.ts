import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";
import schema from "../../schema";
import { modules } from "../../../tests/_modules";
import { seedCreator } from "../../../tests/lib/creatorRow";
import * as billing from "../../billing/stripe";
import { api, internal } from "../../_generated/api";

const pub = api.account.deletion,
  priv = internal.account.deletion;
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function twoAccounts() {
  const t = convexTest(schema, modules);
  const [a, b] = await t.run(async (ctx) => [
    await seedCreator(ctx, "export-a", {
      clerkUserId: "eval:local-a",
      pairingToken: "NEVERPAIR",
      shareToken: { hash: "NEVERHASH", issuedAt: 1 },
      channel: { paired: true, kind: "imessage", chatId: "NEVERCHAT" },
      phone: "+12025550127",
      plan: { status: "comped", founding: false, stripeCustomerId: "NEVERSTRIPE" },
    }),
    await seedCreator(ctx, "export-b", { clerkUserId: "eval:local-b" }),
  ]);
  return {
    t,
    a,
    b,
    first: t.withIdentity({ subject: "eval:local-a" }),
    second: t.withIdentity({ subject: "eval:local-b" }),
  };
}

describe("creator-only export and deletion", () => {
  it("delivers the whole history beyond 2,000 rows without leaking tokens, files, deleted text or the next account", async () => {
    const { t, a, b, first, second } = await twoAccounts();
    const m = { surface: "imessage" as const, direction: "in" as const, ts: 1 };
    await t.run(async (ctx) => {
      await ctx.db.insert("messages", { ...m, creatorId: a, body: "NEVEROPEN", kind: "pairing" });
      await ctx.db.insert("messages", { ...m, creatorId: a, body: "NEVEREXPOSE", memoryExcludedAt: 14 });
      await ctx.db.insert("messages", { ...m, creatorId: a, body: "NEVERWITHDRAWN", withdrawnAt: 3 });
      await ctx.db.insert("messages", {
        ...m,
        creatorId: a,
        body: "My edit https://example.invalid/post?auth=NEVERCODE#NEVERTOKEN",
        channelMessageId: "NEVERMESSAGE",
        fileId: await ctx.storage.store(new Blob(["NEVERFILE"])),
      });
      await ctx.db.insert("messages", { ...m, creatorId: b, body: "NEVEROTHER" });
      await ctx.db.insert("partnershipProfiles", {
        creatorId: a,
        data: {
          public: "fit",
          nested: [{ tokenRef: "NEVERSECRET", launch: "https://example.invalid/pair/NEVERLINK", password: "NEVERPASS" }],
        },
        updatedAt: 1,
      });
      await ctx.db.insert("partnershipMailboxes", {
        creatorId: a,
        email: "mine@example.invalid",
        tokenRef: "NEVERMAIL",
        generation: "g",
        updatedAt: 1,
      });
    });
    for (let offset = 0; offset < 2010; offset += 201)
      await t.run(async (ctx) => {
        for (let i = offset; i < offset + 201; i++)
          await ctx.db.insert("messages", { ...m, creatorId: a, ts: i + 2, body: "message-" + i });
      });
    expect(await t.query(pub.exportPage, {})).toBeNull();
    expect(await first.query(pub.exportPage, { after: "{" })).toBeNull();
    expect(await first.query(pub.exportPage, { after: JSON.stringify([a, 9000, null]) })).toBeNull();
    const preview = await first.query(pub.exportMine, {});
    expect(preview?.truncated).toBe(true);
    expect(JSON.stringify(preview)).not.toMatch(/NEVER|eval:local/);
    const parts = [];
    let next: string | null | undefined;
    do {
      const part = await first.query(pub.exportPage, next ? { after: next } : {});
      if (!part) throw Error("Missing page");
      expect(part.account).toBe(a);
      expect(part.json).not.toMatch(/NEVER|eval:local|pairingToken|storageId|fileId|creatorId/);
      expect(part.next).not.toBe(next);
      const page = JSON.parse(part.json) as { section: string; records: { body: string }[] };
      parts.push(page);
      next = part.next;
      if (next && (page.section === "profile" || page.section === "messages"))
        expect(await second.query(pub.exportPage, { after: next })).toBeNull();
      expect(parts.length).toBeLessThan(80);
    } while (next);
    const messages = parts.filter((p) => p.section === "messages").flatMap((p) => p.records.map((m) => m.body));
    expect(messages).toHaveLength(2011);
    expect(new Set(messages).size).toBe(2011);
    expect(messages).toContain("My edit https://example.invalid/post");
    expect(messages).toContain("message-2009");
    expect(JSON.stringify(parts)).toContain("mine@example.invalid");
  }, 30000);

  it("a temporary billing outage cannot hold the creator’s data or leave cancellation untried", async () => {
    vi.useFakeTimers();
    const { t, a, first } = await twoAccounts();
    const cancel = vi.fn().mockRejectedValueOnce(Error("temporary")).mockResolvedValueOnce({ status: "canceled" });
    vi.spyOn(billing, "getStripe").mockReturnValue({ subscriptions: { cancel } } as unknown as ReturnType<
      typeof billing.getStripe
    >);
    await t.run(async (ctx) => {
      const owner = await ctx.db.get(a);
      await ctx.db.patch(a, { plan: { ...owner!.plan, status: "active", stripeSubscriptionId: "sub_fixture" } });
    });
    expect(await first.mutation(pub.requestDelete, { confirm: "DELETE" })).toMatchObject({ ok: true });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await t.run((ctx) => ctx.db.get(a))).toBeNull();
    expect(cancel.mock.calls).toEqual([["sub_fixture"], ["sub_fixture"]]);
  });

  it("freezes immediately, invalidates access, drains multiple file batches and never calls a phone provider", async () => {
    vi.useFakeTimers();
    vi.stubEnv("CLERK_SECRET_KEY", undefined);
    const network = vi.fn(async () => new Response(null, { status: 500 }));
    vi.stubGlobal("fetch", network);
    const { t, a, b, first, second } = await twoAccounts();
    const held = await first.query(pub.exportPage, {});
    const { files, other } = await t.run(async (ctx) => {
      const other = await ctx.storage.store(new Blob(["unrelated"]));
      const m = { direction: "in" as const, surface: "imessage" as const, body: "record", ts: 1 };
      await ctx.db.insert("messages", { creatorId: b, ...m, fileId: other });
      const files = [];
      for (let i = 0; i < 112; i++) {
        const id = await ctx.storage.store(new Blob(["local-" + i]));
        files.push(id);
        await ctx.db.insert("messages", {
          creatorId: a,
          ...m,
          fileId: id,
          frames: [{ storageId: id, caption: "same twice" }],
        });
      }
      return { files, other };
    });
    for (let i = 0; i < 2; i++)
      expect(await first.mutation(pub.requestDelete, { confirm: "DELETE" })).toMatchObject({ ok: true });
    const frozen = await t.run((ctx) => ctx.db.get(a));
    expect(frozen).toMatchObject({ channel: { paired: false }, plan: { status: "deleting" } });
    expect(frozen?.shareToken).toBeUndefined();
    expect(frozen?.pairingToken).toBeUndefined();
    expect(await first.query(pub.exportPage, { after: held!.next! })).toBeNull();
    expect(await first.query(pub.exportMine, {})).toBeNull();
    expect(await first.action(pub.gone, { creatorId: a })).toEqual({ gone: false });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await first.action(pub.gone, { creatorId: a })).toEqual({ gone: true });
    expect(await second.action(pub.gone, { creatorId: a })).toEqual({ gone: false });
    expect(await t.action(pub.gone, { creatorId: a })).toEqual({ gone: false });
    expect(await t.run((ctx) => ctx.db.get(a))).toBeNull();
    for (const id of files) expect(await t.run((ctx) => ctx.db.system.get(id))).toBeNull();
    expect(await t.run((ctx) => ctx.db.system.get(other))).toBeTruthy();
    expect(await t.action(priv.run, { creatorId: a })).toMatchObject({ ok: true });
    expect(network).not.toHaveBeenCalled();
  }, 20000);
});
