import { convexTest } from "convex-test";
import { expect, it } from "vitest";
import { api, internal } from "../../_generated/api";
import schema from "../../schema";
import { modules } from "../../../tests/_modules";
import { seedCreator } from "../../../tests/lib/creatorRow";

const status = internal.core.aiConsent.mayUse;
const set = api.core.aiConsent.set;
const setup = async (overrides = {}) => {
  const t = convexTest(schema, modules);
  const creatorId = await t.run((ctx) =>
    seedCreator(ctx, "choice", {
      plan: { status: "comped", founding: false },
      beta: { slot: 1, joinedAt: Date.now(), adultConfirmedAt: Date.now() },
      ...overrides,
    }),
  );
  const owner = t.withIdentity({ subject: "u_choice" });
  return { t, creatorId, owner };
};

it("binds each change to an authenticated owner and a current revision, even across phones", async () => {
  const { t, owner, creatorId } = await setup();
  const otherId = await t.run((ctx) =>
    seedCreator(ctx, "elsewhere", {
      beta: { slot: 2, joinedAt: 1, adultConfirmedAt: 1 },
    }),
  );
  const off = { owner: creatorId, enabled: false, revision: 1 };
  expect((await t.mutation(set, off)).ok).toBe(false);
  expect((await owner.mutation(set, { ...off, owner: otherId })).ok).toBe(
    false,
  );
  expect(await t.query(status, { creatorId })).toBe(true);
  expect(await owner.mutation(set, off)).toEqual({ ok: true });
  expect(await owner.query(api.ui.settings, {})).toMatchObject({
    aiSharing: { ...off, revision: 2 },
  });
  expect(await t.query(status, { creatorId })).toBe(false);
  expect((await owner.mutation(set, { ...off, enabled: true })).ok).toBe(false);
  expect(await t.query(status, { creatorId: otherId })).toBe(true);
  expect(await t.run((ctx) => ctx.db.get(creatorId))).toMatchObject({
    contactEpoch: 1,
  });
  expect(
    await owner.mutation(set, { ...off, revision: 2, enabled: true }),
  ).toEqual({ ok: true });
  expect(await t.query(status, { creatorId })).toBe(true);
  expect(await t.run((ctx) => ctx.db.get(creatorId))).toMatchObject({
    contactEpoch: 2,
    aiSharing: { revision: 3 },
  });
});

it("does not consume messages after withdrawal, still accepts STOP and preserves it across re-enabling", async () => {
  const { t, owner, creatorId } = await setup({
    channel: { kind: "imessage", paired: true },
  });
  const change = { owner: creatorId, enabled: false, revision: 1 };
  expect((await owner.mutation(set, change)).ok).toBe(true);
  expect(
    (await owner.mutation(api.core.pairing.createPairingLink, {})).ok,
  ).toBe(false);
  const receive = internal.core.imessage.receiveInbound;
  for (const kind of ["inbound", "file", "reaction", "button"]) {
    expect(
      await t.mutation(receive, {
        creatorId,
        channelMessageId: kind,
        kind,
        body: "no thanks",
      }),
    ).toMatchObject({ recorded: false });
  }
  expect(await t.run((ctx) => ctx.db.query("messages").collect())).toHaveLength(
    0,
  );
  expect(
    await t.mutation(receive, {
      creatorId,
      channelMessageId: "q",
      kind: "optout",
      body: "STOP",
    }),
  ).toMatchObject({ recorded: true, firstOptOut: true });
  expect(
    (await owner.mutation(set, { ...change, enabled: true, revision: 2 })).ok,
  ).toBe(true);
  expect(await owner.query(api.ui.settings, {})).toMatchObject({
    optedOut: true,
    aiSharing: { enabled: true },
  });
  expect(
    await t.mutation(receive, {
      creatorId,
      channelMessageId: "b",
      kind: "inbound",
      body: "hello",
    }),
  ).toMatchObject({ recorded: false });
});

it("requires a fresh choice on older beta accounts and refuses a deleted or deleting account", async () => {
  const { t, owner, creatorId } = await setup({ aiSharing: undefined });
  expect(await t.query(status, { creatorId })).toBe(false);
  expect(await owner.query(api.ui.settings, {})).toMatchObject({
    aiSharing: { enabled: false, revision: 0 },
  });
  const on = { owner: creatorId, revision: 0, enabled: true };
  expect((await owner.mutation(set, on)).ok).toBe(true);
  await t.run((ctx) =>
    ctx.db.patch(creatorId, { plan: { status: "deleting", founding: false } }),
  );
  expect(await t.query(status, { creatorId })).toBe(false);
  expect((await owner.mutation(set, { ...on, revision: 1 })).ok).toBe(false);
  await t.run((ctx) => ctx.db.delete(creatorId));
  expect(await t.query(status, { creatorId })).toBe(false);
});
