/**
 * §15.3: code decides the route. Commands never reach a model; links parse to a
 * platform, a handle and "their own"; files route by MIME; everything else is text.
 * Commands are enforced by rows (plan status, a tombstone).
 */
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import schema from "../../schema";
import { internal } from "../../_generated/api";
import { modules } from "../../../tests/_modules";
import { seedCreator } from "../../../tests/lib/creatorRow";
import { classifyInbound, looksMultiPart, parseLink } from "../inbound";

const handles = { tiktok: "runwithmaya", instagram: "run.with.maya" };

describe("classifyInbound", () => {
  it("commands, by code, with punctuation and case", () => {
    expect(classifyInbound({ text: "STOP.", kind: "inbound", handles })).toEqual({ route: "command", command: "stop" });
    expect(classifyInbound({ text: "too much", kind: "inbound", handles })).toEqual({ route: "command", command: "stop" });
    expect(classifyInbound({ text: "resume!", kind: "inbound", handles })).toEqual({ route: "command", command: "resume" });
    expect(classifyInbound({ text: "forget that", kind: "inbound", handles })).toEqual({ route: "command", command: "forget" });
    expect(classifyInbound({ text: "can i talk to a real person", kind: "inbound", handles })).toEqual({ route: "command", command: "person" });
    expect(classifyInbound({ text: "delete my account", kind: "inbound", handles })).toEqual({ route: "command", command: "delete" });
    // Live 2026-10-21: this one reached the crisis path. Leaving an app is a command, never distress.
    for (const t of ["i want to delete my account", "I wanna delete my account.", "how do i delete my account?", "can you close my account please"]) expect(classifyInbound({ text: t, kind: "inbound", handles }), t).toEqual({ route: "command", command: "delete" });
    expect(classifyInbound({ text: "i want to delete my old video", kind: "inbound", handles }).route).not.toBe("command");
    expect(classifyInbound({ text: "send me my mission control link", kind: "inbound", handles })).toEqual({ route: "command", command: "mission_control", topic: "today" });
    expect(classifyInbound({ text: "show me my Mission Control for this week's plan", kind: "inbound", handles })).toEqual({ route: "command", command: "mission_control", topic: "plan" });
    expect(classifyInbound({ text: "should i stop doing skits?", kind: "inbound", handles }).route).toBe("text");
  });

  it("links parse to platform, handle, post id, and 'own' by handle", () => {
    expect(parseLink("look https://www.tiktok.com/@someoneelse/video/7301234567890123456 wild")).toEqual({ platform: "tiktok", url: "https://www.tiktok.com/@someoneelse/video/7301234567890123456", handle: "someoneelse", postId: "7301234567890123456" });
    expect(parseLink("https://www.instagram.com/reel/C9abcDEfgh/")).toMatchObject({ platform: "instagram", postId: "C9abcDEfgh", handle: null });
    expect(classifyInbound({ text: "https://www.tiktok.com/@RunWithMaya/video/7300000000000000000 thoughts?", kind: "inbound", handles })).toMatchObject({ route: "link", own: true });
    expect(classifyInbound({ text: "https://www.tiktok.com/@other/video/7300000000000000001", kind: "inbound", handles })).toMatchObject({ route: "link", own: false });
    expect(classifyInbound({ text: "https://vm.tiktok.com/ZMabc123/", kind: "inbound", handles })).toMatchObject({ route: "link", own: false, link: { handle: null } });
  });

  it("files route by MIME; unknown MIME is 'other'", () => {
    expect(classifyInbound({ text: "", kind: "file", mime: "video/mp4", handles })).toEqual({ route: "file", media: "video" });
    expect(classifyInbound({ text: "", kind: "file", mime: "image/jpeg", handles })).toEqual({ route: "file", media: "image" });
    expect(classifyInbound({ text: "", kind: "file", mime: "audio/ogg", handles })).toEqual({ route: "file", media: "audio" });
    expect(classifyInbound({ text: "", kind: "file", mime: "application/pdf", handles })).toEqual({ route: "file", media: "other" });
  });

  it("plain text is text: intent is the classifier's job, not a pattern's", () => {
    expect(classifyInbound({ text: "why is @fastguy growing so fast", kind: "inbound", handles }).route).toBe("text");
    expect(classifyInbound({ text: "what was that idea about the shoe rack", kind: "inbound", handles }).route).toBe("text");
  });
});

describe("commands are rows", () => {
  it("stop pauses her texting first (the gate then refuses), resume brings her back, billing untouched", async () => {
    const t = convexTest(schema, modules);
    const creatorId = await t.run((ctx) => seedCreator(ctx, "a", { plan: { status: "active", founding: true }, channel: { paired: true }, timezone: "UTC" }));
    const stop = await t.mutation(internal.agent.commands.apply, { creatorId, command: "stop" });
    expect(stop.body).toMatch(/stop texting you first/);
    const paused = await t.run((ctx) => ctx.db.get(creatorId));
    expect(paused?.messagingPausedAt).toBeTypeOf("number");
    expect(paused?.plan.status).toBe("active");
    const rails = await t.query(internal.scout.gate.railsFor, { creatorId, now: Date.UTC(2026, 8, 2, 13, 0) });
    expect(rails?.rails.ok).toBe(false);
    expect(rails?.rails.reason).toMatch(/stop texting/);
    const resume = await t.mutation(internal.agent.commands.apply, { creatorId, command: "resume" });
    expect(resume.resumed).toBe(true);
    const back = await t.run((ctx) => ctx.db.get(creatorId));
    expect(back?.messagingPausedAt).toBeUndefined();
    expect(back?.plan.status).toBe("active");
  });

  it("forget tombstones the most recent live note without repeating private words", async () => {
    const t = convexTest(schema, modules);
    const creatorId = await t.run((ctx) => seedCreator(ctx, "a", { notes: [{ id: "n1", text: "training for chicago", kind: "life", at: 1 }, { id: "n2", text: "hates filming mornings", kind: "fact", at: 2 }] }));
    const r = await t.mutation(internal.agent.commands.apply, { creatorId, command: "forget" });
    expect(r.body).toContain("removed");
    expect(r.body).not.toContain("hates filming mornings");
    const c = await t.run((ctx) => ctx.db.get(creatorId));
    expect(c?.notes.find((n) => n.id === "n2")?.tombstonedAt).toBeTypeOf("number");
    expect(c?.notes.find((n) => n.id === "n1")?.tombstonedAt).toBeUndefined();
  });

  it("delete never happens from a text; it points at the app, with no dead link", async () => {
    const t = convexTest(schema, modules);
    const creatorId = await t.run((ctx) => seedCreator(ctx, "a"));
    const r = await t.mutation(internal.agent.commands.apply, { creatorId, command: "delete" });
    expect(r.body).toMatch(/Maya app, under You/);
    expect(r.body).not.toMatch(/https?:/);
    expect((await t.run((ctx) => ctx.db.get(creatorId)))?.plan.status).not.toBe("deleting");
  });

  it("asking for the old dashboard points them at the app, with no link to a retired page (2026-10-13)", async () => {
    const previous = process.env.APP_URL;
    process.env.APP_URL = "https://staging.hey-maya.ai";
    try {
      const t = convexTest(schema, modules);
      const creatorId = await t.run((ctx) => seedCreator(ctx, "a"));
      const r = await t.mutation(internal.agent.commands.apply, { creatorId, command: "mission_control", topic: "ideas" });
      expect(r.body).toMatch(/Maya app, under Ideas/);
      expect(r.body).not.toContain("/app/");
      expect(r.body).not.toContain(String(creatorId));
      expect(r.body).not.toMatch(/token=/i);
    } finally {
      if (previous === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = previous;
    }
  });
});

describe("forget, by topic (live 2026-09-09)", () => {
  it("names the thing to forget; a bare forget-that stays the latest-thing command", () => {
    const h = { handles: { tiktok: "a" } };
    expect(classifyInbound({ text: "forget what i told you about my sister", kind: "inbound", ...h })).toMatchObject({ route: "command", command: "forget", topic: "my sister" });
    expect(classifyInbound({ text: "Forget the thing about the marathon.", kind: "inbound", ...h })).toMatchObject({ route: "command", command: "forget", topic: "the marathon" });
    expect(classifyInbound({ text: "forget about mochi", kind: "inbound", ...h })).toMatchObject({ route: "command", command: "forget", topic: "mochi" });
    expect(classifyInbound({ text: "forget that", kind: "inbound", ...h })).toEqual({ route: "command", command: "forget" });
    expect(classifyInbound({ text: "i keep forgetting to post about the race", kind: "inbound", ...h })).toMatchObject({ route: "text" });
  });
});

describe("more than one ask in a message (live 2026-09-09)", () => {
  it("three things is three things; a single sentence is not", () => {
    expect(looksMultiPart("three things. set my quiet hours to 11pm to 9am. remind me what i told you about voiceovers. and what's my best posting hour lately?")).toBe(true);
    expect(looksMultiPart("no messages before 10am")).toBe(false);
    expect(looksMultiPart("move the film block to thursday 6pm and add an edit block sunday morning, then tell me what the week looks like")).toBe(true);
    expect(looksMultiPart("love that idea, i'll film it tomorrow")).toBe(false);
  });
});
