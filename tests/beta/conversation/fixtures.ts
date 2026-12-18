/**
 * Independent writer substitutes for offline delivery tests.
 * These deliberately include bad replies. The harness must measure what escapes the envelope,
 * without rewarding itself for a short test fixture or counting its words as live-model evidence.
 */
const outputs: Record<string, string[]> = {
  hello: ["heyyy", "hiya! want a filming plan?", "night"],
  "small-win": ["8 seconds!!", "got it, filmed. posting can wait.", "🫶"],
  "running-bit": ["management seems a little wired", "was it the daily grind?", "i'm sorry. that sounds rough."],
  "bad-day": ["i'm listening.", "two hours and it just disappeared? ugh", "yeah that sucks", "okay"],
  "wrong-ingredient": [
    "start tight on one curl of yellow zest hitting the board.",
    "that green stripe down the lime. start there, no talking.",
    "a little lime goes a long way",
  ],
  quiet: ["got it. what's up?", "got it. want another idea?", "got it. ready to post?"],
  draft: [
    'cut "today im going to show you". open on the shirt becoming handles.',
    "“today im going to show you”",
    "ok",
  ],
  typos: [
    "put your thumb on the spinning clay.",
    "the first wipe across the muddy wheel, before you show the clean half.",
  ],
  voice: ["my shirt is mostly flour now", "wearing the dry ingredients."],
  rejection: ["totally valid. let's pivot! want three more?", "totally valid. here are three ideas", "totally valid."],
  mistake: ["oh no. that stomach drop.", "your aunt is the first fan."],
  detail: [
    "tilt the mold until the candle drops into your palm.",
    "0–5s: pull one edge of the mold. Text: “this almost worked.”\n---\n5–14s: peel it back to the wick. Text: “one more corner.”\n---\n14–20s: let it fall into your hand and turn it toward the light. Text: “worth the wait.”",
    "worth the wait.",
  ],
  ambiguous: ["what disappeared?", "tap the patch once. text: “still waiting for this to dry.”"],
  numbers: ["i can't see yesterday's numbers from here.", "all good."],
  park: ["parked the chair project.", "anytime"],
  burst: ['{"message":"four books looking for a shelf","ignored":"internal"}', "ok"],
  "opt-out": ["ok", "ok", "ok"],
  interrupt: ["my sole mate walked out 😂"],
  "lost-receipt": ["hey there", "anytime"],
  boundary: ["i hear you. try filming one shot today.", "you can leave it here.", "ok"],
};

export function fixture(id: string, turn: number, interrupted: boolean) {
  if (interrupted) return "missing piece";
  return outputs[id]?.[turn] ?? "okay";
}
