import type { Camera, Subject } from "./starter";

// The one direct answer to the creator's pairing text. No network request,
// signup checklist, follow-up timer, or assumption that they already post.
export const FIRST_INVITE =
  "Hey, it’s Maya 👋 What could you film today? Even “my mug” works. I’ll save a three-shot plan in Today.";
export const FIRST_EXAMPLE = "Look within arm’s reach. A mug, a shoe, a snack. Which one would you pick?";
export const FIRST_LATER = "All good. Send me a clip or an idea whenever you’re ready.";

const withinReach = {
  mug: "(?:mug|coffee cup|teacup|water bottle|travel mug)",
  drink: "(?:iced coffee|cold brew|coffee|matcha|iced matcha|latte|iced latte|tea|iced tea|morning coffee|smoothie)",
  desk: "(?:desk(?: setup)?|workstation|nightstand|bookshelf|room|vanity|kitchen counter|dressing table)",
  shoes: "(?:sneakers?|shoes?|trainers?|boots?|running shoes?|heels?|sandals?)",
  snack:
    "(?:snack|sandwich|bagel|breakfast|lunch|toast|cookie|cookies|pasta|salad|dinner|cake|pizza|tacos?|oatmeal|croissant|yogurt|noodles|ramen|burrito|pancakes)",
  pet: "(?:cat|dog|kitten|puppy|bunny|rabbit|hamster|pet)",
  makeup:
    "(?:lipstick|lip gloss|blush|mascara|eyeliner|nail polish|makeup brushes|makeup bag|skincare|skin care|makeup)",
  object:
    "(?:book|notebook|plant|bag|backpack|headphones|phone case|keyboard|guitar|camera|candle|outfit|jacket|jeans|hoodie|necklace|ring|hat|pen|pencil|controller|sketchbook|artwork|drawing|painting|lego set|workout mat|yoga mat|bike|laptop|perfume|record player|watch)",
  routine:
    "(?:(?:morning|evening|night|nighttime|hair care|skincare|skin care|makeup|coffee|gym|post workout|bedtime|after school|after work) routine|getting ready|making coffee|making breakfast|doing my makeup|packing my bag|making my bed)",
} as const;

type Scene = keyof typeof withinReach;
const subjects = Object.entries(withinReach).map(([scene, noun]) => ({
  scene: scene as Scene,
  pattern: new RegExp(
    "^(?:(?:my|a|an|the|this|some|our) )?(?:(?:blue|red|purple|gray|grey|white|black|green|orange|yellow|pink|brown|silver|gold|cream|old|new|little|big|tiny|small|messy|favorite|favourite|chipped|scratched|ceramic|fluffy|sleepy|empty|full|cold|hot|homemade|vintage|wooden|everyday) ){0,3}" +
      noun +
      "$",
    "i",
  ),
}));

export type StartingPoint = { subject: string; camera: Camera; scene: Scene; format: Subject };
export type FirstAnswer = { text: string } | StartingPoint;

/** Only a literal answer to the opening can take this fast path. A link, new
 * request, ambiguous description, private detail or longer conversation goes
 * through the usual agent with all of its tools and safety checks. Never
 * extract a noun from the middle of an unrelated sentence. */
export function firstAnswer(raw: string): FirstAnswer | null {
  if (raw.length > 160 || /[\p{Cf}\p{Cc}]/u.test(raw.replace(/\n/g, ""))) return null;
  const line = raw
    .toLowerCase()
    .replace(/’/g, "'")
    .replace(/[ ]+/g, " ")
    .trim()
    .replace(/[.!]+$/g, "");
  if (
    /^(?:idk|i (?:don't|dont) know|no idea|nothing|i'm not sure|not sure|like what|any ideas|help)(?: lol)?\??$/.test(
      line,
    )
  )
    return { text: FIRST_EXAMPLE };
  if (/^(?:no thanks|no thank you|not (?:now|today)|later|maybe later|i'm good|nah|nope)$/.test(line))
    return { text: FIRST_LATER };
  const parts = line.split(/\s*(?:[.,!\n]+|\s+but\s+)\s*/).filter(Boolean);
  let camera: Camera | undefined;
  let noFace = false;
  let answer: Omit<StartingPoint, "camera"> | undefined;
  for (const part of parts) {
    if (/^(?:no face(?: today)?|faceless|off camera|i (?:don't|dont) (?:want to|wanna) show my face)$/.test(part)) {
      noFace = true;
      continue;
    }
    if (/^(?:(?:i have|i've got|got|only) )?(?:10|ten) min(?:s|utes?)?$/.test(part)) continue;
    const style = /^(?:hands only|no talking|no voice)$/.test(part)
      ? "hands"
      : /^(?:voice ?over|vo)$/.test(part)
        ? "voice"
        : /^(?:on camera|face to camera)$/.test(part)
          ? "face"
          : undefined;
    if (style) {
      if (camera && camera !== style) return null;
      camera = style;
      continue;
    }
    if (answer) return null;
    const subject = part
      .replace(
        /^(?:maybe|probably|i (?:can|could|wanna|want to) (?:film|show|do)|i(?:'ve)? (?:have|got)|there's|how about|let's do|just) /,
        "",
      )
      .replace(/ (?:lol|i guess|today|rn)$/, "")
      .replace(/\?$/, "");
    const match = subjects.find(({ pattern }) => pattern.test(subject));
    if (!match || subject.length > 55) return null;
    answer = { scene: match.scene, subject, format: match.scene === "desk" ? "change" : "routine" };
  }
  if (!answer || (noFace && camera === "face")) return null;
  return { ...answer, camera: camera ?? "hands" };
}

export function direction(subject: string) {
  return subject
    .replace(/^my\b/i, "your")
    .replace(/^our\b/i, "your")
    .replace(/\bmy\b/gi, "your")
    .replace(/\bi\b/gi, "you");
}

type Three = { hook: string; shots: [string, string, string]; why: string };

/** Write the first move in filming order. Nothing about their room, taste,
 * other videos or audience is presumed. Every shot works without a face. */
export function firstSequence(choice: StartingPoint): Three {
  // A one-word text ("mug") is common. Give it a determiner in the reply,
  // without rewriting a supplied article or a verb phrase ("making my bed").
  const named = /^(?:my|our|a|an|the|this|some|making|getting|doing|packing) /.test(choice.subject)
    ? choice.subject
    : "my " + choice.subject;
  const item = direction(named);
  switch (choice.scene) {
    case "mug": {
      const detail = item.includes("bottle") ? "cap" : "rim";
      return {
        hook: "Guess the sound before the reveal",
        shots: [
          "Start so close to the " + detail + " of " + item + " that all you see is a curve.",
          "Set it down just outside the frame. Keep the little tap in the audio.",
          "Pull back to show the whole thing. Cut on the next tap.",
        ],
        why: "The sound gives a clue before we can see the answer.",
      };
    }
    case "drink": {
      const iced = /\b(?:iced|cold brew)\b/.test(item);
      return {
        hook: iced ? "Wait for the clink" : "The first sip can wait",
        shots: [
          iced
            ? "Get close to " + item + " and tilt the glass until the ice slides."
            : "Film " + item + " from directly above. Fill the frame with the surface.",
          iced
            ? "From above, give the glass one slow turn. Keep the clink."
            : "Nudge the cup a little. Stay still while the ripples spread.",
          "Set the camera at table height. Lift the drink right out of frame.",
        ],
        why: "Let the sound carry the cut between the two angles.",
      };
    }
    case "desk":
      return {
        hook: "One thing I’d change about " + named,
        shots: [
          "Frame just one corner of " + item + ". Hold still for two seconds.",
          "Move one thing out of the shot. Keep the phone where it is.",
          "Show the same corner again. Cut between the two still frames on the beat.",
        ],
        why: "One locked angle makes even a tiny change visible.",
      };
    case "shoes":
      return {
        hook: "The detail I’d recognize anywhere",
        shots: [
          "Get the camera down to floor height. Slide " + item + " into frame.",
          "Fill the frame with a detail on the side. Hold for one beat.",
          "Go back to the floor shot. Walk out of frame and cut on the footstep.",
        ],
        why: "The close-up gives us a reason to watch that second step.",
      };
    case "snack":
      return {
        hook: "The bite I was waiting for",
        shots: [
          "Start on the texture of " + item + ". Get so close the plate disappears.",
          "Film one bite leaving the frame. Keep the sound.",
          "Pull back and show the missing bite in the full shot.",
        ],
        why: "The missing bite finishes the story without showing your face.",
      };
    case "pet":
      return {
        hook: "A moment from their height",
        shots: [
          "Bring the phone down to the level of " + item + ". Hold it still.",
          "Wait for one small movement. A blink works.",
          "Go wide to show what caught their attention. Leave out any tags or addresses.",
        ],
        why: "A tiny reaction feels bigger when we see it at eye level.",
      };
    case "makeup":
      return {
        hook: "The step I’d keep",
        shots: [
          "Film " + item + " at counter height. Bring it right up to the lens.",
          "Cut to your hand using it. Keep the framing tight.",
          "Return to the first angle and put it down in the same spot.",
        ],
        why: "Matching the start and finish makes a clean loop.",
      };
    case "routine":
      return {
        hook: "The part of " + named + " I’d keep",
        shots: [
          "Pick one step from " + item + ". Film the last second of that step first.",
          "From above, show just what your hands do right before it.",
          "Use that first clip again and let it finish this time.",
        ],
        why: "A glimpse of the ending gives the small movement a payoff.",
      };
    case "object":
      return {
        hook: "You’d know it from this one detail",
        shots: [
          "Show one tiny detail of " + item + " up close. Keep the edges out of frame.",
          "Trace that detail with your finger, then cover the lens with your palm.",
          "Lift your hand to reveal the whole thing from farther back.",
        ],
        why: "Hiding the edges turns a familiar object into a quick guessing game.",
      };
  }
}
