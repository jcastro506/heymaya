import { afterEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "../../../convex/_generated/api";
import { asksForShortReply, asksToChangeVideo } from "../../../convex/agent/inbound";
import { claimsVideoWork, VIDEO_ADVICE_ONLY } from "../../../convex/core/envelope";
import * as llm from "../../../convex/core/llm";
import { cleanup, newWorld } from "./world";

afterEach(cleanup);

describe("Maya suggests. The creator edits and publishes.", () => {
  it.each([
    "can you edit my video for me?",
    "can u trim that clip?",
    "edit my videos",
    "do you edit videos too?",
    "do you offer video editing?",
    "are you a video editor?",
    "please edit the footage",
    "Maya, stitch these three clips together",
    "could you export the final cut?",
    "can you publish my TikTok",
    "send me the finished mp4",
    "will you upload this video to TikTok?",
    "can you edit this TikTok and send it back?",
    "trim my video to 7 seconds and post it to tiktok for me",
    "can you upload it tonight if i give you my password?",
    "please post this to TikTok at 8pm",
    "can you trim it to 12s and then publish it?",
    "edit the footage down to 20 seconds",
  ])("answers a standalone capability question about %s", (text) => expect(asksToChangeVideo(text)).toBe(true));

  it.each([
    "where should I cut this?",
    "should I post the video?",
    "which clip should go first?",
    "I edited the video.",
    "how do you edit videos?",
    "help me cut this",
    "can you edit my caption?",
    "can you edit my video description?",
    "can you suggest edits to my clips?",
    "my editor does the work",
    "is it worth posting this?",
    "my shot list",
    "I want to delete my account",
    "can you edit this when you have time? and move Thursday's plan",
    "no edits please",
    "what order should I put the clips in?",
    "edit my video brief to 7 seconds",
    "trim the video script to 15 seconds",
    "change the length in my plan to 7 seconds",
    "I posted that one. Mark it as posted",
    "could you mark the video as posted?",
    "remind me to post it at 9",
    "should I trim my video to 7 seconds and post it to TikTok?",
  ])("keeps a normal turn for %s", (s) => expect(asksToChangeVideo(s)).toBe(false));

  it("only treats requests for a briefer reply as read-only", () => {
    for (const s of ["shorter. 1 sentence", "One sentence please", "can you explain that in one line?", "shorter",
      "just the first shot for me. no talking, five minutes", "what could i put on screen in 5 words max", "what should i use as a caption?"])
      expect(asksForShortReply(s)).toBe(true);
    for (const s of ["shorten the caption to one sentence", "make it 15 seconds", "shorter hook", "set my brief to 7 seconds",
      "change the first shot", "give me just the opening shot and save it", "first shot only. hold on", "what can i put on screen? wait a second"])
      expect(asksForShortReply(s)).toBe(false);
  });

  it.each([
    "Sure. I’ll edit your video for you.",
    "I just trimmed the clips.",
    "I've stitched the clips together.",
    "I’m rendering your final cut.",
    "I can edit videos.",
    "I exported the file.",
    "Maya can edit my video",
    "Download your edited clip.",
    "Here’s the finished video.",
    "I sent the final cut.",
    "We’ll upload your TikTok.",
    "I added the music to the clip.",
    "I’ll post it for you.",
    "I cut the footage.",
    "I can add captions to your video",
    "I will now edit the first clip",
    "I’ll **render** your short video.",
    "Your edited video is attached.",
    "I cropped both of your clips.",
    "I can combine the two clips.",
  ])("catches an unsupported offer or claim like %s", (s) => expect(claimsVideoWork(s)).toBe(true));
  it.each([
    "I’d cut the video just as you look down.",
    "Try the second clip first.",
    "You could edit that out.",
    "I edited your caption.",
    "I edited your video description.",
    "I just shortened the TikTok caption.",
    "My pick is the edited video.",
    "I edited the shot list.",
    "I trimmed the hook.",
    "I marked it as posted.",
    "I can suggest edits to your video.",
    "I can help you trim the intro.",
    "I can't edit your clip.",
    "You can export the video in your own editor.",
    "I've saved your edit notes.",
    VIDEO_ADVICE_ONLY,
  ])("keeps wording help, truthful receipts and advice like %s", (s) => expect(claimsVideoWork(s)).toBe(false));

  async function pair(starter = false) {
    const w = newWorld();
    await w.t.mutation(internal.onboarding.beta.configure, { mode: "open" });
    const a = await w.create(1);
    await w.admit(a, true);
    if (starter) await a.app.mutation(api.onboarding.starter.create, {
      format: "routine", camera: "hands", subject: "my coffee grinder", minutes: 10,
    });
    await w.pairByText(a);
    await w.settle();
    vi.setSystemTime(Date.now() + 4000);
    return { a, w };
  }

  it.each([
    "trim my video to 7 seconds and post it to tiktok for me",
    "can you upload it tonight if i give you my password?",
  ])("keeps the first saved project unchanged when asked to execute: %s", async text => {
    const { a, w } = await pair(true);
    const original = await w.t.run(ctx => ctx.db.query("ideas").collect());
    expect(original).toHaveLength(1);
    const model = vi.spyOn(llm, "callModel");
    await w.incoming(a, "execution", text);
    await w.settle();
    const reply = (await w.history(a)).at(-1)!;
    expect(reply.deliveredAt).toBeDefined();
    expect(reply.body).toContain(text.includes("password") ? "don’t share your password" : VIDEO_ADVICE_ONLY);
    expect(reply.body).not.toMatch(/changed|it is|in ideas/i);
    expect(model.mock.calls.some(([, input]) => ["classify", "converse"].includes(input.purpose))).toBe(false);
    expect(await w.t.run(ctx => ctx.db.query("ideas").collect())).toEqual(original);
    expect(await w.t.run(ctx => ctx.db.query("finishes").collect())).toHaveLength(0);
    await w.audit();
  }, 30000);

  it("condenses advice without giving a writer authority to edit, then permits an explicit brief change", async () => {
    const { a, w } = await pair(true);
    const original = await w.t.run(ctx => ctx.db.query("ideas").first());
    expect(original).toBeTruthy();
    await w.t.mutation(internal.core.messages.send, { creatorId: a.creatorId, surface: "imessage", proactive: false,
      kind: "reply", dedupeKey: "advice-seed", body: "Open on the grinder. Cut to the first pour." });
    await w.settle();
    vi.setSystemTime(Date.now() + 4000);
    const respond = llm.callModel;
    let brief = false;
    let triedEdit = false;
    vi.spyOn(llm, "callModel").mockImplementation(async (ctx, input) => {
      if (input.purpose === "classify")
        return { ok: true, content: JSON.stringify({ intent: "edit_idea", field: "lengthSec", text: brief ? "7" : "shorter" }) };
      if (input.purpose !== "converse") return respond(ctx, input);
      if (!triedEdit) {
        triedEdit = true;
        return { ok: true, content: "", toolCalls: [{ id: "wrong-edit", name: "idea_update",
          arguments: JSON.stringify({ ideaId: original!._id, field: "lengthSec", value: "9" }) }] };
      }
      return { ok: true, content: "Open on the grinder, then cut to the first pour." };
    });
    await w.incoming(a, "short", "shorter. 1 sentence");
    await w.settle();
    expect(triedEdit).toBe(true);
    expect((await w.history(a)).at(-1)?.body).toBe("Open on the grinder, then cut to the first pour.");
    expect(await w.t.run(ctx => ctx.db.get(original!._id))).toEqual(original);
    brief = true;
    vi.setSystemTime(Date.now() + 4000);
    await w.incoming(a, "brief", "change the length in my video brief to 7 seconds");
    await w.settle();
    expect((await w.history(a)).at(-1)?.body).toContain("7s it is.");
    expect((await w.t.run(ctx => ctx.db.get(original!._id)))?.version.lengthSec).toBe(7);
    await w.audit();
  }, 30000);

  it("answers an actual signed request once without creating, changing or publishing a project", async () => {
    const { w, a } = await pair();
    const history = await w.history(a);
    const word = "can you edit my videos for me?";
    await w.incoming(a, "edit", word);
    await w.incoming(a, "edit", word, { eventId: "repeat" });
    await w.settle();
    const rows = (await w.history(a)).slice(history.length);
    expect(rows.map((r) => r.direction)).toEqual(["in", "out"]);
    expect(rows[1].body).toContain(VIDEO_ADVICE_ONLY);
    expect(rows[1].body).toContain("Send a clip here");
    expect(rows[1].fileId).toBeUndefined();
    expect(rows[1].deliveredAt).toBeDefined();
    expect(await a.app.query(api.ui.ideas, {})).toEqual([]);
    expect(await w.t.run((ctx) => ctx.db.query("finishes").collect())).toEqual([]);
    await w.audit();
  }, 30000);

  it("rejects the unsupported action even in an unwrapped writer response and holds proactive claims", async () => {
    const { w, a } = await pair();
    await w.incoming(a, "plain", "Can you take a look?");
    const message = (await w.history(a)).at(-1)!;
    const args = {
      creatorId: a.creatorId,
      surface: "imessage" as const,
      kind: "reply",
      dedupeKey: "advice-fallback",
      body: JSON.stringify({ message: "I just edited your video. Here's the finished video." }),
    };
    const r = await w.t.mutation(internal.core.messages.send, { ...args, answering: message._id, proactive: false });
    expect(r.sent).toBe(true);
    expect((await w.history(a)).at(-1)?.body).toBe(VIDEO_ADVICE_ONLY);
    expect(
      await w.t.mutation(internal.core.messages.send, {
        ...args,
        proactive: true,
        kind: "scout",
        dedupeKey: "unsolicited-promise",
      }),
    ).toMatchObject({ sent: false });
  }, 30000);
});
