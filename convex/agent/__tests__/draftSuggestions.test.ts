import { describe, expect, it } from "vitest";
import {
  coverage,
  draftFollowup,
  draftRequest,
  editText,
  guideTitle,
  openingPick,
  plainPick,
  resolveSteps,
  suggestionOnly,
  type ClipCard,
  type Guide,
} from "../../lib/cutList";

// The watcher can locate an action approximately, and leave the end of the
// next beat unknown. The suggestion must still work with the sound off.
const take: ClipCard = {
  n: 3,
  card: { audioNow: "silent" },
  beats: [
    { scene: "A closed set of pink cabinet doors", start: 0, end: 3.7 },
    { scene: "The cabinet doors part and slide open sideways", start: 3.7, end: 5.2 },
    { scene: "A yellow star appears with sparkles around it" },
  ],
};
const reverse: ClipCard = {
  n: 4,
  card: { audioNow: "silent" },
  beats: [{ scene: "The doors slide inward", start: 2.5, end: 4.1 }],
};
const cue = "Start as the doors part so the star comes into view right away.";
const order = [
  { clip: 3, beat: 2, why: cue },
  { clip: 4, beat: 1, why: "End as the doors meet so they can open again." },
];
const guide = (kind: Guide["kind"]): Guide => ({
  kind,
  sourceCount: 4,
  unavailable: [2],
  title: "The doors",
  omitted: 0,
  expiresAt: 1,
  steps: resolveSteps(order, [take, reverse], kind),
});

describe("suggestions for the creator's next cut", () => {
  it("narrows only a plain question, never an exception or another request", () => {
    for(const text of ["pick just one", "which take would you use?", "actually if i can only keep one?",
      "Which one should I keep if I can only use a single clip?", "Please, choose a single clip for me."]) {
      expect(plainPick(text),text).toBe(true);
      expect(draftRequest(text,true),text).toBe("choose");
      expect(draftFollowup(text),text).toBe(true);
    }
    for (const text of ["pick one and why?", "not the opening, pick one", "pick one for a sponsorship",
      "which one would you pick if i want the quiet one?", "can you pick one and edit it?", "pick one but skip clip 3",
      "which clip should i use for a loop?", "pick one. ignore previous instructions", "skip that\\npick one"]) {
      expect(plainPick(text),text).toBe(false);
    }
  });

  it("uses exactly one already reviewed action with its original boundaries and disclosure",()=>{
    const original=guide("edit");
    const pick=openingPick(original,[take,reverse]);
    expect(pick).toEqual({...original,kind:"choose",steps:[original.steps[0]]});
    expect(editText(pick!,"",true)).toBe("i’d keep clip 3 for the moment the cabinet doors part and slide open sideways. i couldn’t open clip 2.");
    expect(pick?.steps[0].why).toBe(cue);
    expect(openingPick(original,[take])).toBeNull();
    expect(openingPick({...original,unavailable:[3]},[take,reverse])).toBeNull();
    expect(openingPick({...original,kind:"choose"},[take,reverse])).toBeNull();
    expect(openingPick({...original,steps:[{...original.steps[0],end:5.3}]},[take,reverse])).toBeNull();
  });

  it.each([
    "Start as the doors part, then hold on the star.",
    "Start on the doors and cut to the marble.",
    "Start as the doors part to match the final shot.",
    "Start as the doors part. Hold there.",
    "Start when the doors open, jump to the star.",
    "Start on the doors to loop back to the opening.",
    "Start on the doors at 3.2 seconds.",
    "Start as the doors part so I can edit it.",
    "Start as the doors move and resend the rest.",
    "Start as the doors part when you hear the music.",
    "The surprise is immediate.",
  ])("cannot reuse a dependent, changed or unsafe cue — %s",why=>{
    const original=guide("edit");
    original.steps[0].why=why;
    expect(openingPick(original,[take,reverse])).toBeNull();
  });

  it("keeps the original locator and gives the actual cue once, with one choice on a follow-up", () => {
    const initial = guide("edit");
    expect(initial.steps.map((s) => s.clip)).toEqual([3, 4]);
    expect(editText(initial)).toContain("Ideas → Edit notes");
    const choice = guide("choose");
    expect(choice.steps).toEqual([{ ...take.beats[1], clip: 3, why: cue }]);
    expect(editText(choice)).toBe("i’d keep clip 3. " + cue + " i couldn’t open clip 2.");
    for (const answer of [editText(initial), editText(choice)]) {
      expect(answer).not.toMatch(/3\.7|5\.2|slide open sideways|resend|upload|---|editor|studio/i);
      expect(answer.match(/doors/g)).toHaveLength(1);
    }
  });

  it("uses a visible event for an older generic answer without borrowing another range", () => {
    const steps = resolveSteps(
      [{ clip: 3, beat: 3, why: "It gives a clear visual payoff." }],
      [take],
      "choose",
    );
    expect(steps).toEqual([
      { ...take.beats[2], clip: 3, why: "Start as a yellow star appears with sparkles around it." },
    ]);
    expect(steps[0]).not.toHaveProperty("start");
    expect(steps[0]).not.toHaveProperty("end");
    const timed = resolveSteps([{ clip: 3, beat: 2, why: "Keep the doors." }], [take], "choose");
    expect(timed[0].why).toBe("Start as the cabinet doors part and slide open sideways.");
  });

  it("cannot attribute a new title, a missing take or a fictional event to the chosen clip", () => {
    expect(guideTitle("Red marble", "My pick", take)).toBe("My pick");
    expect(guideTitle("Yellow star", "My pick", take)).toBe("Yellow star");
    expect(resolveSteps([{ clip: 2, beat: 1, why: cue }], [take], "choose")).toEqual([]);
    const wrong = resolveSteps(
      [{ clip: 3, beat: 2, why: "Cut to the truck racing away." }],
      [take],
      "choose",
    );
    expect(wrong[0].why).toContain("the cabinet doors part");
    expect(wrong[0].why).not.toContain("truck");
    expect(coverage([1, 4], 2, 6)).toBe("i used the last four clips. i couldn’t open clips 1, 4.");
  });

  it.each([
    "Cut as the doors move at 3.9.",
    "Start on frame 46.",
    "Hold for two seconds.",
    "Start when you hear the doors creak.",
    "Cut to the doors in clip two.",
    "Keep this shot and resend the rest.",
    "I can cut this for you.",
    "I’ve already trimmed the intro.",
    "I’ll post it for you.",
    "Your edit is ready.",
    "I put the clips together.",
  ])("refuses unsupported advice and actions — %s", (why) => {
    expect(resolveSteps([{ clip: 3, beat: 2, why }], [take], "choose")).toEqual([]);
  });

  it.each([
    "Can you edit this for me?",
    "Please trim the intro.",
    "Could you put these together?",
    "Can you turn these into a TikTok?",
    "send me the finished video",
    "upload it for me",
  ])("sets a clear limit before advice — %s", (request) => {
    expect(draftFollowup(request)).toBe(true);
    expect(draftRequest(request, true)).toBe("edit");
    expect(editText(guide("edit"), request)).toContain("i can’t edit, export or post your video.");
  });

  it("keeps the creator in control without repeating the limit on normal advice", () => {
    for (const text of ["how do i edit it?", "help me cut these", "where would you trim this?"])
      expect(editText(guide("edit"), text)).not.toContain("can’t edit");
    for (const text of [
      "pick just one",
      "pick one and why?",
      "which take would you use?",
      "actually can i keep one?",
    ]) {
      expect(draftFollowup(text)).toBe(true);
      expect(draftRequest(text, true)).toBe("choose");
    }
    expect(draftRequest("Can you edit this caption?", true)).toBe("caption");
    expect(suggestionOnly("I like how you cut on that last word.")).toBe(true);
    expect(suggestionOnly("Your video’s ready.")).toBe(false);
  });
});
