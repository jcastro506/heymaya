/**
 * USD. Checked against the linked supplier pages on 2026-12-17 UTC.
 * See docs/beta/ECONOMICS.md for the dates and scope of each price.
 * No imports from deployments. Never read provider credentials or account rows.
 */
export const DAYS = 30;
export const PRICE_CHANGE = Date.UTC(2027, 0, 1);
export const PACKS = {
  retail: { credits: 25_000, usd: 47 },
  bulk: { credits: 500_000, usd: 497 },
};

// Standard rates per million tokens. The OpenRouter promotion may end
// separately from Google's direct change, hence the independent writer factor.
export const TOKENS = {
  "google/gemini-3.7-flash": [0.75, 3.75],
  "google/gemini-3.6-flash": [0.75, 3.75],
  "z-ai/glm-5.3-flash": [0.042, 0.184],
  "deepseek/deepseek-v4-flash": [0.06986, 0.1397],
  "openai/gpt-oss-120b": [0.03, 0.15],
  "gemini-3.8-flash": [0.75, 3.75],
  "gemini-3.1-flash-lite": [0.25, 1.5, 0.5],
  "gemini-embedding-2": [0.2, 0],
};

export const CHANNELS = {
  pilot: { rate: 0, flat: 0 },
  apple30: { rate: 0.3, flat: 0 },
  apple15: { rate: 0.15, flat: 0 },
  stripe: { rate: 0.029 + 0.007, flat: 0.3 },
};
export const PLAN = {
  // One US region, one developer seat. Per-month allowances are fleet-wide.
  monthly: { convex: 25, vercel: 20, clerk: 25, developer: 99 / 12 },
  convex: {
    millionCalls: [25, 2],
    actionGBHours: [250, 0.3],
    dbGB: [50, 0.2],
    filesGB: [100, 0.03],
    dbIOGB: [50, 0.2],
    egressGB: [50, 0.12],
  },
  phoneBusiness: 260,
  tavily: 0.008,
  // Forecast controls. Only the listed scout checks and current off switch
  // for storyboard frames are code limits. They do not cap direct requests.
  scoutLimits: { credits: 60, watches: 8, usd: 0.75 },
  onboardingWatchLimit: 40,
  firstShot: { input: 1200, maxOutput: 3460 },
  opportunity: { input: 2500, maxOutput: 3260 },
  topicCount: 8,
  // Historical subscription limits, not pilot limits.
  researchPerMonth: 40,
  draftsPerMonth: 30,
  framesPerWeek: 0,
};

// Demands per participating creator per 30 days. A turn is a text question.
// Private clips, public links and related responses are additional turns.
// New account catalogues are a one-time workload. Attachment size in decimal MB.
export const PROFILES = {
  light: {
    text: 20,
    lookupsPerText: 1,
    posts: 6,
    links: 2,
    edits: 1,
    clipsPerEdit: 2,
    seconds: 20,
    uploadMB: 15,
    newVideos: 4,
    web: 1,
    dealResearch: 0,
    pitches: 0,
    scoutDays: 8,
    outreach: 1,
    reviews: 1,
    backgroundReads: 15,
  },
  typical: {
    text: 60,
    lookupsPerText: 2,
    posts: 14,
    links: 6,
    edits: 5,
    clipsPerEdit: 2,
    seconds: 35,
    uploadMB: 35,
    newVideos: 12,
    web: 4,
    dealResearch: 4,
    pitches: 1,
    scoutDays: 18,
    outreach: 4,
    reviews: 3,
    backgroundReads: 60,
  },
  heavy: {
    text: 250,
    lookupsPerText: 3,
    posts: 40,
    links: 25,
    edits: 20,
    clipsPerEdit: 3,
    seconds: 60,
    uploadMB: 80,
    newVideos: 25,
    web: 20,
    dealResearch: 20,
    pitches: 8,
    scoutDays: 28,
    outreach: 10,
    reviews: 4,
    backgroundReads: 180,
  },
  spike: {
    text: 900,
    lookupsPerText: 4,
    posts: 90,
    links: 90,
    edits: 60,
    clipsPerEdit: 4,
    seconds: 120,
    uploadMB: 140,
    newVideos: 40,
    web: 60,
    dealResearch: 40,
    pitches: 30,
    scoutDays: 30,
    outreach: 15,
    reviews: 4,
    backgroundReads: 300,
  },
};
export const MIX = {
  light: { light: 1 },
  typical: { typical: 1 },
  heavy: { heavy: 1 },
  spike: { spike: 1 },
  mixed: { light: 0.5, typical: 0.4, heavy: 0.1 },
  tail: { light: 0.4, typical: 0.35, heavy: 0.2, spike: 0.05 },
};

export const DEFAULTS = {
  people: 1000,
  channel: "apple30",
  price: 29.99,
  target: 0.6,
  // All count as paired. Utilization below one lowers creator-initiated work
  // while scheduled work and connected accounts continue.
  utilization: 1,
  payerShare: 1,
  newShare: 0.1,
  zernioShare: 0.2,
  profile: "mixed",
  start: "2027-01-01",
  stagger: false,
  // Same four subscriptions and four daily topic slots as the scale fixture.
  overlap: "low",
  quiet: "steady",
  topicOverlap: "none",
  pack: "retail",
  // Preserve older full-service budgets. The membership forecast selects Gemini 3 defaults.
  mediaBudget: "reserve",
  openingCredits: 0,
  tavilyIncluded: 0,
  detailCredits: 1,
  publicReuse: 0,
  // Average admissions across all watchlists and discovery, per engaged
  // scout day. Hits consume admissions. Never assume shared handles are
  // shared posts, or that a valid watch is also a current metrics read.
  scoutCandidates: 1,
  scoutMetadataReuse: 0,
  scoutObservationReuse: 0,
  // Draft finishes only. Known short clips use higher visual sampling.
  shortShare: 0.5,
  shortSeconds: 12,
  finishFps: 4,
  finishOutput: 850,
  // Average model attempts across all arrivals, including offline starts.
  firstShotAttempts: 0.5,
  firstShotOutput: 460,
  weeklyShare: 0.25,
  choiceShare: 0.5,
  choiceOutput: 500,
  extraManualChecks: 0,
  // Optional public search is off unless explicitly enabled.
  topicCount: 0,
  classifierFactor: 1,
  writerFactor: 2,
  // Sensitivity only. Try replacing a fraction of direct text work.
  textModel: "glm",
  textShare: 0,
  textRedo: 0.20,
  retry: 0.05,
  cadence: "current",
  // Reserves are editable planning inputs, never quotes or booked charges.
  contactReserve: 0.5,
  phoneQuote: null,
  additionalLine: 260,
  peakFactor: 2,
  fixedReserve: 50,
  variableReserve: 0.5,
  acquisition: 0,
  infraFactor: 1,
};
export const PILOT = {
  people: 50,
  channel: "pilot",
  price: 0,
  payerShare: 0,
  newShare: 1,
  stagger: true,
  start: "2026-12-17",
};
export const EXCLUSIONS = [
  "Tax, refunds, FX, disputes and channel-specific agreements",
  "Customer support, team compensation, insurance and legal review",
  "Actual invoices, provider discounts and any unreported failed calls",
  "Unused credits, separate development deployments and unmeasured hosting beyond the assumptions",
  "Alternate messaging contracts and mailbox authorization or assessment if enabled",
];
