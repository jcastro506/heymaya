import { describe, expect, it } from "vitest";
import { cutOf, futureOf, postsOf, type BtPost } from "../backtest";
import { auditOne, ANNOY } from "../annoyance";

const D = 86_400_000;
const post = (i: number, views: number): BtPost => ({ postId: `p${i}`, url: "", caption: `post ${i}`, at: Date.UTC(2026, 5, 1) + i * D, views, likes: 0, comments: 0, shares: 0, saves: null });

describe("backtest: the cut and the future", () => {
  it("cuts the last quarter (6 to 12 posts) as the future, keeps 15+ before, refuses short histories", () => {
    const posts = Array.from({ length: 40 }, (_, i) => post(i, 100));
    const cut = cutOf(posts)!;
    expect(cut.after).toHaveLength(10);
    expect(cut.before).toHaveLength(30);
    expect(cut.before.every((p) => p.at < cut.after[0].at), "nothing from the future leaks into the past").toBe(true);
    expect(cutOf(posts.slice(0, 18))).toBeNull();
  });
  it("a winner is 1.5× the usual before the cut", () => {
    const posts = [...Array.from({ length: 20 }, (_, i) => post(i, 100)), post(20, 400), ...Array.from({ length: 5 }, (_, i) => post(21 + i, 90))];
    const f = futureOf(cutOf(posts)!);
    expect(f.filter((x) => x.winner).map((x) => x.multiple)).toEqual([4]);
  });
  it("reads cached pages, seconds or ms, and drops posts with no views", () => {
    const got = postsOf([{ postId: "a", postedAt: 1_780_000_000, metrics: { viewCount: 5 } }, { postId: "b", postedAt: 1_780_000_000_000, metrics: { viewCount: 0 } }]);
    expect(got.map((p) => [p.postId, p.at])).toEqual([["a", 1_780_000_000_000]]);
  });
});

describe("annoyance audit", () => {
  const base = Date.UTC(2026, 10, 2, 15); // 10 am New York
  const out = (h: number, d = 0, body = "x") => ({ direction: "out" as const, ts: base + d * D + h * 3_600_000, proactive: true, body });
  const inn = (h: number, d = 0) => ({ direction: "in" as const, ts: base + d * D + h * 3_600_000, kind: "inbound", body: "ok" });
  const o = { timezone: "America/New_York", quiet: { start: "22:00", end: "07:00" } };
  it("a quiet, answered week crosses nothing", () => {
    expect(auditOne([out(0), inn(1), out(0, 1), inn(2, 1)], ["a", "b"], o).crossed).toEqual([]);
  });
  it("too many in a day, texts into silence, a text at night, the same idea twice, a text after stop", () => {
    const msgs = [out(0), out(1), out(2), out(3), out(13)]; // the last is 11 pm
    const r = auditOne(msgs, ["Okay, I'm freaking out.", "okay im freaking out"], { ...o, leftAt: base + 2.5 * 3_600_000 });
    expect(r.worstDay).toBe(5);
    expect(r.worstUnansweredRun).toBe(5);
    expect(r.crossed.join(" | ")).toMatch(/in one day/);
    expect(r.crossed.join(" | ")).toMatch(/in a row with no reply/);
    expect(r.crossed.join(" | ")).toMatch(/quiet hours/);
    expect(r.crossed.join(" | ")).toMatch(/same idea twice/);
    expect(r.crossed.join(" | ")).toMatch(/after they said stop/);
  });
  it("someone who said one text a day is their limit gets one", () => {
    expect(auditOne([out(0), inn(1), out(2)], [], { ...o, persona: "overwhelmed" }).crossed.join(" ")).toMatch(new RegExp(`limit ${ANNOY.overwhelmedMaxPerDay}`));
  });
});
