import { DAYS, DEFAULTS, EXCLUSIONS, MIX, PILOT, PLAN, PROFILES } from "./inputs.mjs";
import {
  check,
  connectedCost,
  creditSpend,
  economics,
  fees,
  inRange,
  tokenPrice,
  topicGroups,
  utc,
  watchCost,
} from "./units.mjs";

const TEXT_MODELS = {
  glm: "z-ai/glm-5.3-flash",
  deepseek: "deepseek/deepseek-v4-flash",
  gptoss: "openai/gpt-oss-120b",
};
const DAY_MS = 86_400_000;
const sum = (parts) => Object.values(parts).reduce((a, b) => a + b, 0);

export function scenario(options = {}) {
  check(options && typeof options === "object" && !Array.isArray(options), "Expected assumptions");
  for (const key of Object.keys(options)) check(Object.hasOwn(DEFAULTS, key), "Unsupported assumption");
  const c = { ...DEFAULTS, ...(options.channel === "pilot" ? PILOT : {}), ...options };
  const free = c.channel === "pilot";
  inRange(c.people, 1, free ? 50 : 50_000, "people", true);
  inRange(c.target, 0, 1, "target");
  check(
    typeof c.stagger === "boolean" && (!c.stagger || (free && c.people === 50 && c.newShare === 1)),
    "Staggering requires 50 new pilot seats",
  );
  for (const field of ["utilization", "payerShare", "newShare", "zernioShare", "publicReuse", "retry",
    "shortShare", "weeklyShare", "choiceShare", "scoutMetadataReuse", "scoutObservationReuse"])
    inRange(c[field], 0, 1, field);
  inRange(c.scoutCandidates, 0, 2, "scoutCandidates");
  inRange(c.shortSeconds, 1, 15, "shortSeconds", true);
  inRange(c.finishFps, 1, 4, "finishFps", true);
  inRange(c.finishOutput, 1, 3200, "finishOutput", true);
  inRange(c.firstShotAttempts, 0, 10, "firstShotAttempts");
  inRange(c.firstShotOutput, 1, PLAN.firstShot.maxOutput, "firstShotOutput", true);
  inRange(c.choiceOutput, 1, PLAN.opportunity.maxOutput, "choiceOutput", true);
  inRange(c.extraManualChecks, 0, 90, "extraManualChecks");
  inRange(c.topicCount, 0, PLAN.topicCount, "topicCount", true);
  inRange(c.classifierFactor, 1, 6, "classifierFactor");
  check(free ? c.payerShare === 0 : Math.round(c.people * c.payerShare) > 0, "Invalid payer share");
  check([1, 10].includes(c.detailCredits), "Expected 1 or 10 detail credits");
  check(Object.hasOwn(MIX, c.profile), "Unknown demand mix");
  check(["standard", "reserve"].includes(c.mediaBudget), "Unknown media budget");
  check(["current", "conserve"].includes(c.cadence), "Invalid cadence");
  inRange(c.writerFactor, 0.5, 5, "writerFactor");
  check(Object.hasOwn(TEXT_MODELS, c.textModel), "Unknown text model");
  inRange(c.textShare, 0, 1, "textShare");
  inRange(c.textRedo, 0, 1, "textRedo");
  inRange(c.infraFactor, 0.1, 10, "infraFactor");
  inRange(c.peakFactor, 1, 30, "peakFactor");
  inRange(c.tavilyIncluded, 0, 1000, "allocated free search credits", true);
  inRange(c.openingCredits, 0, 1e12, "opening credits", true);
  for (const key of ["contactReserve", "additionalLine", "fixedReserve", "variableReserve", "acquisition"])
    inRange(c[key], 0, 1e6, key);
  if (c.phoneQuote !== null) {
    inRange(c.phoneQuote, 0.01, 1e8, "all-in phone quote");
    check(
      !Object.hasOwn(options, "contactReserve") && !Object.hasOwn(options, "additionalLine"),
      "Phone quote replaces phone reserves",
    );
    c.contactReserve = 0;
    c.additionalLine = 0;
  }
  fees(c.channel, c.price);
  check(Math.abs(c.price * 100 - Math.round(c.price * 100)) < 1e-8, "Price must be in cents");
  utc(c.start);
  creditSpend(0, c.pack);
  watchCost(c.people, c.overlap, c.quiet);
  topicGroups(c.people, c.topicOverlap);
  return c;
}

// Durations are sizing assumptions. Real billing uses model-reported token
// counts, including thought tokens. No expected prompt-cache discount.
function observation(c, seconds, date, { lite = false, low = false, fps = 1, output = 850 } = {}) {
  // Gemini 3 default and low use ~70 tokens per frame, plus ~25 per audio second.
  // The earlier planning allowance is reproducible for comparison only.
  const standard = c.mediaBudget === "standard";
  const visual = (standard ? 70 : low ? 66 : 258) * seconds * fps;
  const audio = (standard ? 25 : 32) * seconds;
  const model = lite ? "gemini-3.1-flash-lite" : "gemini-3.8-flash";
  return tokenPrice(model, 650 + visual + audio, output, audio, date);
}

// Each line below represents a route through the app. Add setup work only
// when someone arrives. Fractional demand means an expectation over a cohort.
function demand(c, p, population, newcomers, date) {
  const all = population / DAYS;
  const used = all * c.utilization;
  const text = used * p.text,
    links = used * p.links,
    edits = used * p.edits;
  const clips = edits * p.clipsPerEdit;
  const posts = used * p.posts;
  const newVideos = newcomers * Math.min(PLAN.onboardingWatchLimit, p.newVideos);
  const short = clips * c.shortShare;
  const pitches = used * p.pitches;
  const manualChecks = used * (p.dealResearch + c.extraManualChecks);
  const weeklyChecks = (population * c.weeklyShare) / 7;
  const choices = (manualChecks + weeklyChecks) * c.choiceShare;
  const shots = newcomers * c.firstShotAttempts;
  // Limit only discretionary background work in the proposed policy.
  const conserve = c.cadence === "conserve";
  const scoutDays = conserve ? Math.min(8, p.scoutDays) : p.scoutDays;
  const scout = all * scoutDays;
  // Only incremental, post-specific work. Discovery pages and watchlist
  // polling already appear separately. A warm 24h watch still needs fresh
  // 15-minute metadata. No separate transcript or message for a candidate.
  const scoutCandidates = scout * c.utilization * c.scoutCandidates;
  const scoutMetadataReads = scoutCandidates * (1 - c.scoutMetadataReuse);
  const scoutWatches = scoutCandidates * (1 - c.scoutObservationReuse);
  const high = links * (1 - c.publicReuse) + scoutWatches + posts + newVideos * 0.4;
  const low = newVideos * 0.6;
  const reviews = all * p.reviews;
  const contact = all * Math.min(p.outreach, scoutDays);
  const ordinaryReads = text * p.lookupsPerText + links * 2 + posts * 2 + newcomers * 3;
  const backgroundReads = all * p.backgroundReads * (conserve ? 0.5 : 1);
  const postDetails = (posts + links + newVideos + scoutMetadataReads) * c.detailCredits;

  // Prompt + completion estimates per model call. Include reasoning in output.
  const writer = (input, output) => tokenPrice("google/gemini-3.7-flash", input, output) * c.writerFactor;
  // The alternative pays for a full pass, even if quality review sends it
  // back to Gemini. Ordinary supplier retries remain in openRouterExtra.
  const direct = price => text * (price(10500, 500) + (213 / 661) * price(9000, 500) + 0.15 * price(8000, 200));
  const original = direct(writer);
  const alternative = direct((input, output) => tokenPrice(TEXT_MODELS[c.textModel], input, output)) * c.textShare;
  const redo = original * c.textShare * c.textRedo;
  const answer = original * (1 - c.textShare) + alternative + redo;
  // Pilot pitch templates and public-page verification use no text model.
  const creative = (links + edits) * writer(4800, 700);
  const scheduled = scout * writer(18000, 600) + reviews * writer(14000, 1200) + contact * writer(4500, 350);
  const initial = newcomers * writer(18000, 1200);
  const firstShotUsd = shots * writer(PLAN.firstShot.input, c.firstShotOutput);
  const writerUsd = answer + creative + scheduled + initial + firstShotUsd;
  const smallCalls = 3 * text + 2 * (links + edits) + 2 * scout + reviews + newcomers;
  const small = (input, output) => tokenPrice("z-ai/glm-5.3-flash", input, output) * c.classifierFactor;
  const choiceUsd = choices * small(PLAN.opportunity.input, c.choiceOutput);
  const classifier = smallCalls * small(2000, 300) + choiceUsd;
  const writerFallback = tokenPrice("google/gemini-3.6-flash", 10500, 500) * c.writerFactor;
  const writerCalls = text * (1 + 213 / 661 + 0.15) + links + edits + scout + reviews + contact + newcomers;
  const smallerFallback =
    (2 * tokenPrice("deepseek/deepseek-v4-flash", 2000, 300) + tokenPrice("openai/gpt-oss-120b", 2000, 300)) / 3;
  const lite = observation(c, p.seconds, date, { lite: true, low: true, output: 500 });
  const detailed = observation(c, p.seconds, date);
  // The lighter fallback inherits the same request resolution and FPS. Count
  // a second provider attempt only where the reserve assumes one was billed.
  const draft = (seconds, fps, fallback) => observation(c, seconds, date, {
    lite: fallback, fps, output: c.finishOutput,
  });
  const drafts = fallback => (clips - short) * draft(p.seconds, 1, fallback)
    + short * draft(c.shortSeconds, c.finishFps, fallback);
  const extraFrames = fallback => short * (
    draft(c.shortSeconds, c.finishFps, fallback) - draft(c.shortSeconds, 1, fallback));
  const embedTokens = 500 * (text + links + edits + posts + newVideos);
  const messagesIn = text + links + edits + newcomers;
  const messagesOut = 1.4 * (text + links + edits + contact) + 2 * newcomers;
  const media = high + low + clips;
  const watchSeconds = (media - short) * p.seconds + short * c.shortSeconds;
  return {
    text,
    edits,
    clips,
    links,
    posts,
    newVideos,
    scoutPasses: scout,
    scoutCandidates,
    scoutMetadataReads,
    scoutWatches,
    savedScoutWatches: scoutCandidates - scoutWatches,
    scoutWatchUsd: scoutWatches * (detailed + c.retry * observation(c, p.seconds, date, { lite: true, output: 500 })),
    requestedPitches: pitches,
    webCredits: used * p.web,
    manualChecks,
    weeklyChecks,
    choices,
    choiceUsd,
    firstShotCalls: shots,
    firstShotUsd,
    ordinaryReads,
    backgroundReads,
    postDetails,
    watchSeconds,
    attemptedSeconds: watchSeconds * (1 + c.retry),
    shortClips: short,
    extraDraftFrames: short * c.shortSeconds * (c.finishFps - 1),
    extraFramesUsd: extraFrames(false) + c.retry * extraFrames(true),
    watchAttempts: media * (1 + c.retry),
    savedPublicWatches: links * c.publicReuse,
    privateUploadGB: (clips * p.uploadMB) / 1000,
    messagesIn,
    messagesOut,
    parts: messagesIn + messagesOut,
    writerCalls: writerCalls + shots + text * (1 + 213 / 661 + 0.15) * c.textShare * c.textRedo,
    // Subsets of openRouterWriter, never add these to the invoice twice.
    textAlternativeUsd: alternative,
    textRedoUsd: redo,
    textOriginalUsd: original,
    smallCalls: smallCalls + choices,
    embedTokens,
    openRouterWriter: writerUsd,
    openRouterSmall: classifier,
    openRouterExtra: c.retry * (writerCalls * writerFallback + smallCalls * smallerFallback),
    directWatch: high * detailed + low * lite + drafts(false),
    directExtra: c.retry * (high * observation(c, p.seconds, date, { lite: true, output: 500 })
      + low * lite + drafts(true)),
    embedding: embedTokens * tokenPrice("gemini-embedding-2", 1, 0),
    // Component of the model subtotal, useful for checking acquisition loads.
    setupSubset:
      initial + firstShotUsd + newcomers * small(2000, 300) + newVideos * (0.4 * detailed + 0.6 * lite),
  };
}

function activity(c) {
  const start = utc(c.start);
  let previous = 0;
  const peak = { messages: 0, contacts: 0 };
  const workload = demand(c, PROFILES.light, 0, 0, c.start);
  let watchReads = 0,
    sharedTopicCredits = 0,
    unshared = 0,
    topics = 0,
    ownPages = 0,
    creatorDays = 0,
    arrivals = 0;
  const activeChecks = c.cadence === "conserve" ? 2 : 4;
  for (let i = 0; i < DAYS; i++) {
    // Five people on day 1, 15 on day 3, 50 on day 8. No early revenue.
    const people = c.stagger ? (i < 2 ? 5 : i < 7 ? 15 : 50) : c.people;
    const added = c.stagger ? people - previous : i === 0 ? Math.round(c.newShare * people) : 0;
    arrivals += added;
    previous = people;
    creatorDays += people;
    const weights = MIX[c.profile];
    let dailyParts = 0, checks = 0;
    const day = new Date(start + i * DAY_MS).toISOString().slice(0, 10);
    for (const [profile, share] of Object.entries(weights)) {
      const slice = demand(c, PROFILES[profile], people * share, added * share, day);
      for (const [key, value] of Object.entries(slice)) workload[key] = (workload[key] ?? 0) + value;
      dailyParts += slice.parts;
      checks += slice.manualChecks + slice.weeklyChecks;
    }
    // A single deployment, a rolling 24h cache, and no provider retries.
    // Even high usage cannot multiply a shared topic by creator count.
    sharedTopicCredits += Math.min(checks, c.topicCount);
    peak.messages = Math.max(peak.messages, dailyParts);
    peak.contacts = Math.max(peak.contacts, added);
    const quiet = c.quiet === "recent" ? (i < 21 ? "active" : "steady") : c.quiet;
    const handles = watchCost(people, c.overlap, quiet, 1, activeChecks);
    watchReads += handles.calls;
    unshared += handles.unshared;
    topics += Math.min(topicGroups(people, c.topicOverlap), activeChecks * people);
    ownPages += people * activeChecks;
  }
  const max = watchCost(c.people, c.overlap, c.quiet, DAYS, activeChecks);
  return {
    ...workload,
    subscriptionsAtEnd: max.subscriptions,
    distinctHandlesAtEnd: max.distinctHandles,
    watchReads,
    sharedTopicCredits,
    withoutSharing: unshared,
    avoidedBySharing: unshared - watchReads,
    topics,
    ownPages,
    creatorDays,
    arrivals,
    peakNewAccounts: peak.contacts,
    peakParts: Math.ceil(peak.messages * c.peakFactor),
  };
}

// Hosting is an exposure calculation, not a conversion from simulated latency.
// Quotas apply once per workspace. Factors model a different payload or load.
function hosting(c, w, creditUnits) {
  const engaged = w.text + w.edits + w.links;
  const reads = w.watchReads + w.topics + w.ownPages + w.ordinaryReads + w.backgroundReads + w.scoutCandidates;
  const k = c.infraFactor;
  const volume = {
    millionCalls: (k * (c.people * 800 + reads * 12 + engaged * 90 + w.watchAttempts * 15)) / 1e6,
    actionGBHours: (k * (reads * 0.25 + engaged * 8 + w.watchAttempts * 10)) / 3600,
    dbGB: k * c.people * 0.025,
    filesGB: k * w.privateUploadGB * (7 / DAYS),
    dbIOGB: k * (reads * 0.0001 + engaged * 0.0005 + creditUnits * 0.00001),
    egressGB: k * (c.people * 0.025 + w.privateUploadGB),
  };
  const costs = {};
  for (const [key, [allowance, rate]] of Object.entries(PLAN.convex))
    costs[key] = Math.max(0, volume[key] - allowance) * rate;
  return { volume, overageUsd: costs, totalUsd: sum(costs) };
}

export function forecast(options = {}) {
  const c = scenario(options);
  const w = activity(c);
  const beforeRetry = w.watchReads + w.topics + w.ownPages + w.ordinaryReads + w.backgroundReads + w.postDetails;
  const scrape = creditSpend(beforeRetry * (1 + c.retry), c.pack, c.openingCredits);
  const connected = Math.round(c.people * c.zernioShare);
  const infra = hosting(c, w, scrape.expectedCredits);
  const lines = Math.max(1, Math.ceil(w.peakParts / 5000));
  const router = w.openRouterWriter + w.openRouterSmall + w.openRouterExtra;
  const web = retry => Math.max(0,
    w.webCredits * (1 + retry) + w.sharedTopicCredits - c.tavilyIncluded) * PLAN.tavily;
  const variable = {
    scrape: scrape.usageUsd,
    tavily: web(c.retry),
    openRouter: router,
    // Assume one monthly purchase by card, no credits at the start.
    routerFee: router > 0 ? Math.max(0.8, router * 0.055) : 0,
    googleWatch: w.directWatch + w.directExtra,
    googleEmbedding: w.embedding,
    zernio: connectedCost(connected),
    convexOverage: infra.totalUsd,
  };
  const fixed = { ...PLAN.monthly, phone: c.phoneQuote ?? PLAN.phoneBusiness };
  const reserves = {
    perContact: c.contactReserve * c.people,
    lines: c.additionalLine * (lines - 1),
    fixed: c.fixedReserve,
    otherVariable: c.variableReserve * c.people,
  };
  const variableUsd = sum(variable),
    fixedUsd = sum(fixed),
    reserveUsd = sum(reserves);
  const serviceUsd = variableUsd + fixedUsd + reserveUsd;
  const payers = Math.round(c.people * c.payerShare);
  const result = economics(serviceUsd, payers, c.channel, c.price, c.target);
  const acquisitionUsd = w.arrivals * c.acquisition;
  const estimatedCashUsd = serviceUsd - scrape.usageUsd + scrape.cashUsd + acquisitionUsd;
  const setupCostSubset = w.setupSubset + (w.arrivals * 3 + w.newVideos * c.detailCredits) * scrape.usdPerCredit;
  const pending = [
    ...(c.channel === "apple15"
      ? ["Confirm Small Business Program approval or a full year of qualifying paid service."]
      : []),
    ...(c.channel === "apple15" && result.afterPaymentUsd * 12 > 1e6
      ? ["Annualized proceeds exceed $1M. Recheck commission eligibility and timing."]
      : []),
    ...(c.phoneQuote === null ? ["Confirm the contact basis, included contacts, add-ons and line terms"] : []),
    ...(scrape.checkVolumeQuote ? ["Ask for the million-credit volume rate before buying packs"] : []),
    ...(connected > 2000
      ? ["Confirm the contracted graduated price beyond 2,000 connected accounts."]
      : []),
    ...(c.detailCredits === 10
      ? ["Stress case assumes permanent downloads with media. The current adapter requests plain video details."]
      : []),
    "Usage, fixed plans and optional reserves are modeled. No provider invoice or account statement was read.",
  ];
  return {
    inputs: c,
    work: w,
    connected,
    lines,
    scrape,
    infra,
    overhead: { fixed, variable, reserves, fixedUsd, variableUsd, reserveUsd },
    serviceUsd,
    servicePerSeat: serviceUsd / c.people,
    setupCostSubset,
    extraAttemptSubsetUsd: w.openRouterExtra + w.directExtra + beforeRetry * c.retry * scrape.usdPerCredit + web(c.retry) - web(0),
    cash: {
      // Replace the annual amortization with the actual charge only when due.
      ifMembershipPaidAlready: estimatedCashUsd - PLAN.monthly.developer,
      ifMembershipDue: estimatedCashUsd - PLAN.monthly.developer + 99,
    },
    finance: {
      ...result,
      acquisitionUsd,
      afterAcquisitionUsd: result.balanceUsd - acquisitionUsd,
      marginBeforeFixed:
        result.grossUsd > 0
          ? (result.afterPaymentUsd - variableUsd - reserves.otherVariable - reserves.perContact) / result.grossUsd
          : null,
      // All other workload, fleet and reserve assumptions remain the same.
      maxTotalPhoneSpendForTarget:
        result.headroomUsd === null ? null : result.headroomUsd + fixed.phone + reserves.perContact + reserves.lines,
      settledCostUsd: null,
      settledMargin: null,
    },
    pending,
    exclusions: EXCLUSIONS,
  };
}
