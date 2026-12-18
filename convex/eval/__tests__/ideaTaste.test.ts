/**
 * The idea taste test: the operator rates ideas blind, and those ratings become the golden set.
 * Blind means blind (no source, no reasoning, no judge score before rating); nothing is readable or
 * writable outside a signed-in operator session; a batch imports once; the score is arithmetic on the labels.
 */
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import schema from "../../schema";
import { api, internal } from "../../_generated/api";
import { modules } from "../../../tests/_modules";
import { FLAGS, scoreOf } from "../ideaTaste";

const account = { handles: { tiktok: "adinawilliamsss" }, summary: "Jersey City coffee hunts", themes: ["coffee"], note: null };
const item = (source: "maya" | "baseline", text: string, wouldSend = 2) => ({ source, account, text, evidence: source === "maya" ? ["https://www.tiktok.com/@x/video/1"] : [], fitWhy: source === "maya" ? "her walking taste tests beat her normal" : null, judge: { corny: 0, generic: 0, flattering: 0, toolSpeak: 0, specific: 3, wouldSend, note: "", model: "m" }, batch: "fw-test-1" });
const items = [item("maya", "rate the three closest cafes to the PATH, one take each"), item("baseline", "Try a day-in-my-life vlog!", 1), item("maya", "the $4 vs $9 latte blind test on Newark Ave"), item("baseline", "Share your top 5 coffee tips", 3)];

const operator = { subject: "user_editor", issuer: "https://identity.example.test" };
beforeEach(() => {
  vi.stubEnv("CLERK_JWT_ISSUER_DOMAIN", operator.issuer);
  vi.stubEnv("MAYA_OPERATOR_SUBJECTS", "user_b, " + operator.subject);
});
afterEach(() => vi.unstubAllEnvs());

describe("idea taste test", () => {
  it("requires a signed-in allowlisted subject at the configured issuer for every read and write", async () => {
    const t = convexTest(schema, modules);
    await t.mutation(internal.eval.ideaTaste.importItems, { batch: "fw-test-1", items });
    const editor = t.withIdentity(operator);
    const first = (await editor.query(api.eval.ideaTaste.next, {}))!.item!;
    vi.stubEnv("OPS_TOKEN", "retired");
    for (const reader of [t, t.withIdentity({...operator, subject: "user_edit"}),
        t.withIdentity({...operator, issuer: "https://different.example.test"})]) {
      expect(await reader.query(api.eval.ideaTaste.next, {})).toBeNull();
      expect(await reader.query(api.eval.ideaTaste.results, {})).toBeNull();
      expect(await reader.mutation(api.eval.ideaTaste.rate,
        { id: first.id as never, wouldFilm: true, flags: [] })).toEqual({ ok: false });
    }
    vi.stubEnv("MAYA_OPERATOR_SUBJECTS", undefined);
    expect(await editor.query(api.eval.ideaTaste.next, {})).toBeNull();
    expect(await t.run((ctx) => ctx.db.query("evalLabels").collect())).toHaveLength(0);
  });

  it("is blind: the next idea never says who wrote it, why, or what the judge thought", async () => {
    const t = convexTest(schema, modules);
    await t.mutation(internal.eval.ideaTaste.importItems, { batch: "fw-test-1", items });
    const n = (await t.withIdentity(operator).query(api.eval.ideaTaste.next, {}))!;
    expect(n).toMatchObject({ done: false, rated: 0, total: 4, flags: FLAGS });
    expect(Object.keys(n.item!).sort()).toEqual(["account", "id", "text"]);
    expect(JSON.stringify(n)).not.toMatch(/baseline|maya"|fitWhy|wouldSend|beat her normal/);
  });

  it("a batch imports once; rating walks every idea; unknown flags are dropped; the reveal scores each source", async () => {
    const t = convexTest(schema, modules);
    expect(await t.mutation(internal.eval.ideaTaste.importItems, { batch: "fw-test-1", items })).toEqual({ imported: 4, skipped: null });
    expect((await t.mutation(internal.eval.ideaTaste.importItems, { batch: "fw-test-1", items })).imported).toBe(0);
    const seen: string[] = [];
    for (let i = 0; i < 4; i++) {
      const n = (await t.withIdentity(operator).query(api.eval.ideaTaste.next, {}))!;
      seen.push(n.item!.text);
      const mine = items.find((x) => x.text === n.item!.text)!;
      await t.withIdentity(operator).mutation(api.eval.ideaTaste.rate, { id: n.item!.id as never, wouldFilm: mine.source === "maya", flags: mine.source === "maya" ? [] : ["generic", "made up flag"], note: "n" });
    }
    expect(new Set(seen).size).toBe(4);
    expect(await t.withIdentity(operator).query(api.eval.ideaTaste.next, {})).toMatchObject({ done: true, rated: 4, item: null });
    const r = (await t.withIdentity(operator).query(api.eval.ideaTaste.results, {}))!;
    expect(r).not.toHaveProperty("rows");
    expect(r.maya).toMatchObject({ rated: 2, wouldFilmPct: 100, cleanPct: 100, judgeAgreesPct: 100 });
    expect(r.baseline).toMatchObject({ rated: 2, wouldFilmPct: 0, cleanPct: 0 });
    expect(r.baseline.flags.generic).toBe(100);
    expect(r.baseline.judgeAgreesPct, "the judge liked one baseline idea the operator didn't").toBe(50);
    const labels = await t.run((ctx) => ctx.db.query("evalLabels").collect());
    expect(labels.every((l) => (l.flags ?? []).every((f) => (FLAGS as readonly string[]).includes(f)))).toBe(true);
    expect(await t.query(internal.eval.ideaTaste.exportLabels, {})).toHaveLength(4);
  });

  it("does not expose historical messages, scores, links or another reviewer’s notes", async () => {
    const t = convexTest(schema, modules);
    const editor = t.withIdentity(operator);
    await t.run(ctx => ctx.db.insert("evalRuns", {suite:"idea_taste", skill:"idea", text:"private",
      checks:[], pass:true, trace:{batch:"old", source:"maya"}, at:Date.now()}));
    expect(await editor.query(api.eval.ideaTaste.next, {})).toMatchObject({total:0, item:null});
    await t.mutation(internal.eval.ideaTaste.importItems, { batch:"fw-test-1", items });
    const first = (await editor.query(api.eval.ideaTaste.next, {}))!.item!;
    const input = {id:first.id as never,wouldFilm:true,flags:[],note:"reviewer secret"};
    expect(await editor.mutation(api.eval.ideaTaste.rate, input)).toEqual({ok:true});
    expect(await editor.mutation(api.eval.ideaTaste.rate, input)).toEqual({ok:false});
    expect(JSON.stringify(await editor.query(api.eval.ideaTaste.results,{}))).not.toMatch(/reviewer secret|private|tiktok.com/);
  });

  it("scoreOf is plain arithmetic", () => {
    expect(scoreOf([])).toMatchObject({ rated: 0, wouldFilmPct: 0, judgeAgreesPct: null });
    expect(scoreOf([{ wouldFilm: true, flags: [], judgeWouldSend: 3 }, { wouldFilm: false, flags: ["cheesy"], judgeWouldSend: 3 }])).toMatchObject({ rated: 2, wouldFilmPct: 50, cleanPct: 50, judgeAgreesPct: 50 });
  });
});
