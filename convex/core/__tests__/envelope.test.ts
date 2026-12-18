import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import schema from "../../schema";
import { internal } from "../../_generated/api";
import { modules } from "../../../tests/_modules";
import { seedCreator } from "../../../tests/lib/creatorRow";
import { closesReply, phoneReply, splitParts, unwrapModelEnvelope, MAX_PARTS } from "../envelope";
import { helloFor } from "../pairing";

describe("a person never receives a JSON envelope (live 2026-09-06)", () => {
  it("unwraps a message field, leaves prose alone, refuses an envelope with nothing to say", () => {
    expect(unwrapModelEnvelope('{"message": "zero posts this week.", "experimentVerdict": "none"}')).toEqual({ text: "zero posts this week.", unwrapped: true });
    // Live 2026-09-08: a fenced envelope reached the leak guard as a code block and a review became "something went wrong".
    expect(unwrapModelEnvelope('```json\n{ "message": "7 posts this week.", "experimentVerdict": "unknown" }\n```')).toEqual({ text: "7 posts this week.", unwrapped: true });
    expect(unwrapModelEnvelope("plain text, with {braces} inside")).toEqual({ text: "plain text, with {braces} inside", unwrapped: false });
    expect(() => unwrapModelEnvelope('{"experimentVerdict": "none"}')).toThrow(/no message field/);
  });

  it("the one function that writes messages enforces it", async () => {
    const t = convexTest(schema, modules);
    const creatorId = await t.run((ctx) => seedCreator(ctx, "a", { channel: { paired: true } }));
    const r = await t.mutation(internal.core.messages.send, { creatorId, surface: "telegram", body: '{"message": "hello there", "rungOverride": null}', dedupeKey: "env:1", proactive: true, kind: "review" });
    const row = await t.run(async (ctx) => await ctx.db.get(r.messageId!));
    expect(row?.body).toBe("Hello there");
    await expect(t.mutation(internal.core.messages.send, { creatorId, surface: "telegram", body: '{"verdict": "x"}', dedupeKey: "env:2", proactive: true })).rejects.toThrow(/no message field/);
  });
});

describe("first contact", () => {
  it("pairing introduces her once, before or after her read, and asks nothing (2026-10-09)", async () => {
    const t = convexTest(schema, modules);
    const a = await t.run((ctx) => seedCreator(ctx, "a", {}));
    const b = await t.run((ctx) => seedCreator(ctx, "b", {}));
    await t.run(async (ctx) => {
      await ctx.db.patch(a, { pairingToken: "tok-a", pairingExpiresAt: Date.now() + 60_000 });
      await ctx.db.patch(b, { pairingToken: "tok-b", pairingExpiresAt: Date.now() + 60_000 });
      await ctx.db.insert("messages", { creatorId: b, direction: "out", surface: "telegram", body: "the read", ts: Date.now(), dedupeKey: `first_read:${b}`, kind: "first_read" });
    });
    expect((await t.mutation(internal.core.pairing.claimPairing, { token: "tok-a", chatId: "111" })).paired).toBe(true);
    expect((await t.mutation(internal.core.pairing.claimPairing, { token: "tok-b", chatId: "222" })).paired).toBe(true);
    const rows = await t.run(async (ctx) => await ctx.db.query("messages").collect());
    const hello = (c: unknown) => rows.filter((m) => m.creatorId === c && m.kind === "hello");
    expect(hello(a)).toHaveLength(1);
    // b's read was waiting: it is the opening, so there's no second introduction (2026-11-03).
    expect(hello(b)).toHaveLength(0);
    expect(rows.filter((m) => m.awaitingAnswer), "no survey question").toHaveLength(0);
    // Two texts (2026-11-03): the greeting with the save-the-number ask, then "going through your posts".
    const parts = hello(a)[0].body.split("\n---\n");
    expect(parts).toHaveLength(2);
    expect(parts[0]).toMatch(/maya.*save this number/i);
    expect(parts[1]).toMatch(/watching your posts now/i);
    const opening = rows.find((m) => m.creatorId === b && m.kind === "first_read")!.body.split("\n---\n");
    expect(opening[0], "greets first").toMatch(/maya/i);
    expect(opening[1]).toBe("the read");
    expect(opening[0]).toMatch(/save this number/i);
    for (const banned of ["—", "what do you most want", "AI", "assistant"]) expect(hello(a)[0].body, banned).not.toContain(banned);
  });
});

describe("several short texts from one row", () => {
  it("splits on a --- line, keeps order, caps the count, and leaves a plain body alone", () => {
    expect(splitParts("hey.\n---\nyour london clip landed.\n---\ntravel or running?")).toEqual(["hey.", "your london clip landed.", "travel or running?"]);
    expect(splitParts("one block, no separator")).toEqual(["one block, no separator"]);
    // A wall with no separator is split at its paragraphs (2026-10-02: a 1,100-character text); a short
    // message with paragraphs stays one text.
    const para = (n: number) => `${"word ".repeat(n).trim()}.`;
    const wall = [para(30), para(30), para(30), para(30)].join("\n\n");
    expect(splitParts(wall).length).toBeGreaterThan(1);
    expect(splitParts(wall).every((p) => p.length <= 320)).toBe(true);
    expect(splitParts("hey.\n\nshort one.")).toEqual(["hey.\n\nshort one."]);
    // Tiny paragraphs travel with a neighbour rather than becoming one-word bubbles.
    expect(splitParts([para(60), "ok.", para(60)].join("\n\n")).some((p) => p === "ok.")).toBe(false);
    expect(splitParts("a --- b in prose")).toEqual(["a --- b in prose"]);
    const many = Array.from({ length: 7 }, (_, i) => `t${i}`).join("\n---\n");
    expect(splitParts(many).length).toBe(MAX_PARTS);
    expect(splitParts(many)[MAX_PARTS - 1]).toContain("t6");
    // No massive blocks (operator, 2026-10-21): one long bubble becomes several, cut at sentence ends.
    const long = Array.from({ length: 8 }, (_, i) => `Sentence number ${i} is here and it carries a bit of weight to it.`).join(" ");
    const cut = splitParts(long);
    expect(cut.length).toBeGreaterThan(1);
    expect(cut.every((p) => p.length <= 300)).toBe(true);
    expect(cut.join(" ")).toBe(long);
    expect(cut.every((p) => /\.$/.test(p)), "never mid-sentence").toBe(true);
  });
});


describe("phone conversation", () => {
  it("combines a writer's extra alerts into one ordinary reply", () => {
    expect(phoneReply("That pause 😂\r\n---\r\nKeep it.")).toBe("That pause 😂 Keep it.");
    expect(splitParts(phoneReply('{"message":"Got it.\\n---\\nOne line."}'))).toEqual(["Got it. One line."]);
    expect(phoneReply("  🫶  ")).toBe("🫶");
    expect(phoneReply(" \n---\n ")).toBe("");
  });
  it("preserves the whole source and distinct lines of copy", () => {
    const link="https://www.tiktok.com/@creator/video/1234567890123456789";
    expect(phoneReply("Cut here.\n---\n"+link+"\n---\nThe pan.")).toBe("Cut here.\n"+link+"\nThe pan.");
    expect(phoneReply("1. One\n---\n2. Two")).toBe("1. One\n2. Two");
    expect(phoneReply("keep a---b")).toBe("keep a---b");
  });
  it("retains requested details without truncating, including long links and captions", () => {
    const line = "keep this ".repeat(45).trim();
    const link = "https://www.tiktok.com/@creator/video/123?ref=" + "x".repeat(350);
    expect(phoneReply(line)).toBe(line);
    expect(phoneReply(line + "\n---\n" + link)).toBe(line + "\n" + link);
  });
});

describe("closing an exchange", () => {
  const answer = { kind: "reply", body: "Open on the spoon.", deliveredAt: 100 };
  it("leaves a recent thank-you with the creator", () => {
    for (const text of ["thanks 🫶", "Thank you so much!", "perfect, thanks", "Tysm", "thanks Maya."]) {
      expect(closesReply(text, 150, answer), text).toBe(true);
    }
  });
  it("doesn't silence the next thought, command, unresolved choice or pending send", () => {
    for (const text of ["thanks how about the ending", "No thanks", "thanks?", "thanks but I meant lime",
                        "say thanks", "thanks\nSTOP", "thanks, can you save it?", '"thanks"', "goodnight"]) {
      expect(closesReply(text, 150, answer), text).toBe(false);
    }
    for (const patch of [{ awaitingAnswer: true }, { deliveredAt: undefined }, { deliveredAt: 200 },
                         { kind: "idea" }, { failedReceiptAt: 110 }, { withdrawnAt: 110 }, { body: "Do you want that?" }]) {
      expect(closesReply("thanks", 150, { ...answer, ...patch })).toBe(false);
    }
    expect(closesReply("thanks", 1_900_000, answer)).toBe(false);
  });
});
