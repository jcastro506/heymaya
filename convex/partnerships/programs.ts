import { z } from "zod";

export const DAY = 86_400_000;
export const PROGRAM_TTL = DAY;
export const RETRY_AFTER = 30 * 60_000;
export const SOURCE_KIND = "creator.program.v1";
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
export const Topic = z.enum(Object.keys(TOPICS) as [keyof typeof TOPICS, ...(keyof typeof TOPICS)[]]);
export type Topic = z.infer<typeof Topic>;

/** Only suggest the pick. Checking a program requires a separate request. */
export function topicFrom(text: string): Topic | undefined {
  const topics: [Topic, RegExp][] = [
    ["food", /\b(food|snacks?|cook(?:ing)?|bak(?:ing|e)|recipes?|meal prep|coffee|kitchen)\b/i],
    ["outdoors", /\b(camp(?:ing)?|hiking|backpacking|outdoors?|hike|tents?)\b/i],
    ["fashion", /\b(cloth(?:ing|es)|outfit\w*|style|fashion|ootd|thrift\w*)\b/i],
    ["beauty", /\b(makeup|hair(?:care)?|nails?|skin ?care|beauty|cosmetics?)\b/i],
    ["fitness", /\b(yoga|gym|running|runners?|workouts?|fitness|marathons?|pilates|lifting|cycling)\b/i],
    ["gaming", /\b(games?|gamers?|gaming|esports)\b/i],
    ["home", /\b(lighting|home|decor|tech|room|desk|smart home|apartment|interiors?)\b/i],
    ["video", /\b(ugc|product videos?|brand videos?|paid production)\b/i],
  ];
  return topics.find(([, test]) => test.test(text))?.[0];
}

const ideas: Record<Topic, string> = {
  food: "Show the finished bite, rewind to the tricky step, then show the texture up close.",
  outdoors: "Film a campsite before sunset, the one setup step that usually slows you down and the finished space.",
  fashion: "Start with the finished outfit, then swap just one piece for a second occasion.",
  beauty: "Show one side in window light, apply the product, then compare both sides in the same light.",
  fitness: "Film a gym bag unpack and show the one item you reach for first after a session.",
  home: "Lock your camera in place and show the same desk before and after one change.",
  gaming: "Use a screen recording and a hand shot to explain one control setting in 15 seconds.",
  video: "Take an item you already own. Film the problem, the item in use and the result in three shots.",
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

export const PROGRAMS: readonly Program[] = [
  {
    key: "recime",
    brand: "ReciMe",
    topic: "food",
    route: "application",
    type: "affiliate",
    kind: "Subscription commissions",
    url: "https://www.recime.app/ambassador-program",
    anchors: ["No minimum following required", "earn a commission", "subscribes to ReciMe", "Apply now"],
    verified: "ReciMe accepts applications without a follower minimum. Earnings depend on subscriptions.",
    missing: "Check regional eligibility, attribution and payout terms. There’s no guaranteed fee.",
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
    anchors: ["content creators should email collaboration@coody.us", "short description of their audience"],
    email: "collaboration@coody.us",
    verified: "Coody publishes a contact for creator inquiries and asks for an audience description.",
    missing: "No confirmed brief, budget or eligibility. Their affiliate program is separate.",
    next: "Describe who your videos are for. Ask whether they’re commissioning videos before promising anything.",
    subject: "A campsite setup video for Coody",
    draft:
      "Hi Coody team,\n\nI have a short video idea for first-time campers. I’d open with a finished campsite at dusk, then rewind to the setup step people most often miss.\n\nAre you commissioning paid vertical videos for your own channels? If so, could you share the brief, budget, timeline and intended use, including any paid ads?\n\nThanks!",
    tip: "Add one honest line about who watches your work or who you’re trying to reach. Sign with the name you’d like to use.",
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
    missing: "Check whether the local studio needs stylists and ask about terms. No shoot or booking is confirmed.",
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
    anchors: ["UB Creates Creator Program", "currently accepting applications", "apply now"],
    verified: "Ulta points social creators to its UB Creates affiliate application.",
    missing: "Check eligibility, payouts and disclosure terms. No guaranteed fee.",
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
    anchors: ["Influencer", "Individual creators or networks promoting brands", "apply now"],
    verified: "Their affiliate page has a route for creators who share on social platforms.",
    missing: "Check eligibility, payouts and disclosure terms. No guaranteed fee.",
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
    anchors: ["Join the Govee Content Creator Program", "Join Now", "commission"],
    verified: "Govee’s creator program lists commissions and a sign-up form.",
    missing: "Check audience requirements, usage rights and payout terms. No guaranteed fee.",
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
    anchors: ["Razer Creator Program", "5,000", "followers and below", "competitors of Razer", "18 or older"],
    verified: "Razer lists a tier at 5,000 followers and below. The terms restrict competing creator programs.",
    missing: "Check supported platforms, regional eligibility and the exclusivity terms. No guaranteed fee.",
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
      "3 to 6 video samples",
      "apply for campaigns",
      "PayPal",
    ],
    verified:
      "US creators can apply to the talent network with 3–6 video samples. Approved creators can apply for paid campaigns.",
    missing: "Check US eligibility and your sample count. There’s no assigned job, guaranteed rate or confirmed acceptance.",
    next: "Start with one sample using something you own. If you have three strong examples, compare them with the guide.",
  },
];

const time = z.number().finite().nonnegative();
const item = z
  .object({
    key: z.string().min(1).max(40),
    presentedAt: time,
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
    topic: Topic.default("video"),
    studio: Studio.default("none"),
    feesOnly: z.boolean().default(false),
    cadence: z.enum(["off", "weekly"]).default("off"),
    enabledAt: time.optional(),
    revokedAt: time.optional(),
    epoch: z.number().int().nonnegative().optional(),
    dueAt: time.optional(),
    requestedAt: time.optional(),
    requestId: z.number().int().positive().optional(),
    completedAt: time.optional(),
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
};

export function candidates(d: Discovery, profile: Readiness): Program[] {
  const excluded = new Set(
    profile.excludedBrands.map((b) =>
      b
        .trim()
        .toLowerCase()
        .replace(/^www\./, ""),
    ),
  );
  return PROGRAMS.filter((program) => {
    if (program.topic === "local" ? d.studio === "none" : program.topic !== "all" && program.topic !== d.topic) return false;
    if ((profile.paidOnly || d.feesOnly) && program.key !== "soona" && program.key !== "collective") return false;
    if (profile.dealTypes.length && !profile.dealTypes.includes(program.type)) return false;
    if (program.needsFollowers && (profile.followers ?? -1) < program.needsFollowers) return false;
    const host = new URL(program.url).hostname.replace(/^www\./, "");
    if (excluded.has(program.brand.toLowerCase()) || excluded.has(program.key) || excluded.has(host)) return false;
    return !d.items.some(
      (i) =>
        (i.key === program.key && (i.passedAt || i.sentAt || i.outcome)) ||
        (i.hiddenAt && PROGRAMS.find((other) => other.key === i.key)?.brand === program.brand),
    );
  }).slice(0, 3);
}

export function fit(p: Program, d: Discovery) {
  if (p.topic === "all")
    return "They evaluate sample videos, so you can start before you’ve built a following. " + ideas[d.topic];
  if (p.topic === "local") return "You included studio styling in " + d.studio + ". soona lists a studio there.";
  if (p.needsFollowers) return "You chose fashion. Your recent connected TikTok count meets the stated number.";
  return "You chose " + TOPICS[p.topic].toLowerCase() + ". " + ideas[p.topic];
}
