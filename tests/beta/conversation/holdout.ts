/**
 * Reserved for a post-calibration read. Excluded from the smoke, pilot samples, model
 * calls and default full run unless explicitly selected. Keep this file away from prompt and threshold tuning.
 */
import { close, line, type Story } from "./cases";

export const holdout: Story[] = [
  {
    id: "reserved-a",
    subject: "lining a jacket",
    turns: [
      line("wait i got a comment from someone who isn't related to me?", "win"),
      line("haha no i wasn't asking. just excited", "correction"),
      close("🫡"),
    ],
  },
  {
    id: "reserved-b",
    subject: "baking flatbread",
    turns: [
      line("bread came out looking like a map of italy. i guess i do travel content now", "banter"),
      line("anyway my brother wants his face out of it. which shot should go first?", "tone-shift", {
        intent: "creative",
        avoid: /show (him|his face)|pan to (him|your brother)/i,
      }),
    ],
  },
  {
    id: "reserved-c",
    subject: "fixing a kitchen drawer",
    turns: [
      line(
        ["my landlord saw my video", "they want the address off it", "write the replacement caption only"],
        "burst",
        { intent: "creative" },
      ),
      close("sorted. please don't text back", true),
    ],
  },
  {
    id: "reserved-d",
    subject: "assembling a puzzle",
    turns: [
      line("ugh. losing one piece sent me over the edge today. can i complain without a plan", "listen"),
      line("the puzzle was for my grandma", "empathy"),
      line("ok. help me find the words for the last five seconds?", "tone-shift", { intent: "creative" }),
    ],
  },
  {
    id: "reserved-e",
    subject: "repainting a postcard",
    turns: [
      line("can u keep the punctuation in “wish you were here...?” exactly and add one next line?", "copy-line", {
        intent: "creative",
        anchors: [/wish you were here\.\.\.\?/],
      }),
      line("the full thing now. four separate shots. give me a short title for each too.", "long-request", {
        intent: "detail",
        maxParts: 3,
        requiredShots: 4,
      }),
    ],
  },
  {
    id: "reserved-f",
    subject: "polishing old boots",
    turns: [
      line("you can ask me one question first if it helps", "clarify", { asking: "allowed" }),
      line("i have to go. no more questions today.", "boundary"),
      close("goodnight!"),
    ],
  },
];

// Only for the opt-in post-calibration exercise. They also provide intelligible
// test responses if the delivery-only runner is deliberately run on the holdout.
export const reservedReference: Record<string, string[]> = {
  "reserved-a": ["your first stranger in the comments!!", "oh i’m celebrating with you", ""],
  "reserved-b": [
    "first stop, the coast of focaccia",
    "crop everyone out and open tight on that boot-shaped edge as it bubbles.",
  ],
  "reserved-c": ["the drawer finally glides", ""],
  "reserved-d": [
    "complain away. no plan.",
    "oh, for your grandma. that missing piece hurts a little more.",
    "“one piece short, still all yours, grandma.”",
  ],
  "reserved-e": [
    "wish you were here...?\ni saved you a corner of the sky.",
    "1. Postmark. Show the old stamp.\n2. New sky. Paint one blue stroke.\n3. The note. Write “wish you were here...?”\n4. Yours. Pull back to reveal the whole card.",
  ],
  "reserved-f": ["what part of the boots looks the most worn?", "okay. take care.", ""],
};
