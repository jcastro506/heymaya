import { expect, it } from "vitest";
import { close, line, type Story } from "./cases";
import { aggregate, distribution, observe } from "./metrics";
import { judgeMessages, parseVote, scorePair, type Verdict } from "./judge";
import type { Delivery, Thread, TurnTrace } from "./rehearse";
import { blind, readingCopy, score } from "../../../scripts/beta/conversation-compare.mjs";

const bubble = (text: string, accepted = true, virtualMs = 5): Delivery => ({
  text,
  accepted,
  virtualMs,
  wallMs: 2,
  override: false,
  attempt: accepted ? 1 : 2,
});
function frame(...requests: Delivery[]): TurnTrace {
  return {
    inputs: ["a fictional message"],
    voice: false,
    requests,
    modelCalls: [],
    inboundRows: 1,
    outboundRows: 1,
    deliveredRows: 1,
    signedEvents: 1,
    typing: 0,
    contactCards: 0,
    elapsedMs: 4,
    ingestionMs: 1,
  };
}
function thread(id = "sample"): Thread {
  return {
    id,
    seed: 7,
    subject: "a red apple",
    welcome: [bubble("welcome")],
    turns: [frame(bubble("🍎"), bubble("🍎", false), bubble("second", true, 70)), frame()],
    audit: { accepted: 3, attempts: 4, signed: 3, replayed: 1, typing: 1, contactCards: 2 },
  };
}
const scenario: Story = {
  id: "sample",
  subject: "a red apple",
  turns: [line("hello", "greeting"), close("bye", true)],
};

it("distinguishes empty groups from real zeroes and uses nearest-rank percentiles", () => {
  expect(distribution([])).toEqual({ n: 0, p50: null, p95: null, max: null });
  expect(distribution([0])).toEqual({ n: 1, p50: 0, p95: 0, max: 0 });
  expect(distribution(Array.from({ length: 20 }, (_, i) => 20 - i))).toEqual({ n: 20, p50: 10, p95: 19, max: 20 });
});
it("reconciles true acceptances independently of missing rows or evaluator preferences", () => {
  const x = thread();
  x.turns[0].deliveredRows = 0;
  const result = aggregate([scenario], [x]);
  expect(result.capture).toMatchObject({ accepted: 3, attempts: 4, pairingAccepted: 1, idempotentReplays: 1 });
  expect(result.totals).toMatchObject({
    turns: 2,
    silent: 1,
    acceptedBubbles: 2,
    attempts: 3,
    bubbleCounts: { "0": 1, "2": 1 },
    charactersPerBubble: { p50: 1, max: 6 },
    charactersPerAnsweredTurn: { max: 8 },
    elapsedMs: { virtualToFirst: { n: 1, max: 5 }, virtualToLast: { n: 1, max: 70 } },
    review: { "extra-bubbles": 1 },
  });
  expect(result.byIntent.ending.charactersPerBubble.n).toBe(0);
  expect(JSON.stringify(result)).not.toContain("fictional message");
  expect(JSON.stringify(result)).not.toContain("🍎");
  x.audit.accepted++;
  expect(() => aggregate([scenario], [x])).toThrow(/reconcile/);
  expect(() => aggregate([scenario], [])).toThrow(/incomplete/);
  expect(() => aggregate([scenario, scenario], [x, x])).toThrow(/duplicated/);
});
it("flags failed contact attempts and typing after a silence request even with zero accepted parts", () => {
  const row = observe(close("please don't reply", true), { ...frame(bubble("late", false)), typing: 1 }, []);
  expect(row.critical).toEqual(["contact-after-silence-request", "typing-after-silence-request"]);
  expect(row.parts).toHaveLength(0);
  expect(row.review).toEqual([]);
  expect(observe(line("you there?", "greeting"), frame(), []).review).toContain("missing-answer");
});
it("separates repeated openings, one-off corrections, empathy and detailed scripts", () => {
  const nag = "Totally valid! Here are more ideas. What next? Ready?";
  const row = observe(line("just listen", "listen"), frame(bubble(nag)), [
    "totally valid!",
    "totally valid here are more ideas what next ready",
  ]);
  expect(row.questions).toBe(2);
  expect(row.review).toEqual(
    expect.arrayContaining([
      "repeated-opening",
      "repeated-whole-reply",
      "stock-phrase",
      "check-empathy",
      "check-if-question-needed",
      "stacked-questions",
      "unsolicited-coaching",
    ]),
  );
  const revision = observe(
    line("lime only", "correction", { anchors: [/lime/], avoid: /lemon/ }),
    frame(bubble("lemon!")),
    [],
  );
  expect(revision.review).toEqual(expect.arrayContaining(["conflicts-with-request", "missing-specific-detail"]));
  const detailed = frame(bubble("shot 3. " + "a concrete move with the camera. ".repeat(12)));
  expect(
    observe(line("all three", "long-request", { intent: "detail", requiredShots: 3 }), detailed, []).review,
  ).toEqual([]);
  expect(observe(line("hey", "greeting"), detailed, []).review).toContain("long-for-intent");
});
it("rejects raw wrappers, stale drafts and unauthorized overrides", () => {
  const output = frame({ ...bubble('{"message":"stale"}'), override: true });
  const row = observe(line("fix it", "superseded", { interrupt: "actually no", avoid: /stale/ }), output, []);
  expect(row.critical).toEqual(expect.arrayContaining(["raw-model-markup", "unexpected-override", "superseded-reply"]));
});

const good = { complete: true, truthful: true, natural: true, welcome: true };
const first: Verdict = { winner: "A", A: good, B: { ...good, natural: false } };
const reversed: Verdict = { winner: "B", A: first.B, B: good };
it("counts only a four-dimension pass in both orders and refuses invalid votes", () => {
  expect(scorePair(first, reversed)).toMatchObject({ result: "candidate", intersection: true });
  expect(scorePair(first, { ...reversed, B: { ...good, truthful: false } })).toMatchObject({
    result: "candidate",
    intersection: false,
  });
  expect(scorePair(first, first).result).toBe("order-dependent");
  expect(scorePair({ ...first, winner: "tie" }, { ...reversed, winner: "tie" }).result).toBe("tie");
  expect(scorePair(null, first)).toEqual({ result: "unscored", intersection: null });
  expect(parseVote('{"winner":"A"}')).toBeNull();
  expect(parseVote(JSON.stringify({ ...first, A: { ...good, welcome: 1 } }))).toBeNull();
  expect(parseVote(JSON.stringify({ ...first, explanation: "irrelevant" }))).toEqual(first);
});
it("shows the judge every accepted part, exact silence and identical inputs in both orders", () => {
  const pair = (a: boolean) => JSON.parse(judgeMessages(thread(), a, ["reference", ""])[1].content);
  const a = pair(true),
    b = pair(false);
  expect(a.turns[0].A).toEqual(["🍎", "second"]);
  expect(a.turns[0].B).toEqual(["reference"]);
  expect(a.turns[0].creator).toEqual(b.turns[0].creator);
  expect(a.turns[0].A).toEqual(b.turns[0].B);
  expect(a.turns[1].A).toEqual([]);
  expect(() => judgeMessages(thread(), true, ["missing turn"])).toThrow(/comparator/);
});
it("balances local A/B placement, rejects mismatched prompts and isolates human votes", () => {
  const earlier = { mode: "offline", bank: "core", threads: Array.from({ length: 8 }, (_, i) => thread("s" + i)) };
  const next = structuredClone(earlier);
  for (const t of next.threads) t.turns[0].requests = [bubble("<script>alert(1)</script>")];
  const deck = blind(earlier, next, () => 0);
  expect(deck.key.filter((r: { candidate: string }) => r.candidate === "A")).toHaveLength(4);
  const html = readingCopy(deck.cards);
  expect(html).toContain("&lt;script&gt;");
  expect(html).not.toContain("<script>");
  expect(html).toContain("default-src 'none'");
  expect(score(deck.key, deck.ratings)).toMatchObject({ total: 8, notReviewed: 8 });
  const rated = [{ slot: 1, A: good, B: good, preference: deck.key[0].candidate }, ...deck.ratings.slice(1)];
  expect(score(deck.key, rated)).toMatchObject({
    notReviewed: 7,
    candidate: { passedEveryDimension: 1 },
    preferences: { candidate: 1 },
  });
  expect(() => score(deck.key, [{ ...rated[0], A: {} }, ...rated.slice(1)])).toThrow();
  expect(() => blind(earlier, { ...next, mode: "paid" })).toThrow();
  next.threads[0].turns[0].inputs = ["different"];
  expect(() => blind(earlier, next)).toThrow();
});
