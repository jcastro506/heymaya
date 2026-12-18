/** Same journey for the disposable Convex project and the in-memory suite.
 * Only public official page requests may leave the synthetic local run. */
import assert from "node:assert/strict";

export async function opportunityRun({ seed, read, say, change, audit, wait }) {
  const owner = await seed();
  const current = async () => {
    for (let n = 0; n < 30; n++) {
      const v = (await read()).pilot;
      assert.equal(v.owner, owner);
      if (!v.pendingUntil) return v;
      await wait();
    }
    throw Error("Local program verification timed out");
  };
  const mutate = async (op, options = {}) => {
    const { revision } = await current();
    const result = await change({ owner, revision, op, ...options });
    assert.ok(result.ok, "Rejected local action " + op);
    return result;
  };
  await mutate("forget");
  assert.equal((await current()).enabled, false);
  assert.ok(await say("Find me outdoor brands"));
  const outdoor = await current();
  const inquiry = outdoor.cards.find((card) => card.key === "coody");
  let handoff = "no verified contact";
  if (inquiry) {
    assert.equal(inquiry.route, "inquiry");
    const key = inquiry.key;
    const { draft } = await mutate("draft", { key });
    assert.equal(draft.email, "collaboration@coody.us");
    const permission = await mutate("handoff", { key });
    // Never follow a URL or open an email app in the rehearsal.
    assert.equal(permission.draft.email, draft.email);
    assert.equal((await current()).cards.find((c) => c.key === key).state, "handoff");
    assert.equal((await current()).history.length, 0);
    await mutate("sent", { key });
    await mutate("replied", { key });
    await mutate("declined", { key });
    assert.equal((await current()).history[0].state, "declined");
    handoff = "validated with synthetic manual outcomes";
  }
  assert.ok(await say("Brand offer: 2 videos for $300, paid ads in perpetuity. Can you review this?"));
  assert.equal((await current()).cadence, "off");
  for (const topic of outdoor.topics.filter((t) => !["outdoors", "video"].includes(t.key))) {
    await mutate("check", { topic: topic.key, studio: topic.key === "food" ? "Austin" : "none" });
    const v = await current();
    assert.equal(v.topic, topic.key);
    assert.ok(v.cards.every((c) => c.valid && c.expiresAt > c.checkedAt));
    assert.ok(!v.cards.some((c) => c.key === "coody"));
  }
  assert.ok(await say("Weekly opportunities on"));
  assert.equal((await current()).cadence, "weekly");
  assert.ok(await say("Weekly opportunities off"));
  const final = await current();
  assert.equal(final.cadence, "off");
  assert.equal(final.enabled, false);
  const state = await audit();
  assert.ok(!state.mailbox && !state.grant && !state.mailDraft && !state.contacted);
  assert.ok(
    state.sources.every((s) => s.checkedAt !== null),
    "Every checked source should have a local receipt",
  );
  return {
    handoff,
    externalMessages: 0,
    grants: 0,
    chargedReads: 0,
    weeklyRevoked: true,
    verified: state.sources.filter((s) => s.confirmed).map((s) => s.key),
    unavailable: state.sources.filter((s) => !s.confirmed).map((s) => s.key),
  };
}
