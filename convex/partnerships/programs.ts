import { z } from "zod";
import { ADDITIONAL_PROGRAMS, ADDITIONAL_FITS } from "./reviewedRoutes";
import { CREATOR_INBOXES } from "./creatorInboxes";
import type { FitEvidence, FitSubject } from "./fitEvidence";

export const DAY = 86_400_000;
export const PROGRAM_TTL = DAY;
export const RETRY_AFTER = 30 * 60_000;
export const SOURCE_KIND = "creator.program.v2";
export const TOPICS = {
  video: "Product videos",
  food: "Food & recipes",
  outdoors: "Camping & outdoors",
  home: "Home & tech",
  fashion: "Fashion",
  beauty: "Beauty",
  fitness: "Fitness",
  gaming: "Gaming",
} as const;
export const Topic = z.enum(
  Object.keys(TOPICS) as [keyof typeof TOPICS, ...(keyof typeof TOPICS)[]],
);
export type Topic = z.infer<typeof Topic>;

/** Only suggest the pick. Checking a program requires a separate request. */
export function topicFrom(text: string): Topic | undefined {
  const topics: [Topic, RegExp][] = [
    [
      "food",
      /\b(food|snacks?|cook(?:ing)?|bak(?:ing|e)|recipes?|meal prep|coffee|espresso|latte|kitchen)\b/i,
    ],
    [
      "outdoors",
      /\b(camp(?:ing)?|hiking|backpacking|outdoors?|hike|tents?)\b/i,
    ],
    [
      "fashion",
      /\b(cloth(?:ing|es)|outfit\w*|style|fashion|ootd|thrift\w*|jewel(?:le)?ry|earrings?|necklaces?)\b/i,
    ],
    [
      "beauty",
      /\b(makeup|hair(?:care)?|nails?|skin ?care|beauty|cosmetics?)\b/i,
    ],
    [
      "fitness",
      /\b(yoga|gym|running|runners?|workouts?|fitness|marathons?|pilates|lifting|cycling)\b/i,
    ],
    ["gaming", /\b(games?|gamers?|gaming|esports)\b/i],
    [
      "home",
      /\b(lighting|home|decor|tech|room|desk|smart home|apartment|interiors?)\b/i,
    ],
    ["video", /\b(ugc|product videos?|brand videos?|paid production)\b/i],
  ];
  return topics.find(([, test]) => test.test(text))?.[0];
}

const ideas: Record<Topic, string> = {
  food: "Show the finished bite, rewind to the tricky step, then show the texture up close.",
  outdoors:
    "Film a campsite before sunset, the one setup step that usually slows you down and the finished space.",
  fashion:
    "Start with the finished outfit, then swap just one piece for a second occasion.",
  beauty:
    "Show one side in window light, apply the product, then compare both sides in the same light.",
  fitness:
    "Film a gym bag unpack and show the one item you reach for first after a session.",
  home: "Lock your camera in place and show the same desk before and after one change.",
  gaming:
    "Use a screen recording and a hand shot to explain one control setting in 15 seconds.",
  video:
    "Take an item you already own. Film the problem, the item in use and the result in three shots.",
};

export type Program = {
  key: string;
  brand: string;
  topic: Topic | "local" | "all";
  route: "application" | "inquiry";
  type: "affiliate" | "ugc" | "ambassador" | "gifting";
  kind: string;
  url: string;
  // Evidence from the body of this exact, reviewed public page. Re-review and
  // bump SOURCE_KIND on changes. No search snippet or fetched text is shown.
  anchors: string[];
  verified: string;
  missing: string;
  next: string;
  email?: string;
  subject?: string;
  draft?: string;
  tip?: string;
  needsFollowers?: number;
};

// The creator reviews the offer. Never copy a project title, a link or an
// audience estimate into the email, or offer to share unpublished work.
export function coodyPitch(example?: "public" | "sample") {
  const prior =
    example === "public"
      ? "I have a camping sample I can share. "
      : example === "sample"
        ? "I’ve made a camping video. "
        : "";
  return (
    "Hi Coody team,\n\n" +
    prior +
    "I’d make a short video for first-time campers arriving just before dark. It opens on a glowing Coody tent at dusk, then rewinds to show why I’d face the door toward a clear path before staking it down.\n\n" +
    "Are you commissioning paid vertical videos for your own channels? If so, could you share the brief, budget, timeline and intended use, including any paid ads?\n\nThanks!"
  );
}

export const PROGRAMS: readonly Program[] = [
  {
    key: "recime",
    brand: "ReciMe",
    topic: "food",
    route: "application",
    type: "affiliate",
    kind: "Subscription commissions",
    url: "https://www.recime.app/ambassador-program",
    anchors: [
      "No minimum following required",
      "earn a commission",
      "subscribes to ReciMe",
      "Apply now",
    ],
    verified:
      "ReciMe accepts applications without a follower minimum. Earnings depend on subscriptions.",
    missing:
      "Check regional eligibility, attribution and payout terms. There’s no guaranteed fee.",
    next: "Try saving a recipe you actually use. If the result is worth showing, read the terms before you apply.",
  },
  {
    key: "coody",
    brand: "Coody",
    topic: "outdoors",
    route: "inquiry",
    type: "ugc",
    kind: "Cold inquiry",
    url: "https://coody.us/pages/collaboration",
    anchors: [
      "content creators should email collaboration@coody.us",
      "short description of their audience",
    ],
    email: "collaboration@coody.us",
    verified:
      "Coody publishes a contact for creator inquiries and asks for an audience description.",
    missing:
      "No confirmed brief, budget or eligibility. Their affiliate program is separate.",
    next: "Describe who your videos are for. Ask whether they’re commissioning videos before promising anything.",
    subject: "A campsite setup video for Coody",
    draft: coodyPitch(),
    tip: "Check the audience, only offer work you want to share, and sign with your name.",
  },
  {
    key: "collective",
    brand: "soona",
    topic: "local",
    route: "application",
    type: "ugc",
    kind: "Paid studio styling",
    url: "https://soona.co/collective",
    anchors: [
      "studios in Minneapolis, Denver, and Austin",
      "prop and production styling",
      "portfolio",
      "Styling rate",
      "Stylists apply here",
    ],
    verified:
      "The talent collective publishes a paid styling route. It asks for a portfolio of prop, food or wardrobe work.",
    missing:
      "Check whether the local studio needs stylists and ask about terms. No shoot or booking is confirmed.",
    next: "Use the Styling section if you have a portfolio. Verify the studio and brief before agreeing to travel.",
  },
  {
    key: "tribe",
    brand: "12th Tribe",
    topic: "fashion",
    route: "application",
    type: "gifting",
    needsFollowers: 3000,
    kind: "Gifted pieces",
    url: "https://www.12thtribe.com/pages/12th-tribe-community",
    anchors: [
      "minimum of 3k followers on your most active platform",
      "public Instagram",
      "TikTok Account",
      "complimentary pieces",
      "Apply now",
    ],
    verified:
      "Their application asks for a public TikTok or Instagram account and 3,000 followers on your most active platform.",
    missing:
      "Check that TikTok is your most active account, it’s public and the posting terms work for you. No fee confirmed.",
    next: "Read what you’d owe in return for clothing before you apply.",
  },
  {
    key: "ulta",
    brand: "Ulta Beauty",
    topic: "beauty",
    route: "application",
    type: "affiliate",
    kind: "Affiliate application",
    url: "https://www.ulta.com/company/affiliate",
    anchors: [
      "UB Creates Creator Program",
      "currently accepting applications",
      "apply now",
    ],
    verified:
      "Ulta points social creators to its UB Creates affiliate application.",
    missing:
      "Check eligibility, payouts and disclosure terms. No guaranteed fee.",
    next: "Look for UB Creates on Ulta’s page. Choose a routine you already film before you apply.",
  },
  {
    key: "therabody",
    brand: "Therabody",
    topic: "fitness",
    route: "application",
    type: "affiliate",
    kind: "Affiliate application",
    url: "https://www.therabody.com/pages/affiliates",
    anchors: [
      "Influencer",
      "Individual creators or networks promoting brands",
      "apply now",
    ],
    verified:
      "Their affiliate page has a route for creators who share on social platforms.",
    missing:
      "Check eligibility, payouts and disclosure terms. No guaranteed fee.",
    next: "Use the Influencer section. Stick to a routine you know and avoid making health claims.",
  },
  {
    key: "govee",
    brand: "Govee",
    topic: "home",
    route: "application",
    type: "affiliate",
    kind: "Creator commissions",
    url: "https://us.govee.com/pages/content-creator",
    anchors: [
      "Join the Govee Content Creator Program",
      "Join Now",
      "commission",
    ],
    verified: "Govee’s creator program lists commissions and a sign-up form.",
    missing:
      "Check audience requirements, usage rights and payout terms. No guaranteed fee.",
    next: "Plan a desk or room lighting comparison using what you have before you apply.",
  },
  {
    key: "razer",
    brand: "Razer",
    topic: "gaming",
    route: "application",
    type: "ambassador",
    kind: "Creator community",
    url: "https://www.razer.com/creator-program",
    anchors: [
      "Razer Creator Program",
      "5,000 followers and below",
      "competitors of Razer",
      "aged 18 or older",
    ],
    verified:
      "Razer lists a tier at 5,000 followers and below. The terms restrict competing creator programs.",
    missing:
      "Check supported platforms, regional eligibility and the exclusivity terms. No guaranteed fee.",
    next: "Check your existing commitments against the restrictions before you consider signing up.",
  },
  {
    key: "soona",
    brand: "soona",
    topic: "all",
    route: "application",
    type: "ugc",
    kind: "Paid video work",
    url: "https://support.soona.co/welcome-to-soona-ugc-creator-guide",
    anchors: [
      "UGC content creator",
      "any city in the United States",
      "Upload 3 to 6 video samples",
      "apply for campaigns",
      "PayPal",
    ],
    verified:
      "US creators can apply to the talent network with 3–6 video samples. Approved creators can apply for paid campaigns.",
    missing:
      "Check US eligibility and your sample count. There’s no assigned job, guaranteed rate or confirmed acceptance.",
    next: "Start with one sample using something you own. If you have three strong examples, compare them with the guide.",
  },
  ...ADDITIONAL_PROGRAMS,
  ...CREATOR_INBOXES,
];

const time = z.number().finite().nonnegative();
const item = z
  .object({
    key: z.string().min(1).max(40),
    presentedAt: time,
    proof: z.string().min(1).max(128).optional(),
    checkedAt: time.optional(),
    openedAt: time.optional(),
    savedAt: time.optional(),
    passedAt: time.optional(),
    hiddenAt: time.optional(),
    draftedAt: time.optional(),
    handoffAt: time.optional(),
    sentAt: time.optional(),
    repliedAt: time.optional(),
    outcome: z.enum(["booked", "declined", "noReply"]).optional(),
    outcomeAt: time.optional(),
  })
  .strict();

export const Studio = z.enum(["none", "Austin", "Denver", "Minneapolis"]);
export type Studio = z.infer<typeof Studio>;

export const Discovery = z
  .object({
    revision: z.number().int().nonnegative().default(0),
    // Previous apps only know the original public pages. Remember the newer
    // catalog on an explicit check in the app, never from a text or a timer.
    inboxCatalog: z.literal(2).optional(),
    topic: Topic.default("video"),
    studio: Studio.default("none"),
    market: z.enum(["us", "other"]).optional(),
    campsiteBookedAt: time.optional(),
    feesOnly: z.boolean().default(false),
    cadence: z.enum(["off", "weekly"]).default("off"),
    enabledAt: time.optional(),
    revokedAt: time.optional(),
    epoch: z.number().int().nonnegative().optional(),
    dueAt: time.optional(),
    requestedAt: time.optional(),
    requestId: z.number().int().positive().optional(),
    completedAt: time.optional(),
    lastChoice: z
      .object({
        key: z.string().min(1).max(128),
        pick: z.string().min(1).max(40).nullable(),
        at: time,
      })
      .strict()
      .optional(),
    checked: z.array(z.string().max(40)).max(20).default([]),
    available: z.array(z.string().max(40)).max(20).default([]),
    lastMessageId: z.string().max(128).optional(),
    lastMessageAt: time.optional(),
    items: z.array(item).max(50).default([]),
  })
  .strict();
export type Discovery = z.infer<typeof Discovery>;
export type Progress = z.infer<typeof item>;

export type Readiness = {
  excludedBrands: string[];
  paidOnly: boolean;
  dealTypes: string[];
  followers?: number;
  evidence?: FitEvidence;
};

/** No new route gets surfaced from a topical guess. Each addition needs a
 * subject the creator actually chose or a relevant example they made.
 * Being eligible for a suggestion never means a brand would accept them. */
const skills = {
  product: "product demos",
  career: "career advice",
  study: "study tips",
  resale: "reselling",
  fashion: "fashion",
  formalwear: "menswear",
  camping: "camping",
  recipe: "recipes",
  coffee: "coffee",
  jewelry: "jewelry",
  endurance: "endurance sports",
  gaming: "gaming",
  skincare: "skin care",
  interiors: "home styling",
} as const satisfies Record<FitSubject, string>;
export type Reason = {
  subject: FitSubject;
  source: "post" | "sample" | "interest";
  angle: string;
  why: string;
};

const inboxFits: Record<string, { subject: FitSubject; needsSample: boolean; angle: string }> = {
  nudi: { subject: "coffee", needsSample: false, angle: "Try a travel mug demo that shows where to stop pouring before the lid goes on." },
  suncore: { subject: "recipe", needsSample: true, angle: "Show three shades of frosting from one bowl. Check that your kit and rates are ready." },
  thryfty: { subject: "fashion", needsSample: true, angle: "Try the same chain with three different necklines, including one that hides it." },
  kgn: { subject: "jewelry", needsSample: true, angle: "Use a fixed close-up to show how one pair of earrings looks against three fabrics." },
};

export function routeReason(p: Program, profile: Readiness): Reason | null {
  const e = profile.evidence;
  const inbox = inboxFits[p.key];
  const match = inbox ?? ADDITIONAL_FITS[p.key];
  if (!match || !e) return null;
  const us = e.region === "us";
  const cameraOkay = !e.camera || e.camera === "face";
  const {
    product,
    career,
    study,
    resale,
    formalwear,
    camping,
    recipe,
    endurance,
    gaming,
    skincare,
    interiors,
  } = e.subjects;
  let subject: FitSubject;
  switch (p.key) {
    case "twirl":
      if (e.region === "other" || !product?.samples) return null;
      subject = "product";
      break;
    case "wobo":
      if (e.region === "other" || !cameraOkay || (career?.onCamera ?? 0) < 2)
        return null;
      subject = "career";
      break;
    case "cogni":
      if (
        !us ||
        !cameraOkay ||
        !study?.posted ||
        !(study.onCamera || e.camera === "face")
      )
        return null;
      subject = "study";
      break;
    case "flipify":
      if (!resale?.posted) return null;
      subject = "resale";
      break;
    case "tuxedo":
      if (!formalwear?.posted) return null;
      subject = "formalwear";
      break;
    case "campspot":
      if (!camping?.publicPosts || !e.bookedCampspot) return null;
      subject = "camping";
      break;
    case "inkey":
      if (
        !us ||
        !e.publicProfile ||
        !skincare?.samples ||
        (e.followers ?? -1) < 500
      )
        return null;
      subject = "skincare";
      break;
    // These four have no confirmed audience threshold. Let a beginner
    // explore a relevant program from a deliberately declared specialty.
    case "pepper":
      if (!recipe) return null;
      subject = "recipe";
      break;
    case "varlo":
      if (!endurance) return null;
      subject = "endurance";
      break;
    case "corsair":
      if (!gaming) return null;
      subject = "gaming";
      break;
    case "nolan":
      if (!interiors) return null;
      subject = "interiors";
      break;
    default:
      if (!inbox || (inbox.needsSample && !e.subjects[inbox.subject]?.samples)) return null;
      subject = inbox.subject;
  }
  const work = e.subjects[subject];
  if (!work || !(work.samples || work.declared)) return null;
  const source = work.posted ? "post" : work.samples ? "sample" : "interest";
  const skill = skills[subject];
  const why =
    source === "post"
      ? "You’ve posted about " + skill + "."
      : source === "sample"
        ? "You have a sample about " + skill + "."
        : "You picked " + skill + " as a focus.";
  return { subject, source, angle: match.angle, why };
}

export function feeRoute(p: Program) {
  return (
    p.key === "soona" ||
    p.key === "collective" ||
    ADDITIONAL_FITS[p.key]?.feeBased === true
  );
}

/** A search result is at most a tiebreaker. Never promote an affiliate
 * lead over appropriate paid work just because the search engine saw it. */
export function preference(
  p: Program,
  d: Discovery,
  profile: Readiness,
  hints: readonly string[] = [],
) {
  const reason = routeReason(p, profile);
  const demonstrated =
    reason?.source === "post"
      ? 40
      : reason?.source === "sample"
        ? 35
        : reason
          ? 20
          : 0;
  const eligibleWork = reason && feeRoute(p) ? 15 : 0;
  const weakHint = reason && hints.includes(p.key) ? 1 : 0;
  const previous = d.items.find((i) => i.key === p.key);
  const approached = previous?.draftedAt || previous?.handoffAt ? -65 : 0;
  return demonstrated + eligibleWork + weakHint + approached;
}

export function candidates(
  d: Discovery,
  profile: Readiness,
  hints: readonly string[] = [],
): Program[] {
  const excluded = new Set(
    profile.excludedBrands.map((b) =>
      b
        .trim()
        .toLowerCase()
        .replace(/^www\./, ""),
    ),
  );
  return PROGRAMS.filter((program) => {
    if (
      program.topic === "local"
        ? d.studio === "none"
        : program.topic !== "all" && program.topic !== d.topic
    )
      return false;
    if (CREATOR_INBOXES.includes(program) && (d.inboxCatalog !== 2 || !routeReason(program, profile))) return false;
    if (ADDITIONAL_FITS[program.key] && !routeReason(program, profile))
      return false;
    if ((profile.paidOnly || d.feesOnly) && !feeRoute(program)) return false;
    if (
      profile.evidence?.region === "other" &&
      ["soona", "collective"].includes(program.key)
    )
      return false;
    if (profile.dealTypes.length && !profile.dealTypes.includes(program.type))
      return false;
    if (
      program.needsFollowers &&
      (profile.followers ?? -1) < program.needsFollowers
    )
      return false;
    const host = new URL(program.url).hostname.replace(/^www\./, "");
    if (
      excluded.has(program.brand.toLowerCase()) ||
      excluded.has(program.key) ||
      excluded.has(host)
    )
      return false;
    return !d.items.some(
      (i) =>
        (i.key === program.key && (i.passedAt || i.sentAt || i.outcome)) ||
        (i.hiddenAt &&
          PROGRAMS.find((other) => other.key === i.key)?.brand ===
            program.brand),
    );
  })
    .sort(
      (a, b) =>
        preference(b, d, profile, hints) - preference(a, d, profile, hints),
    )
    .slice(0, 5);
}

export function fit(p: Program, d: Discovery, profile?: Readiness) {
  const reason = profile && routeReason(p, profile);
  if (reason) return reason.why + " " + reason.angle;
  if (p.topic === "all")
    return (
      "They evaluate sample videos, so you can start before you’ve built a following. " +
      ideas[d.topic]
    );
  if (p.topic === "local")
    return (
      "You included studio styling in " +
      d.studio +
      ". soona lists a studio there."
    );
  if (p.needsFollowers)
    return "You chose fashion. Your recent connected TikTok count meets the stated number.";
  return "You chose " + TOPICS[p.topic].toLowerCase() + ". " + ideas[p.topic];
}
