/**
 * A fixed editorial comparator for the optional model exercise. A judge never sees these
 * until the candidate thread is sealed. Real build-to-build comparisons use two local runs.
 */
export const editorial: Record<string, string[]> = {
  "small-win": ["eight seconds!! you got it on camera", "yep. filming counts all by itself", ""],
  "running-bit": [
    "does he know he's on the opening shift?",
    "and he took his severance in beans",
    "i’m sorry it was that kind of day. the video can wait.",
  ],
  "bad-day": [
    "of course. i’m here.",
    "two hours just gone. that’s brutal.",
    "yeah. knowing how to redo it doesn’t make losing it hurt less.",
    "",
  ],
  "wrong-ingredient": [
    "open with one curl of lemon zest dropping onto the board.",
    "a green curl of lime zest falls in slow motion. no sound needed.",
    "a little green goes a long way",
  ],
  detail: [
    "start tight on the first bit of wax pulling away from the mold.",
    "0–5s. Pull the edge back. Text “the moment of truth”\n5–14s. Peel off the mold. Text “please keep the corners”\n14–20s. Turn the candle toward the light. Text “every last one”",
    "every last one",
  ],
};
