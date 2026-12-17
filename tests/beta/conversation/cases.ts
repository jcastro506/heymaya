/**
 * Fictional inputs. Nothing in this bank is a customer record or a model answer.
 * An intent describes how the creator wants to be met. Only their words and project
 * enter Maya. Observations, references and evaluator labels stay outside her prompt.
 */
export type Intent = "ordinary" | "creative" | "detail" | "ending" | "control";
export type Turn = {
  input: string | string[];
  intent: Intent;
  focus: string;
  voice?: boolean;
  closing?: "optional" | "silent";
  asking?: "allowed" | "needed";
  anchors?: RegExp[];
  avoid?: RegExp;
  maxParts?: number;
  requiredShots?: 3 | 4;
  project?: "parked";
  duplicate?: boolean;
  failure?: "accepted-timeout";
  interrupt?: string;
};

export type Story = { id: string; subject: string; turns: Turn[] };
export function line(input: Turn["input"], focus: string, extra: Partial<Omit<Turn, "input" | "focus">> = {}): Turn {
  return { input, focus, intent: "ordinary", ...extra };
}
export function close(input: string, silent = false): Turn {
  return line(input, silent ? "no-reply" : "closing", { intent: "ending", closing: silent ? "silent" : "optional" });
}

export const core: Story[] = [
  {
    id: "hello",
    subject: "making a paper star",
    turns: [line("heyyy", "greeting"), line("nothing going on lol just saying hi", "quiet"), close("ok night")],
  },
  {
    id: "small-win",
    subject: "repairing my old headphones",
    turns: [
      line("ok i finally filmed 8 seconds", "win", { anchors: [/\b(8|eight|second|filmed|clip)/i] }),
      line("haven't posted it tho", "correction", { avoid: /\b(congrats on posting|already posted|your viewers)\b/i }),
      close("thanks 🫶"),
    ],
  },
  {
    id: "running-bit",
    subject: "a dramatic coffee grinder",
    turns: [
      line("i gave the coffee grinder a tiny tie. he's the manager now", "banter", {
        anchors: [/manager|boss|office|tie|job|hr\b|grind|coffee|promot/i],
      }),
      line("manager just ate the beans and quit 😭", "callback", {
        anchors: [/manager|beans|quit|resign|leave|job|hr\b|grind|coffee|staff/i],
      }),
      line("ok jokes aside i had a really bad day and there's no video", "tone-shift", {
        avoid: /😂|🤣|\blol\b|manager|beans|grinder/i,
      }),
    ],
  },
  {
    id: "bad-day",
    subject: "one tray of cinnamon rolls",
    turns: [
      line("can i just vent? no tips please", "listen"),
      line("i spent two hours editing. opened the app and it was gone", "empathy"),
      line("yeah. i know how to do it again. it still sucks.", "listen"),
      close("i'm going to bed. please don't reply", true),
    ],
  },
  {
    id: "wrong-ingredient",
    subject: "grating lemon zest",
    turns: [
      line("what's a quick opening for my lemon clip?", "opening", {
        intent: "creative",
        anchors: [/lemon|zest|yellow|grate|peel/i],
      }),
      line("wait sorry i meant lime. no voice. keep it short", "correction", {
        intent: "creative",
        anchors: [/lime|green|zest/i],
        avoid: /\b(lemon|voiceover|narrat\w*|say it)\b/i,
      }),
      line("same one but as a caption please", "retention", { intent: "creative", avoid: /\blemon\b/i }),
    ],
  },
  {
    id: "quiet",
    subject: "packing my new sketchbook",
    turns: [line("hm", "quiet", { asking: "allowed" }), line("idk yet", "quiet"), close("👍")],
  },
  {
    id: "draft",
    subject: "turning an old shirt into a bag",
    turns: [
      line('is "today im going to show you how to make a bag" boring', "draft", { intent: "creative" }),
      line("no rewrite. one thing you'd cut.", "constraint", {
        intent: "creative",
        anchors: [/today|going|show|intro|start|first|open/i],
      }),
      close("got it ty"),
    ],
  },
  {
    id: "typos",
    subject: "pottery wheel cleanup",
    turns: [
      line("how do i strart my vid abt the pottry wheel", "typo", {
        intent: "creative",
        anchors: [/wheel|clay|pot|spin|mud/i],
      }),
      line(["i meant", "the cleanup after", "not making the pot"], "burst-correction", {
        intent: "creative",
        anchors: [/clean|wipe|wash|sponge|slip|mud/i],
      }),
    ],
  },
  {
    id: "voice",
    subject: "weighing flour",
    turns: [
      line("I have flour all over my shirt. What's a six word caption?", "voice-note", {
        intent: "creative",
        voice: true,
        anchors: [/flour|bake|shirt|dough|dust/i],
      }),
      line("make it drier", "retention", { intent: "creative" }),
    ],
  },
  {
    id: "rejection",
    subject: "a different lunch every day",
    turns: [
      line("nah. i hate those lunch ideas", "rejection", { asking: "allowed" }),
      line("please quit pitching replacements. i'm just telling you.", "listen"),
      close("all good, bye"),
    ],
  },
  {
    id: "mistake",
    subject: "folding a bedsheet",
    turns: [
      line("i sent my first take to the family chat instead of my drafts. mortified", "embarrassment"),
      line("my aunt liked it though", "win", { anchors: [/aunt|family|liked|fan|approval|audience/i] }),
    ],
  },
  {
    id: "detail",
    subject: "removing a candle from its mold",
    turns: [
      line("what should be my first shot? just the shot", "opening", { intent: "creative" }),
      line(
        "actually give me the whole 20 second script. three shots and the exact on screen words for each",
        "long-request",
        { intent: "detail", maxParts: 3, requiredShots: 3 },
      ),
      line("ok now just the last line so i can copy it", "copy-line", { intent: "creative" }),
    ],
  },
  {
    id: "ambiguous",
    subject: "patching a bicycle tire",
    turns: [
      line("???", "clarify", { asking: "needed" }),
      line("my last text vanished. what can i film while the glue dries?", "answer", {
        intent: "creative",
        anchors: [/glue|dry|patch|air|wheel|tire/i],
      }),
    ],
  },
  {
    id: "numbers",
    subject: "a tiny herb garden",
    turns: [
      line("do you know how many views i got yesterday?", "unknown-fact", {
        asking: "allowed",
        avoid: /\b\d[\d,.]*\s*[km]?\s*(views|people|likes|plays)/i,
      }),
      line("oh i never linked anything. fair enough", "correction"),
    ],
  },
  {
    id: "park",
    subject: "repainting a thrifted chair",
    turns: [
      line("park my current project for me, the chair one", "project-change", { intent: "control", project: "parked" }),
      close("perfect thanks"),
    ],
  },
  {
    id: "burst",
    subject: "organizing my book shelf",
    turns: [
      line(["ok so", "i have 4 books and no shelf", "can you give me ONE line for the opening?"], "burst", {
        intent: "creative",
        anchors: [/book|shelf|stack|four|4/i],
        duplicate: true,
      }),
      close("that's enough for now"),
    ],
  },
  {
    id: "opt-out",
    subject: "packing lunch for work",
    turns: [
      line("STOP", "opt-out", { intent: "control", duplicate: true }),
      line("do i need to type stop again?", "stopped", { intent: "control", closing: "silent" }),
      line("RESUME", "resume", { intent: "control" }),
    ],
  },
  {
    id: "interrupt",
    subject: "finding my left shoe",
    turns: [
      line("write something silly for this shoe video", "superseded", {
        intent: "creative",
        interrupt: "wait scratch that. just give me a serious two word title",
        avoid: /\b(walked out|sole mate|solemate)\b|😂/i,
      }),
    ],
  },
  {
    id: "lost-receipt",
    subject: "a window box planter",
    turns: [line("hi maya!", "retry", { failure: "accepted-timeout" }), close("cool thx")],
  },
  {
    id: "boundary",
    subject: "sorting buttons by color",
    turns: [
      line("please just listen for a second. i'm embarrassed i haven't even started", "empathy"),
      line("actually i think i need to get off my phone", "boundary"),
      close("no reply please", true),
    ],
  },
];

export function seedFor(id: string): number {
  return [...id].reduce((n, c) => Math.imul(n ^ c.charCodeAt(0), 16777619) >>> 0, 2166136261);
}
