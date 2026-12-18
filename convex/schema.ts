import { beat, editGuide } from "./lib/cutList";
import { permission, pride, usageMark, usefulness } from "./lib/usage";
import { attentionPace, postSource, requestedContact } from "./lib/contact";
import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

// The data model from docs/CREATOR_SPRINT_PLAN.md §5. Eighteen tables, from zero.
// Invariants (§5): idempotency keys on jobs, dedupe keys on messages, at most one open
// question per creator, no permanent non-terminal state, every model turn bound to one
// creatorId, costUsd is vendor-reported or endpoint-table + reconciled.

const platform = v.union(v.literal("tiktok"), v.literal("instagram"));
const produced = v.object({
  skillVersion: v.string(),
  model: v.string(),
  thresholdsVersion: v.string(),
});

export default defineSchema({
  // No identity, phone or plain code in the invitation ledger. Used slots stay spent after account deletion.
  betaInvites: defineTable({
    slot: v.number(),
    digest: v.optional(v.string()),
    issuedAt: v.number(),
    expiresAt: v.number(),
    redeemedAt: v.optional(v.number()),
    revokedAt: v.optional(v.number()),
    tier: v.union(v.literal("solo"), v.literal("partner")),
  }).index("by_slot", ["slot"]).index("by_digest", ["digest"]),

  // At most one voluntary study per seat. No copies of projects, messages,
  // precise action times, filenames, contact information or opportunities.
  pilotUsage: defineTable({
    creatorId: v.id("creators"),
    revision: v.number(),
    version: v.number(),
    since: v.number(),
    expiresAt: v.number(),
    alreadyPaired: v.boolean(),
    days: v.array(v.object({day:v.number(), flags:v.array(usageMark)})),
    useful: v.optional(usefulness),
    feeling: v.optional(pride),
  }).index("by_creator", ["creatorId"]).index("by_expiry", ["expiresAt"]),

  // ---------------------------------------------------------------- creators
  creators: defineTable({
    clerkUserId: v.string(),
    usageConsent: v.optional(permission),
    beta: v.optional(v.object({ slot: v.number(), joinedAt: v.number(), adultConfirmedAt: v.number() })),
    aiSharing: v.optional(v.object({
      enabled: v.boolean(), version: v.number(), revision: v.number(), updatedAt: v.number(),
    })),
    betaAttempts: v.optional(v.object({ since: v.number(), count: v.number() })),
    starterIdea: v.optional(v.id("ideas")),
    discoveryRegion: v.optional(v.string()),
    discoveryChangedAt:v.optional(v.number()),
    creativeChangedAt: v.optional(v.number()),
    creativePrefs: v.optional(v.object({
      camera: v.optional(v.union(v.literal("hands"), v.literal("voice"), v.literal("face"))),
      minutes: v.optional(v.union(v.literal(10), v.literal(30), v.literal(60))),
      updatedAt: v.number(),
    })),
    /** B4: after a distress message, no proactive texts until this time (ms). Replies still flow. */
    careUntil: v.optional(v.number()),
    /** M5: the share extension's token, stored hashed; the app mints it, a new one replaces the old. */
    shareToken: v.optional(v.object({ hash: v.string(), issuedAt: v.number() })),
    /** A1: each platform's account type from their public profile (weekly), for the setup advice. */
    accountTypes: v.optional(v.object({ tiktok: v.optional(v.union(v.literal("personal"), v.literal("creator"), v.literal("business"))), instagram: v.optional(v.union(v.literal("personal"), v.literal("creator"), v.literal("business"))), checkedAt: v.number() })),
    /** Nearby is opt-in. A fresh revision replaces all older device grants. The opaque scope changes with the city. */
    nearbyConsent: v.optional(v.object({ revision: v.string(), enabled: v.boolean(), scope: v.optional(v.string()) })),
    /** Where their phone says they are (the app, with their permission): a city, never coordinates. Stale after a week. */
    whereNow: v.optional(v.object({ place: v.string(), at: v.number() })),
    /** scout/local: the last weekly look for what's on near them (where, how many found, and why). */
    localScout: v.optional(v.object({ at: v.number(), place: v.optional(v.string()), found: v.number(), reason: v.string() })),
    /** B6: the public media-kit page's unguessable slug; public numbers only, revocable. */
    kitLink: v.optional(v.object({ slug: v.string(), createdAt: v.number(), approvedFor: v.optional(v.string()) })),
    email: v.string(),
    phone: v.optional(v.string()),
    phoneVerifiedAt: v.optional(v.number()),
    messageConsentAt: v.optional(v.number()),
    handles: v.object({
      tiktok: v.optional(v.string()),
      instagram: v.optional(v.string()),
    }),
    ownership: v.union(v.literal("unverified"), v.literal("verified")),
    niche: v.string(), // their one sentence, verbatim
    timezone: v.string(),
    quietHours: v.object({ start: v.string(), end: v.string() }),
    preferredSendHour: v.optional(v.number()),
    /** Sprint 4b: "i don't edit", said once, turns the editing block off for good. */
    noEditBlock: v.optional(v.boolean()),
    /** Sprint 4c: milestones already said, so each is said once, ever. */
    milestonesSaid: v.optional(v.array(v.string())),
    /** Sprint 4d: they confirmed the lane she read from their posts. */
    laneConfirmedAt: v.optional(v.number()),
    // Sprint 4f: what their posts are about, grouped (onboarding/clusters.ts Lanes), and the growth plan (agent/growth.ts GrowthPlan). v.any(): the schema sits at the TS instantiation ceiling and both shapes are Zod/TS-typed at the edges.
    lanes: v.optional(v.any()),
    /** Their name (lib/personName): from sign-in, or what they told her to call them. First name is how she greets them. */
    firstName: v.optional(v.string()),
    lastName: v.optional(v.string()),
    /** When they confirmed what Maya should call them (onboarding's first screen; required for new signups). */
    nameConfirmedAt: v.optional(v.number()),
    /** They asked her to stop texting first (STOP); cleared by resume. Never the billing status. */
    messagingPausedAt: v.optional(v.number()),
    /** Raised at stop and on a channel change. Invalidates queued messages even after resuming. */
    contactEpoch: v.optional(v.number()),
    attentionPace: v.optional(attentionPace),
    /** Last eight unrequested starts, including pending reservations. Silence survives message expiry. */
    attentionStarts: v.optional(v.array(v.object({ id: v.id("messages"), ts: v.number() }))),
    /** They said "hold on" mid-burst (core/burst): her undelivered texts were withdrawn and she starts nothing until they write. */
    hushedAt: v.optional(v.number()),
    hushMessageId: v.optional(v.id("messages")),
    /** How often she may text first about her own finds (core/reachOut). Set by them in chat ("text me less"). */
    textFirstPace: v.optional(v.union(v.literal("less"), v.literal("normal"), v.literal("more"))),
    /** They said no week plans (2026-11-12, core/routines setWeekPlans): the Sunday plan isn't sent; "plan my week" still is. */
    weekPlansOffAt: v.optional(v.number()),
    /** A video they send with no question gets a one-line reaction, not captions and sounds (core/routines setVideoReplies). */
    videoReplies: v.optional(v.union(v.literal("react"),v.literal("full"))),
    /** Brands she pitched them, when the text went out (core/editor afterSent): not pitched again for four weeks. */
    dealBrandsSaid: v.optional(v.array(v.object({ brand: v.string(), at: v.number() }))),
    /** The deals pipeline (partnerships/pipeline): the message where they said yes, which every pipeline action cites. */
    dealPipeline: v.optional(v.object({ messageId: v.id("messages"), at: v.number() })),
    /** What she noticed and might text them about (core/editor): one pick a day, or none. */
    noticed: v.optional(v.array(v.object({
      id: v.string(),
      kind: v.string(),
      sourceKey: v.string(),
      postSource: v.optional(postSource),
      summary: v.string(),
      link: v.optional(v.string()),
      base: v.number(),
      draft: v.optional(v.any()),
      onSent: v.optional(v.any()),
      createdAt: v.number(),
      expiresAt: v.number(),
      status: v.union(v.literal("open"), v.literal("sent"), v.literal("folded"), v.literal("dropped")),
      decidedAt: v.optional(v.number()),
    }))),
    /** Her read of each live trend for them (scout/trends): hop on, borrow the format, or skip, and their version. */
    trendPicks: v.optional(v.array(v.object({
      trendId: v.id("trends"),
      verdict: v.union(v.literal("hop_on"), v.literal("borrow"), v.literal("skip")),
      why: v.string(),
      hook: v.string(),
      onScreenText: v.optional(v.string()),
      lengthSec: v.optional(v.number()),
      at: v.number(),
      ideaId: v.optional(v.id("ideas")),
    }))),
    /** The last time she offered to connect their Gmail with a pitch (partnerships/drafts): at most once a week. */
    gmailOfferedAt: v.optional(v.number()),
    /** Where they were the last time she looked for deals (partnerships/dealScout), so she notices when they grow. */
    dealStage: v.optional(v.object({ stage: v.string(), followers: v.optional(v.number()), at: v.number() })),
    /** The day (their clock) the editor last decided: a pick, a fold, or a quiet day. */
    pickedDay: v.optional(v.string()),
    /** Things they asked her to do on a schedule ("3 ideas every morning"). Run by core/routines; never over budget. */
    routines: v.optional(v.array(v.object({
      id: v.string(),
      what: v.string(),
      hour: v.number(),
      days: v.union(v.literal("daily"), v.literal("weekdays"), v.literal("weekly")),
      weekday: v.optional(v.number()),
      builtin: v.optional(v.literal("comment_picks")),
      createdAt: v.number(),
      lastRunDay: v.optional(v.string()),
    }))),
    growthPlan: v.optional(v.any()),
    /** When they said they usually film (2026-10-01): weekdays 0–6 (Sunday 0), an hour on their clock, their words. Beats habits from blocks. */
    /** The iPhone's calendar (calendar/device): their answer to the permission, and busy times only (no titles), next three weeks. */
    deviceCalendar: v.optional(v.object({ status: v.union(v.literal("granted"), v.literal("denied")), at: v.number(), grant: v.optional(v.string()), busy: v.optional(v.array(v.object({ s: v.number(), e: v.number() }))), busyAt: v.optional(v.number()) })),
    filmPrefs: v.optional(v.object({ days: v.array(v.number()), hour: v.union(v.number(), v.null()), said: v.string(), at: v.number() })),
    /** Sprint 4d: drift asked about once per rewrite, not every week. */
    laneDriftAskedAt: v.optional(v.number()), // §13.10 (5) cadence: the local hour they tend to reply in, learned nightly // "22:00" / "07:00" local
    tone: v.union(v.literal("coach"), v.literal("friend"), v.literal("blunt")),
    mode: v.union(v.literal("full"), v.literal("thin"), v.literal("newCreator")),
    dossier: v.optional(v.any()), // Dossier (§14.1), zod-validated at write time
    /** Favorites she proposes, computed once her first read is written (M3); the app follows them live. */
    picks: v.optional(v.object({ at: v.number(), items: v.array(v.any()) })),
    /** The engagement round: which of today's posts they commented on, and their streak of days at the goal. */
    engage: v.optional(v.object({ day: v.string(), done: v.array(v.string()), streak: v.number(), lastGoalDay: v.optional(v.string()), /** Never again: posts they commented on, and posts she already texted them (the newest 200 of each). */ commented: v.optional(v.array(v.string())), sent: v.optional(v.array(v.string())) })),
    dossierVersion: v.number(),
    memoryEpoch: v.optional(v.number()),
    conversationalOnboardingAt: v.optional(v.number()),
    signalsSeparatedAt: v.optional(v.number()),
    performanceAffinities: v.optional(v.array(v.object({ key: v.string(), kind: v.string(), score: v.number(), n: v.number(), updatedAt: v.optional(v.number()) }))),
    dossierPrevious: v.optional(v.any()), // §15.7: the version before the last rewrite
    dossierDiff: v.optional(v.object({ version: v.number(), at: v.number(), changed: v.array(v.string()) })),
    notes: v.array(
      v.object({
        id: v.string(),
        text: v.string(),
        kind: v.union(v.literal("fact"), v.literal("bit"), v.literal("life")),
        sourceMessageId: v.optional(v.id("messages")),
        at: v.number(),
        expiresHint: v.optional(v.number()),
        // What stays true once a time-bound note has passed ("moving to Denver Jan 8" → "lives in Denver"); kept as a fact on expiry.
        after: v.optional(v.string()),
        confirmedAt: v.optional(v.number()),
        tombstonedAt: v.optional(v.number()),
      }),
    ),
    // §13.10: computed from tasteEvents, decayed, never written by a model
    affinities: v.array(
      v.object({ key: v.string(), kind: v.string(), score: v.number(), n: v.number(), updatedAt: v.optional(v.number()) }),
    ),
    // §13.10 (4): the taste profile in prose, weekly rewrite, previous kept
    taste: v.optional(v.object({ text: v.string(), version: v.number(), updatedAt: v.number(), previous: v.optional(v.string()), eventsSeen: v.number() })),
    experiments: v.array(
      v.object({
        id: v.string(),
        text: v.string(),
        proposedAt: v.number(),
        verdictAt: v.optional(v.number()),
        result: v.optional(v.union(v.literal("held"), v.literal("failed"), v.literal("unknown"))),
      }),
    ),
    telegramChatId: v.optional(v.string()), // set by pairing; the only key inbound routes by
    pairingToken: v.optional(v.string()),
    pairingExpiresAt: v.optional(v.number()),
    channel: v.object({
      paired: v.boolean(),
      pairedAt: v.optional(v.number()),
      broken: v.optional(v.boolean()),
      // §23: which app she lives in for this creator. Absent means Telegram, so nothing existing changes.
      kind: v.optional(v.union(v.literal("telegram"), v.literal("imessage"))),
      /**
       * X1 (Linq, 2026-09-28): the phone chat as the vendor sees it. `chatId` for typing and the contact
       * card; `health` is Linq's pre-send gate (HEALTHY | AT_RISK | CRITICAL | OPTED_OUT), cached from
       * every chat event; `optedOutAt` from an opt-out keyword or a 2024 refusal, cleared by explicit
       * resumption; `cardSharedAt` so the card is offered at most once a day; `line` is the number they text.
       */
      chatId: v.optional(v.string()),
      health: v.optional(v.string()),
      healthAt: v.optional(v.number()),
      optedOutAt: v.optional(v.number()),
      cardSharedAt: v.optional(v.number()),
      line: v.optional(v.string()),
    }),
    plan: v.object({
      status: v.union(
        v.literal("onboarding"),
        v.literal("trialing"),
        v.literal("active"),
        v.literal("past_due"),
        v.literal("paused"),
        v.literal("canceled"),
        v.literal("comped"),
        v.literal("deleting"),
      ),
      trialEndsAt: v.optional(v.number()),
      currentPeriodEnd: v.optional(v.number()),
      stripeCustomerId: v.optional(v.string()),
      stripeSubscriptionId: v.optional(v.string()),
      pastDueSince: v.optional(v.number()), // §19.3: three days of grace for proactive, then it pauses
      lastEventAt: v.optional(v.number()), // the Stripe event time last applied; older events change nothing
      founding: v.boolean(),
      tier: v.optional(v.union(v.literal("solo"), v.literal("duo"), v.literal("partner"))), // §26: set from the Stripe price, never the client
    }),
    firstWeek: v.optional(v.object({ startedAt: v.number(), stepsDone: v.array(v.string()) })),
    openQuestionId: v.optional(v.id("messages")), // at most one open question
    createdAt: v.number(),
    updatedAt: v.optional(v.number()),
  })
    .index("by_stripe_customer", ["plan.stripeCustomerId"])
    // Founding seats are counted at checkout; a filter scanned every creator row (dossiers included) to count them.
    .index("by_founding", ["plan.founding"])
    .index("by_clerkUserId", ["clerkUserId"])
    .index("by_share_token", ["shareToken.hash"])
    .index("by_kit_slug", ["kitLink.slug"])
    .index("by_telegram_chat", ["telegramChatId"])
    .index("by_phone", ["phone"])
    // X1: Linq's chat events name the chat, not the person.
    .index("by_chat", ["channel.chatId"])
    .index("by_pairing_token", ["pairingToken"])
    .index("by_device_busy_at", ["deviceCalendar.busyAt"])
    .index("by_tiktok", ["handles.tiktok"])
    .index("by_instagram", ["handles.instagram"]),

  // ---------------------------------------------------------- tracked accounts
  trackedAccounts: defineTable({
    creatorId: v.id("creators"),
    platform,
    handle: v.string(),
    platformUserId: v.optional(v.string()),
    addedBy: v.union(v.literal("creator"), v.literal("suggested"), v.literal("maya")),
    why: v.optional(v.string()),
    transfer: v.optional(v.union(v.literal("high"), v.literal("partial"), v.literal("low"))),
    medianPace24h: v.optional(v.number()), // account baseline (§13.2); undefined = unknown
    baselineN: v.number(),
    lastSampledAt: v.optional(v.number()),
    unavailableSince:v.optional(v.number()),
    lastPostedAt: v.optional(v.number()),
    status: v.union(v.literal("active"), v.literal("private"), v.literal("gone"), v.literal("removed")),
    createdAt: v.number(),
  })
    .index("by_creator", ["creatorId"])
    .index("by_handle", ["platform", "handle"])
    .index("by_owner_status", ["creatorId","status"])
    .index("by_active_handle", ["status", "platform", "handle"]),

  // -------------------------------------------------------------- observations
  // Other people's posts with metrics, one row per sample (velocity is computed from repeats).
  /**
   * Trends (scout/trends, 2026-10-13), one row per sound, shared by everyone. A trend is a sound many
   * accounts are posting to right now: found in what we read, checked for whether it's new or an old
   * song, counted day over day, and watched once so she can say what it is and how to film it.
   */
  trends: defineTable({
    clipId: v.string(),
    title: v.string(),
    author: v.optional(v.string()),
    status: v.union(v.literal("live"), v.literal("evergreen"), v.literal("faded")),
    /** Lane keywords it came from; empty when it's platform-wide. */
    niche: v.array(v.string()),
    sources: v.array(v.string()),
    accounts: v.array(v.string()),
    /** TikTok's count of videos using the sound, one per check. */
    uses: v.array(v.object({ at: v.number(), n: v.number() })),
    /** Median age of the sound's top videos when checked: a new sound's are days old, an old song's are years. */
    topAgeDays: v.optional(v.number()),
    examples: v.array(v.object({ url: v.string(), handle: v.string(), views: v.number(), postedAt: v.number(), cover: v.optional(v.string()) })),
    /** What watching two examples found: what it is and how to film it. Absent until watched. */
    recipe: v.optional(v.object({ kind: v.string(), what: v.string(), beats: v.array(v.string()), onScreenText: v.string(), difficulty: v.string(), solo: v.boolean() })),
    watchedAt: v.optional(v.number()),
    watchFailed: v.optional(v.string()),
    firstSeenAt: v.number(),
    lastSeenAt: v.number(),
    checkedAt: v.number(),
  })
    .index("by_clip", ["clipId"])
    .index("by_status", ["status", "lastSeenAt"]),

  observations: defineTable({
    platform,
    postId: v.string(),
    authorHandle: v.string(),
    url: v.string(),
    createTime: v.number(),
    sampledAt: v.number(),
    region: v.optional(v.string()),
    ageHours: v.number(),
    views: v.number(),
    likes: v.number(),
    comments: v.number(),
    shares: v.number(),
    saves: v.optional(v.number()),
    clipId: v.optional(v.string()), // the sound, when the platform exposes one (§13.4 sound signals)
    keywords: v.array(v.string()), // which lane keywords surfaced it
    source: v.string(), // read kind that produced it
    paidPromotion: v.optional(v.boolean()),
    /** B6 signal 1: accounts a paid/#ad post tags (the brand is almost always one of them). */
    mentions: v.optional(v.array(v.string())),
    /** The first line of the caption, so the engagement round can say what a post is about. */
    caption: v.optional(v.string()),
  })
    .index("by_post", ["platform", "postId", "sampledAt"])
    .index("by_source_post", ["platform","postId","region","keywords"])
    .index("by_topic", ["region","keywords","sampledAt"])
    .index("by_author", ["platform", "authorHandle", "sampledAt"])
    .index("by_sampledAt", ["sampledAt"]),

  // ------------------------------------------------------------------ userActions
  // App spec §7.2 (M4 core): one row per thing the creator did in the app (or by share /
  // widget), so Maya knows THAT it happened and who did it, not just the new state.
  // `seenByAgentAt` is set once she has had a turn with it in her context.
  userActions: defineTable({
    creatorId: v.id("creators"),
    kind: v.string(), // stable id: idea.pass, idea.save, idea.unsave, idea.posted, rule.revoke, settings.update, correction.add, block.confirm|move|drop, account.add|remove
    source: v.union(v.literal("app"), v.literal("chat"), v.literal("share_ext"), v.literal("widget")),
    objectId: v.optional(v.string()),
    summary: v.string(), // plain words for her context, e.g. passed the idea "the bus to the start line"
    at: v.number(),
    seenByAgentAt: v.optional(v.number()),
  }).index("by_creator_at", ["creatorId", "at"]),

  // ---------------------------------------------------------------------- media
  // Public post covers and account avatars, mirrored once into Convex storage so the app
  // shows real images for BOTH platforms (TikTok's oEmbed covers only TikTok; Instagram's
  // needs a Meta token). Shared across tenants like readCache: public media, no PII.
  media: defineTable({
    platform: v.string(),
    kind: v.union(v.literal("cover"), v.literal("avatar")),
    key: v.string(), // cover: the post id in its URL (TikTok numeric id, Instagram shortcode); avatar: lowercase handle
    sourceUrl: v.string(),
    state: v.union(v.literal("pending"), v.literal("stored"), v.literal("failed")),
    storageId: v.optional(v.id("_storage")),
    attempts: v.number(),
    at: v.number(),
  }).index("by_key", ["platform", "kind", "key"]),

  // ----------------------------------------------------------------- readCache
  // Public facts share a canonical key. Following/collections require an owner and opaque key.
  readCache: defineTable({
    creatorId: v.optional(v.id("creators")), // private cache partition only
    token: v.optional(v.string()),
    kind: v.string(),
    key: v.string(),
    params: v.any(),
    value: v.optional(v.any()),
    fetchedAt: v.optional(v.number()),
    expiresAt: v.number(),
    inFlightSince: v.optional(v.number()),
    error: v.optional(v.string()),
    credits: v.optional(v.number()),
    fixture: v.optional(v.union(v.literal("recorded"), v.literal("spec-example"))),
  })
    .index("by_key", ["kind", "key"])
    .index("by_creator", ["creatorId", "kind"])
    .index("by_expiresAt", ["expiresAt"]),

  // ------------------------------------------------------------------ ownPosts
  ownPosts: defineTable({
    creatorId: v.id("creators"),
    platform,
    postId: v.string(),
    url: v.string(),
    crossPostOf: v.optional(v.id("ownPosts")),
    /** Creator marked this post as promoted. Never treat its views as organic proof. */
    promotedAt: v.optional(v.number()),
    promotionChangedAt: v.optional(v.number()),
    createTime: v.number(),
    contentType: v.union(v.literal("video"), v.literal("carousel"), v.literal("photo")),
    durationSec: v.optional(v.number()),
    caption: v.string(),
    hashtags: v.array(v.string()),
    soundClipId: v.optional(v.string()),
    metrics: v.object({
      views: v.number(),
      likes: v.number(),
      comments: v.number(),
      shares: v.number(),
      saves: v.optional(v.number()),
      avgWatchTimeMs: v.optional(v.number()),
      skipRate: v.optional(v.number()),
    }),
    metricsAsOf: v.number(),
    source: v.union(v.literal("scrape"), v.literal("zernio"), v.literal("official"), v.literal("screenshot")),
    /**
     * Sprint 4e: the owner-only numbers from a connected account, kept BESIDE the public
     * counters so both can be cited and labelled. Null means the platform does not expose it
     * or it has not synced; never zero-for-unavailable (see connections/analytics.ts).
     */
    connected: v.optional(v.object({
      accountId: v.optional(v.string()), // Bound to the reporting account, never an interchangeable platform total.
      deltaReceivedAt: v.optional(v.number()), // A slower baseline request cannot overwrite a later feed entry.
      asOf: v.union(v.number(), v.null()),
      syncStatus: v.string(),
      views: v.union(v.number(), v.null()),
      likes: v.union(v.number(), v.null()),
      comments: v.union(v.number(), v.null()),
      shares: v.union(v.number(), v.null()),
      saves: v.union(v.number(), v.null()),
      impressions: v.union(v.number(), v.null()),
      reach: v.union(v.number(), v.null()),
      clicks: v.union(v.number(), v.null()),
      follows: v.union(v.number(), v.null()),
      avgWatchMs: v.union(v.number(), v.null()),
      totalWatchMs: v.union(v.number(), v.null()),
      skipRatePct: v.union(v.number(), v.null()),
      durationSec: v.union(v.number(), v.null()),
      // A1: TikTok (connected through the TikTok for Business app), filled T+24-48h. Absent = never reported.
      completionRate: v.optional(v.union(v.number(), v.null())),
      retentionAt3s: v.optional(v.union(v.number(), v.null())), // Exact whole-second sample when provided, fraction 0–1.
      profileViews: v.optional(v.union(v.number(), v.null())),
      viewSources: v.optional(v.union(v.record(v.string(), v.number()), v.null())),
      viewerTypes: v.optional(v.union(v.record(v.string(), v.number()), v.null())),
      viewerCountries: v.optional(v.union(v.record(v.string(), v.number()), v.null())),
    })),
    /** Sprint 4e: reach ÷ their normal reach, where reach exists. The multiple on views stays as `multiple`. */
    reachMultiple: v.optional(v.number()),
    // Sprint 4f: the post's embedding, kept so the cluster read embeds each post once and the quota is spent once.
    embedding: v.optional(v.array(v.float64())),
    embeddedText: v.optional(v.string()),
    multiple: v.optional(v.number()), // views ÷ their settled normal on this platform (core/normal.ts); a lower bound while < 48 h old
    /** B1: bounded view readings (core/normal.appendHistory), so a spike can be told from a slow burn. */
    history: v.optional(v.array(v.object({ at: v.number(), views: v.number() }))),
    matchCheckedAt: v.optional(v.number()), // §13.5: match-post has judged this post against recent ideas
    transcript: v.optional(v.string()),
    sample: v.optional(v.array(v.string())), // top | weak | recent | outlier | history
  })
    .index("by_creator", ["creatorId", "createTime"])
    .index("by_creator_post", ["creatorId", "platform", "postId"])
    .index("by_post", ["platform", "postId"]),

  // -------------------------------------------------------------- ownPostReads
  ownPostReads: defineTable({
    creatorId: v.id("creators"),
    ownPostId: v.id("ownPosts"),
    card: v.any(), // FormatCard + OwnPostExtension (§14.2)
    depth: v.union(v.literal("read"), v.literal("watch")),
    benchmark: v.optional(v.any()),
    rung: v.optional(v.union(v.literal("L0"), v.literal("L1"), v.literal("L2"), v.literal("healthy"), v.literal("unknown"))),
    hypothesis: v.optional(v.string()),
    modelOverride: v.optional(v.object({ rung: v.string(), why: v.string() })),
    produced,
    createdAt: v.number(),
  }).index("by_creator", ["creatorId", "createdAt"])
    .index("by_post", ["creatorId", "ownPostId"]),

  // ------------------------------------------------------------------- signals
  signals: defineTable({
    creatorId: v.id("creators"),
    /**
     * ⚠️ The post's URL, set at detection and NEVER overwritten.
     *
     * This used to be parsed back out of `why` by splitting the sentence on "; ". Then
     * recording a verdict patches `why` with the model's reason, which destroyed the URL
     * permanently — so a re-judged signal produced a scout message with no link for the
     * creator to open. Found by the eval gate's `has_link` check on 2026-09-03.
     */
    url: v.optional(v.string()),
    /**
     * The sentence written at DETECTION ("6.2× this account's normal at 9h (12,400 views)"),
     * never overwritten. `why` is patched with the verdict's reason when a signal is judged,
     * which is right for a human reading the row and wrong for a model reading the
     * evidence: after a reopen the writer saw "topic is local restaurant reviews" as the
     * evidence for a 450× candidate, cited the ratio anyway, and the critic dropped it as an
     * invented number. Same defect class as the URL that a verdict used to destroy.
     */
    detected: v.optional(v.string()),
    kind: v.union(
      v.literal("breakout"),
      v.literal("shape"),
      v.literal("sound"),
      v.literal("calendar"),
      v.literal("worth_seeing"),
      v.literal("win"),
    ),
    sourcePostIds: v.array(v.string()),
    postRevision: v.optional(v.string()), // beta owner wins use sourcePostIds[0]
    searchRegion:v.optional(v.string()),
    searchTopic:v.optional(v.string()),
    trackedAccountId: v.optional(v.id("trackedAccounts")),
    clipId: v.optional(v.string()),
    calendarEventId: v.optional(v.string()),
    score: v.number(),
    corroboration: v.object({ accounts: v.number(), soundRising: v.boolean() }),
    formatFingerprint: v.optional(v.string()),
    // §13.11: the trace of what she looked up before judging, and what it cost
    investigation: v.optional(v.array(v.object({ tool: v.string(), params: v.any(), why: v.string(), credits: v.optional(v.number()), ms: v.number(), ok: v.boolean(), detail: v.optional(v.string()), result: v.optional(v.string()) }))),
    verdict: v.union(v.literal("pending"), v.literal("sent"), v.literal("held"), v.literal("dropped")),
    why: v.string(),
    thresholdsVersion: v.string(),
    createdAt: v.number(),
  })
    .index("by_creator", ["creatorId", "createdAt"])
    .index("by_creator_verdict", ["creatorId", "verdict"])
    .index("by_creator_post", ["creatorId","sourcePostIds"])
    .index("by_creator_calendar", ["creatorId", "calendarEventId"])
    .index("by_creator_sound", ["creatorId","kind","createdAt"]),

  // --------------------------------------------------------------------- ideas
  ideas: defineTable({
    creatorId: v.id("creators"),
    signalId: v.optional(v.id("signals")),
    evidenceLinks: v.array(v.string()),
    rhymesWithOwnPostId: v.optional(v.id("ownPosts")),
    ridesEventId: v.optional(v.string()),
    fit: v.union(v.literal("yes"), v.literal("maybe"), v.literal("no")),
    fitWhy: v.string(),
    version: v.any(), // Idea.version (§14.4)
    messageText: v.string(),
    messageId: v.optional(v.id("messages")),
    sentAt: v.optional(v.number()),
    reaction: v.optional(v.string()),
    postedAt: v.optional(v.number()),
    matchedPostId: v.optional(v.id("ownPosts")),
    suggestedPostId: v.optional(v.id("ownPosts")), // Internal only, pending the creator's explicit confirmation.
    matchConfidence: v.optional(v.union(v.literal("certain"), v.literal("likely"), v.literal("unsure"), v.literal("no"))),
    status: v.union(v.literal("sent"), v.literal("hearted"), v.literal("posted"), v.literal("passed"), v.literal("expired")),
    formatFingerprint: v.optional(v.string()),
    // §13.10 (2): named by the writer in the same call that wrote the idea
    features: v.optional(v.object({ format: v.string(), topics: v.array(v.string()), tone: v.string(), lengthBucket: v.string(), sound: v.string(), source: v.string(), account: v.optional(v.string()) })),
    newForYou: v.optional(v.boolean()),
    // 2026-09-07: a breakout goes stale in days, an evergreen format does not; the calendar picks the window by this.
    urgency: v.optional(v.union(v.literal("now"), v.literal("any"))),
    savedAt: v.optional(v.number()),
    feedbackChangedAt: v.optional(v.number()), // Reject older requests when the creator has changed their mind.
    /** N1: she offered it in Messages (texted it, or named it in a reply / a "+N more"). */
    surfacedAt: v.optional(v.number()),
    /** N1: it was on their screen in the app. Either one means she never brings it up as new. */
    seenAt: v.optional(v.number()),
    /** Sprint 4c: the outcome has been folded into taste, once, ever. */
    outcomeLearnedAt: v.optional(v.number()),
    outcomeMultiple: v.optional(v.number()), // the swipe file (§11.3 save): kept, filterable, never expires
    // Work the creator actually chose to make. Saving is independent.
    project: v.optional(v.object({
      stage: v.union(v.literal("planned"), v.literal("filmed"), v.literal("editing"), v.literal("ready"), v.literal("parked")),
      blocker: v.optional(v.string()),
      startedAt: v.number(),
      changedAt: v.number(),
      filmedAt: v.optional(v.number()),
      readyAt: v.optional(v.number()),
    })),
    effort: v.optional(v.object({
      minutes: v.number(), camera: v.union(v.literal("hands"), v.literal("voice"), v.literal("face")),
      atHome: v.optional(v.boolean()),
    })),
    /** 2026-09-09: the shot list she wrote for it, once produced, so the calendar event can carry it. */
    shotList: v.optional(v.string()),
    // §22 Sprint 4g: the idea drawn as two to four frames, once; re-sent from here for free.
    frames: v.optional(v.array(v.object({ storageId: v.id("_storage"), caption: v.string() }))),
    framesAt: v.optional(v.number()),
    framesBy: v.optional(v.union(v.literal("tap"), v.literal("ask"), v.literal("scout"))),
    produced,
    createdAt: v.number(),
  })
    .index("by_creator", ["creatorId", "createdAt"])
    .index("by_creator_status", ["creatorId", "status"])
    .index("by_creator_matched", ["creatorId", "matchedPostId"])
    .index("by_creator_suggested", ["creatorId", "suggestedPostId"])
    .index("by_project", ["creatorId", "status", "project.changedAt"])
    // S0 #5: the nightly ignore-expiry reads stale sent ideas by range, not by scanning every idea ever written.
    .index("by_status_created", ["status", "createdAt"]),

  // --------------------------------------------------------------- predictions
  predictions: defineTable({
    creatorId: v.id("creators"),
    subject: v.object({ ownPostId: v.optional(v.id("ownPosts")), draftFileId: v.optional(v.id("_storage")), url: v.optional(v.string()) }),
    confidence: v.union(v.literal("strong"), v.literal("solid"), v.literal("fine"), v.literal("weak"), v.literal("broken")),
    expectedMultiple: v.number(),
    opinion: v.any(), // Opinion (§14.6)
    outcomeMultiple: v.optional(v.number()),
    scoredAt: v.optional(v.number()),
    produced,
    createdAt: v.number(),
  }).index("by_creator", ["creatorId", "createdAt"]),

  // ------------------------------------------------------------ calendarBlocks
  calendarBlocks: defineTable({
    creatorId: v.id("creators"),
    kind: v.union(v.literal("film"), v.literal("edit"), v.literal("post")),
    start: v.number(),
    end: v.number(),
    title: v.string(),
    ideaId: v.optional(v.id("ideas")),
    /** Revision: bumped by every change, so a move or drop decided on a stale read is refused, not a clobber (M4/I1). */
    rev: v.optional(v.number()),
    /** Sprint 4b: the week plan a block belongs to, so one tap books all of it. */
    planKey: v.optional(v.string()),
    /** Which reminder touches went out for this block; at most two, ever (Sprint 4b). */
    touches: v.optional(v.array(v.string())),
    /** Set when they said yes to the check-in or sent a clip during the block: the post-time nudge needs it. */
    filmedAt: v.optional(v.number()),
    /** §24: they said it did not happen (or the morning after found it unfilmed and offered it back). */
    missedAt: v.optional(v.number()),
    status: v.union(v.literal("proposed"), v.literal("confirmed"), v.literal("moved"), v.literal("deleted")),
    consentAt: v.optional(v.number()), // required before any external write
    externalEventId: v.optional(v.string()),
    deviceEventId: v.optional(v.string()), // the event the iPhone app wrote for it (calendar/device)
    calendarId: v.optional(v.string()),
    createdAt: v.number(),
  }).index("by_creator", ["creatorId", "start"])
    .index("by_creator_event", ["creatorId", "externalEventId"]),

  // ----------------------------------------------------------- calendarEvents
  // What we keep from a calendar (§12.5): title, bounds, all-day flag, calendar id and
  // our class. Never description, attendees, location. A `private` event keeps no title.
  calendarEvents: defineTable({
    creatorId: v.id("creators"),
    calendarId: v.string(),
    externalId: v.string(),
    title: v.string(),
    htmlLink: v.optional(v.string()),
    start: v.number(),
    end: v.number(),
    allDay: v.boolean(),
    recurring: v.boolean(),
    class: v.union(v.literal("filmable"), v.literal("private"), v.literal("routine"), v.literal("unknown")),
    classifiedBy: v.union(v.literal("code"), v.literal("model")),
    status: v.union(v.literal("active"), v.literal("cancelled")),
    updatedAt: v.number(),
    createdAt: v.number(),
  })
    .index("by_creator_start", ["creatorId", "start"])
    .index("by_start", ["start"])
    .index("by_creator_external", ["creatorId", "externalId"]),

  // -------------------------------------------------------------- localEvents
  // What's on near them (scout/local, weekly): an event from a web page, its date said on that page.
  localEvents: defineTable({
    creatorId: v.id("creators"),
    place: v.optional(v.string()), // legacy rows only
    scope: v.optional(v.string()), // requires the current, unexpired nearbyConsent.scope
    title: v.string(),
    date: v.string(), // YYYY-MM-DD, the first day, as the page says it
    url: v.string(),
    quote: v.string(), // verbatim from the page, naming the date
    why: v.string(),
    foundAt: v.number(),
  })
    .index("by_creator_date", ["creatorId", "date"]),

  // -------------------------------------------------------------- tasteEvents
  // §13.10 (1): one row per signal about an idea, written by code the moment it happens.
  tasteEvents: defineTable({
    creatorId: v.id("creators"),
    ideaId: v.optional(v.id("ideas")),
    messageId: v.optional(v.id("messages")),
    kind: v.string(), // posted | blocked | shotlist | frames | heart | save | reply_pos | reply_neg | idea_only | ignored | thumbs_down | notme | unlinked | outcome_win | outcome_flop
    weight: v.number(),
    features: v.array(v.string()), // "format:skit", "account:@x", "source:breakout", …
    at: v.number(),
  })
    .index("by_creator", ["creatorId", "at"])
    .index("by_creator_kind", ["creatorId", "kind", "at"])
    .index("by_creator_idea", ["creatorId", "ideaId", "kind"])
    .index("by_creator_message", ["creatorId", "messageId", "kind"]),

  // ------------------------------------------------------------------ syncState
  // Sprint 4e: fleet-wide cursors (the Zernio delta feed). Not per creator; never purged.
  syncState: defineTable({ key: v.string(), value: v.string(), updatedAt: v.number() }).index("by_key", ["key"]),

  // --------------------------------------------------------- followerSnapshots
  // Sprint 4e: one row per account per day from Zernio's follower stats (needs their add-on).
  followerSnapshots: defineTable({
    creatorId: v.id("creators"),
    platform: v.string(),
    accountId: v.string(),
    day: v.string(),          // YYYY-MM-DD UTC
    followers: v.number(),
    at: v.number(),
    // A1: that day's follows and unfollows where the platform gives them (Instagram
    // follower-history, TikTok account-insights). Absent = not reported, never zero.
    gained: v.optional(v.number()),
    lost: v.optional(v.number()),
  }).index("by_creator_day", ["creatorId", "day"]),

  // ---------------------------------------------------------- accountInsights
  // A1: account-level reads per connected account, latest only (one row per account and kind).
  // "insights": Instagram's last 30 days (reach, views, accounts engaged, interactions, profile
  // link taps, follows/unfollows, reach per day) or TikTok's gained/lost totals. "audience":
  // Instagram demographics (100+ followers), weekly. "engaged" (A2): the same demographics for the
  // accounts that ENGAGED this month rather than those who follow, weekly. A number absent from
  // `metrics` was not reported; `status` says why a row is empty, in a word the app and Maya both say plainly.
  accountInsights: defineTable({
    creatorId: v.id("creators"),
    platform: v.string(),
    accountId: v.string(),
    // "comments" (A2): when their comments were last read and how many, so "none yet" and "not read yet" differ.
    kind: v.union(v.literal("insights"), v.literal("audience"), v.literal("engaged"), v.literal("comments")),
    status: v.union(v.literal("ok"), v.literal("not_reported"), v.literal("too_few_followers"), v.literal("not_available")),
    fromDate: v.optional(v.string()),
    toDate: v.optional(v.string()),
    metrics: v.optional(v.record(v.string(), v.number())),
    reachDaily: v.optional(v.array(v.object({ date: v.string(), value: v.number() }))),
    audience: v.optional(v.record(v.string(), v.array(v.object({ label: v.string(), value: v.number(), share: v.union(v.number(), v.null()) })))),
    audienceBase: v.optional(v.number()),
    unavailable: v.optional(v.array(v.string())),
    fetchedAt: v.number(),        // 0 = never read successfully
    attemptedAt: v.optional(v.number()),
  }).index("by_creator_kind", ["creatorId", "kind"]),

  // ---------------------------------------------------------------- laneReads
  // Sprint 4d: the lane she proposed, kept so the tap confirms what she actually said.
  laneReads: defineTable({
    creatorId: v.id("creators"),
    token: v.string(),
    keywords: v.array(v.string()),
    // Sprint 4f: the candidates she offered, so a tap picks exactly what she said.
    candidates: v.optional(v.array(v.object({ label: v.string(), keywords: v.array(v.string()) }))),
    at: v.number(),
  }).index("by_token", ["creatorId", "token"]),

  // ------------------------------------------------------- stripeWebhookEvents
  // §19.3: every event once; replays are audited as rows and change nothing.
  stripeWebhookEvents: defineTable({
    eventId: v.string(),
    type: v.string(),
    livemode: v.boolean(),
    status: v.union(v.literal("processed"), v.literal("replay_dropped"), v.literal("skipped"), v.literal("errored")),
    detail: v.optional(v.string()),
    customerId: v.optional(v.string()),
    receivedAt: v.number(),
  }).index("by_event_id", ["eventId"]),

  // B7 "finish this one": a draft they filmed, and the captions + sounds she offered with her reasons,
  // so "why that one?" is answered from what she thought then, and what they posted teaches her.
  finishes: defineTable({
    creatorId: v.id("creators"),
    messageId: v.id("messages"), // the draft they sent
    fileId: v.optional(v.id("_storage")),
    card: v.any(), // what she saw and heard in the draft
    guide: v.optional(editGuide),
    pickApproval: v.optional(v.string()), // private digest for one previously reviewed opening
    ideaId: v.optional(v.id("ideas")),
    linkedAt: v.optional(v.number()),
    // A finish is advice, never a second copy of a file. Clip positions refer to the source burst.
    sourceMessages: v.optional(v.array(v.id("messages"))),
    skipThrough: v.optional(v.number()),
    commercial: v.optional(v.boolean()),
    expiresAt: v.optional(v.number()),
    captions: v.array(v.object({ text: v.string(), shape: v.string(), why: v.string() })),
    sounds: v.array(v.object({ name: v.string(), clipId: v.optional(v.string()), platform: v.string(), source: v.string(), why: v.string(), howToUse: v.string(), licensedForBusiness: v.optional(v.boolean()) })),
    dropped: v.optional(v.array(v.string())), // sounds she named that no lookup backed; removed by code
    lookups: v.array(v.string()),
    outcome: v.optional(v.object({ ownPostId: v.id("ownPosts"), closestCaption: v.number(), soundUsed: v.union(v.string(), v.null()), lesson: v.string(), at: v.number() })),
    /** "over" (a song over it, their audio muted), "voice" (their audio stays), or "ask" (she asked which). */
    soundPlan: v.optional(v.string()),
    /** She asked "your voice, or a song over it?" and is waiting; their answer picks the sound (24 h). */
    soundAskAt: v.optional(v.number()),
    createdAt: v.number(),
  }).index("by_creator", ["creatorId", "createdAt"])
    .index("by_message", ["messageId"])
    .index("by_outcome_post", ["creatorId", "outcome.ownPostId"])
    .index("by_expiry", ["expiresAt"]),

  // Evidence-linked decisions, experiences and style history. No inferred action completion.
  personalRecords: defineTable({
    creatorId: v.id("creators"),
    key: v.string(),
    kind: v.union(v.literal("goal"), v.literal("preference"), v.literal("effort"), v.literal("decision"), v.literal("commitment"), v.literal("style"), v.literal("hesitation"), v.literal("origin"), v.literal("boundary"), v.literal("audience"), v.literal("proud")),
    text: v.string(),
    reason: v.optional(v.string()),
    sourceMessageIds: v.array(v.id("messages")),
    sourcePostIds: v.array(v.id("ownPosts")),
    sourceNoteIds: v.array(v.string()),
    blockId: v.optional(v.id("calendarBlocks")),
    facts: v.optional(v.object({ n: v.number(), medianWords: v.union(v.number(), v.null()), lowercaseStartPct: v.union(v.number(), v.null()), emojiPct: v.union(v.number(), v.null()), questionPct: v.union(v.number(), v.null()), medianHashtags: v.union(v.number(), v.null()) })),
    periodStart: v.optional(v.number()),
    periodEnd: v.optional(v.number()),
    active: v.boolean(),
    at: v.number(),
    invalidatedAt: v.optional(v.number()),
  }).index("by_creator", ["creatorId"])
    .index("by_creator_key", ["creatorId", "key"])
    .index("by_creator_kind", ["creatorId", "kind", "at"])
    .index("by_kind_at", ["kind", "at"])
    .searchIndex("by_text", { searchField: "text", filterFields: ["creatorId", "active"] }),

  // ------------------------------------------------------------------ memories
  // §15.7 (4): retrieval on demand. Saved ideas, notes and the swipe file, embedded once.
  memories: defineTable({
    creatorId: v.id("creators"),
    // "post" (2026-09-07): their own posts with what she saw in them, so "the dog barking at the tv" finds a video captioned "I have no words".
    kind: v.union(v.literal("idea"), v.literal("note"), v.literal("swipe"), v.literal("post")),
    refId: v.string(), // the idea id, note id, or ownPosts id
    text: v.string(),
    embedding: v.optional(v.array(v.float64())),
    embeddingState: v.optional(v.union(v.literal("pending"), v.literal("ready"), v.literal("failed"))),
    at: v.number(),
  })
    .index("by_creator_ref", ["creatorId", "refId"])
    .searchIndex("by_text", { searchField: "text", filterFields: ["creatorId", "kind"] })
    .vectorIndex("by_embedding", { vectorField: "embedding", dimensions: 768, filterFields: ["creatorId", "kind"] }),

  // ------------------------------------------------------------------ evalRuns
  // Sprint 3c: one row per evaluated message; the checks are code, the judge is a second family.
  /**
   * A frozen reading of the eval suite, to compare later runs against (§18 gate 9).
   * Without one, "the new prompt is better" is an anecdote. I shipped a voice change on
   * 2026-09-02 claiming an improvement from two hand-picked examples and no measurement,
   * which is exactly the failure this table exists to prevent.
   */
  evalBaselines: defineTable({
    suite: v.string(),
    /** The ruler this reading was taken with; a run measured differently is not comparable. */
    rubricVersion: v.optional(v.string()),
    gitSha: v.string(),
    note: v.string(),
    n: v.number(),              // total dry runs behind the numbers
    scenarios: v.array(v.string()),
    passRate: v.number(),       // 0..1
    sent: v.number(),           // how often she chose to say anything at all
    judged: v.optional(v.number()), // how many a judge actually scored; zero means the judge dims are meaningless
    judge: v.object({ corny: v.number(), generic: v.number(), specific: v.number(), wouldSend: v.number(), soundsLikeThem: v.number() }),
    at: v.number(),
  }).index("by_suite_at", ["suite", "at"]),

  evalRuns: defineTable({
    suite: v.string(), // recent | scout | manual
    skill: v.string(),
    creatorId: v.optional(v.id("creators")),
    messageId: v.optional(v.id("messages")),
    text: v.string(),
    checks: v.array(v.object({ name: v.string(), pass: v.boolean(), detail: v.string(), advisory: v.optional(v.boolean()) })),
    judge: v.optional(v.object({ corny: v.number(), generic: v.number(), flattering: v.number(), toolSpeak: v.number(), specific: v.number(), wouldSend: v.number(), soundsLikeThem: v.optional(v.number()), note: v.string(), model: v.string() })),
    pass: v.boolean(),
    trace: v.optional(v.any()),
    at: v.number(),
  })
    .index("by_at", ["at"])
    .index("by_suite_at", ["suite", "at"])
    .index("by_creator", ["creatorId"]),

  // ---------------------------------------------------------------- evalLabels
  // Sprint 3c: the operator's word, one row per label; these become the golden sets (§17.3).
  evalLabels: defineTable({
    messageId: v.optional(v.id("messages")),
    evalRunId: v.optional(v.id("evalRuns")),
    creatorId: v.optional(v.id("creators")),
    skill: v.string(),
    label: v.union(v.literal("good"), v.literal("bad")),
    reason: v.string(),
    /** The idea taste test (2026-09-30): what was wrong with it, in the operator's words. */
    flags: v.optional(v.array(v.string())),
    by: v.string(),
    at: v.number(),
  }).index("by_at", ["at"]).index("by_creator", ["creatorId"]).index("by_eval_run", ["evalRunId"]),

  // -------------------------------------------------------------- oauthStates
  // Single-use, 15-minute state tokens for OAuth round trips; the token is the auth.
  oauthStates: defineTable({
    creatorId: v.id("creators"),
    provider: v.union(v.literal("google"), v.literal("gmail")),
    token: v.string(),
    // Calendar requests retain only a PKCE challenge and a short-lived encrypted authorization code.
    calendar: v.optional(v.object({
      mode: v.union(v.literal("app"), v.literal("web")),
      challenge: v.string(),
      pendingCode: v.optional(v.string()),
      exchanging: v.optional(v.boolean()),
    })),
    returnTo: v.optional(v.string()), // fixed app or web completion screen
    redirectUri: v.optional(v.string()), // the redirect Google was given (the app's connect): the exchange must name the same one
    expiresAt: v.number(),
    claimedAt: v.optional(v.number()),
    createdAt: v.number(),
  }).index("by_token", ["token"]).index("by_creator", ["creatorId"])
    .index("by_expiry", ["expiresAt"]),

  // --------------------------------------------------------------- connections
  connections: defineTable({
    creatorId: v.id("creators"),
    provider: v.union(v.literal("google_calendar"), v.literal("zernio")),
    status: v.union(v.literal("connected"), v.literal("attention"), v.literal("needs_reconnect"), v.literal("disconnected")),
    // google calendar
    calendarGeneration: v.optional(v.string()),
    calendarPrimary: v.optional(v.string()),
    calendarCleanupUntil: v.optional(v.number()),
    calendarIds: v.optional(v.array(v.string())),
    watchChannels: v.optional(v.array(v.object({ channelId: v.string(), resourceId: v.string(), expiresAt: v.number() }))),
    syncToken: v.optional(v.string()),
    calendars: v.optional(v.array(v.object({ id: v.string(), name: v.string(), selected: v.boolean() }))),
    historyRequestedAt: v.optional(v.number()), // zernio: the history backfill was asked for (connections/zernio applyAccounts)
    lastSyncedAt: v.optional(v.number()),
    detail: v.optional(v.string()), // plain-language reason for attention / needs_reconnect
    // zernio
    zernioProfileId: v.optional(v.string()),
    zernioAccountId: v.optional(v.string()), // One selected TikTok. Reauthorization must match it.
    zernioGeneration: v.optional(v.number()), // Invalidates in-flight reports on a change of access.
    zernioCleanupPending: v.optional(v.boolean()),
    zernioCleanupImported: v.optional(v.boolean()), // A cancelled consent attempt has no imports to purge, even on retry.
    zernioRemovedPosts: v.optional(v.array(v.object({ postId: v.string(), at: v.number() }))),
    zernioAccounts: v.optional(v.array(v.object({ accountId: v.string(), platform, username: v.optional(v.string()), canFetchAnalytics: v.boolean(), needsReconnect: v.boolean() }))),
    // secrets live in Convex env / encrypted fields, never plain
    tokenRef: v.optional(v.string()),
    updatedAt: v.number(),
  })
    .index("by_creator", ["creatorId", "provider"])
    .index("by_zernio_profile", ["zernioProfileId"])
    .index("by_zernio_account", ["zernioAccountId"])
    // S0 fleet scale: every Zernio connection, paged, so nothing past the first thousand is dropped.
    .index("by_provider", ["provider", "status"]),

  // ------------------------------------------------------------- postComments
  // A2: comments on THEIR OWN posts, read (never written) from a connected account, by the daily
  // pass and the comment webhook. Idempotent by the platform's comment id. The commenter is kept as
  // a one-way key (to count repeat askers), never a name; the text is untrusted data, clipped.
  postComments: defineTable({
    creatorId: v.id("creators"),
    platform,
    accountId: v.string(),
    platformPostId: v.string(),
    ownPostId: v.optional(v.id("ownPosts")),
    postUrl: v.optional(v.string()),
    commentId: v.string(),
    parentId: v.optional(v.string()),
    text: v.string(),
    authorKey: v.string(),
    isOwner: v.boolean(),
    question: v.boolean(),
    likeCount: v.optional(v.number()),
    replyCount: v.optional(v.number()),
    createdAt: v.number(),
    fetchedAt: v.number(),
    source: v.union(v.literal("sync"), v.literal("webhook"), v.literal("tool")),
  })
    .index("by_creator", ["creatorId", "createdAt"])
    .index("by_creator_comment", ["creatorId", "commentId"])
    .index("by_creator_post", ["creatorId", "platformPostId"]),

  // ---------------------------------------------------------------- directives
  directives: defineTable({
    creatorId: v.id("creators"),
    // Kinds are the ported ledger's vocabulary for now; the creator-specific set (§15.2) lands with Sprint 3.
    kind: v.string(),
    verbatim: v.string(), // never edited
    interpretationJson: v.optional(v.string()),
    active: v.boolean(),
    supersedesId: v.optional(v.id("directives")),
    supersededAt: v.optional(v.number()),
    sourceMessageId: v.optional(v.id("messages")),
    source: v.optional(v.union(v.literal("chat"), v.literal("settings"), v.literal("correction"), v.literal("default"))),
    codeEnforced: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index("by_creator", ["creatorId"])
    .index("by_creator_and_active", ["creatorId", "active"])
    .index("by_creator_and_kind", ["creatorId", "kind"]),

  // A single reply can occupy several bubbles, each with its own receipt.
  // No content or destination number. Purge with its message or account.
  phoneReceipts: defineTable({
    creatorId: v.id("creators"),
    messageId: v.id("messages"),
    vendorId: v.string(),
    chatId: v.string(),
  }).index("by_creator", ["creatorId"])
    .index("by_message", ["messageId"])
    .index("by_vendor", ["vendorId"]),

  // ------------------------------------------------------------------ messages
  messages: defineTable({
    creatorId: v.id("creators"),
    direction: v.union(v.literal("in"), v.literal("out")),
    surface: v.union(v.literal("telegram"), v.literal("imessage"), v.literal("web"), v.literal("system")),
    kind: v.optional(v.string()), // first_read | scout | worth_seeing | calendar_idea | checklist | feedback | review | status | reply | inbound
    body: v.string(),
    memoryExcludedAt: v.optional(v.number()), // forgotten source; excluded from context and conversation retrieval
    memoryProcessedAt: v.optional(v.number()),
    filmingSetting: v.optional(v.boolean()),
    dedupeKey: v.optional(v.string()), // required on every proactive outbound; enforced in messages.ts
    proactive: v.optional(v.boolean()),
    request: v.optional(requestedContact),
    postSource: v.optional(postSource),
    contactEpoch: v.optional(v.number()),
    heldReason: v.optional(v.string()),
    /** Re-check the exact prompt before delivering a queued conversational reply or another bubble. */
    answering: v.optional(v.id("messages")),
    turnId: v.optional(v.string()),
    awaitingAnswer: v.optional(v.boolean()), // the one open question
    deliveredAt: v.optional(v.number()),
    deliveryError: v.optional(v.string()),
    failedReceiptAt: v.optional(v.number()), // asynchronous vendor failure is terminal, even while sending
    telegramMessageId: v.optional(v.string()),
    telegramUpdateId: v.optional(v.number()),
    // §23: the phone channel's vendor id for this row (outbound once sent; inbound as received). The replay guard.
    channelMessageId: v.optional(v.string()),
    fileId: v.optional(v.id("_storage")), // an inbound file, stored for the classifier (§15.3)
    fileMime: v.optional(v.string()),
    fileUniqueId: v.optional(v.string()),
    draftExpiresAt: v.optional(v.number()),
    draftIncomingUntil: v.optional(v.number()),
    draftIssue: v.optional(v.union(v.literal("size"),v.literal("download"),v.literal("omitted"),v.literal("album"),v.literal("mixed"))),
    draftWatch: v.optional(v.object({ card: v.any(), beats: v.array(beat) })),
    draftLease: v.optional(v.number()),
    buttons: v.optional(v.array(v.object({ id: v.string(), label: v.string() }))),
    links: v.optional(v.array(v.string())),
    // §22: an album of frames that rides after the text, one Telegram media group.
    frames: v.optional(v.array(v.object({ storageId: v.id("_storage"), caption: v.string() }))),
    ideaId: v.optional(v.id("ideas")),
    reaction: v.optional(v.string()),
    criticSkipped: v.optional(v.boolean()),
    /** Never delivered: they said "hold on" first (core/burst). Out of her context and never sent. */
    withdrawnAt: v.optional(v.number()),
    produced: v.optional(produced),
    ts: v.number(),
  })
    .index("by_creator", ["creatorId"])
    .index("by_creator_tg_message", ["creatorId", "telegramMessageId"])
    .searchIndex("by_body", { searchField: "body", filterFields: ["creatorId", "memoryExcludedAt"] })
    .index("by_draft_expiry", ["draftExpiresAt"])
    .index("by_message_time", ["ts"])
    .index("by_creator_and_ts", ["creatorId", "ts"])
    .index("by_creator_direction_kind", ["creatorId", "direction", "kind", "ts"])
    .index("by_creator_and_dedupe", ["creatorId", "dedupeKey"])
    .index("by_creator_and_awaiting", ["creatorId", "awaitingAnswer"])
    // S0: the hourly question expiry finds open questions fleet-wide without reading creators.
    .index("by_awaiting", ["awaitingAnswer", "ts"])
    .index("by_channel_message", ["channelMessageId"])
    .index("by_delivery", ["direction", "deliveredAt"])
    .index("by_telegramUpdateId", ["telegramUpdateId"]),

  // ------------------------------------------------------------------ schedule
  /**
   * S0 #1: one small row per creator holding only what the fleet jobs select on. Every
   * hourly "who's due" reads these (~300 B) instead of full creator documents (13–17 KB,
   * growing with tenure), which put every hourly job past Convex's 16 MiB read limit at
   * roughly 1,000 creators. Kept in sync by a trigger on every creators write
   * (lib/functions.ts), repaired nightly (core/schedule.ts). Never written directly.
   */
  schedule: defineTable({
    discoveryRegion: v.optional(v.string()),
    creatorId: v.id("creators"),
    paired: v.boolean(),
    pairedAt: v.optional(v.number()),
    status: v.string(),
    timezone: v.string(),
    quietHours: v.object({ start: v.string(), end: v.string() }),
    hasDossier: v.boolean(),
    keywords: v.array(v.string()),
    preferredSendHour: v.optional(v.number()),
    createdAt: v.number(),
    firstWeekStartedAt: v.optional(v.number()),
    inviteDrafted: v.boolean(),
    handles: v.object({ tiktok: v.optional(v.string()), instagram: v.optional(v.string()) }),
    tasteUpdatedAt: v.optional(v.number()),
    tasteEventsSeen: v.optional(v.number()),
    /** The local hours their routines run at (core/routines), so the hourly pass reads no creator rows. */
    routineHours: v.optional(v.array(v.number())),
    isEval: v.boolean(),
    /** Their plan tier and whether the deals pipeline is on, so the weekly partner pass reads no creator rows. */
    tier: v.optional(v.string()),
    dealPipeline: v.optional(v.boolean()),
  })
    .index("by_creator", ["creatorId"])
    .index("by_paired_status", ["paired", "status"]),

  // ---------------------------------------------------------------------- jobs
  jobs: defineTable({
    creatorId: v.optional(v.id("creators")),
    kind: v.string(),
    idempotencyKey: v.string(),
    status: v.union(v.literal("queued"), v.literal("running"), v.literal("succeeded"), v.literal("failed"), v.literal("dead")),
    attempts: v.number(),
    maxAttempts: v.number(),
    payloadJson: v.optional(v.string()),
    runAfter: v.number(),
    deadlineAt: v.number(),
    priority: v.optional(v.number()), // lower runs first; the first-read sample is 0 (plan §3.75)
    lastError: v.optional(v.string()),
    costUsd: v.optional(v.number()),
    result: v.optional(v.any()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_idempotencyKey", ["idempotencyKey"])
    .index("by_creator_and_createdAt", ["creatorId", "createdAt"])
    .index("by_status_and_runAfter", ["status", "runAfter"])
    .index("by_creator", ["creatorId"])
    .index("by_status_and_deadline", ["status", "deadlineAt"])
    .index("by_creator_kind", ["creatorId", "kind", "createdAt"])
    // Exact "is a turn already running for this creator": the take(20) of the newest missed it behind 20+ queued texts.
    .index("by_creator_kind_status", ["creatorId", "kind", "status"]),

  // ------------------------------------------------------------------- budgets
  budgets: defineTable({
    creatorId: v.id("creators"),
    day: v.string(), // YYYY-MM-DD in the creator's timezone
    screenerTokens: v.number(),
    /** Reserve a maximum of three private program decisions per rolling day. No topics or work stored. */
    opportunityChecks: v.optional(v.array(v.number())),
    writerTokens: v.number(),
    watches: v.number(),
    publicReviews: v.optional(v.number()), // includes cache hits, excludes creator-requested links
    /**
     * The one-time catalogue watch, counted APART from `watches`. Onboarding watches up to
     * 40 of their own posts; the daily operating cap is 8. Counted together, every new
     * creator's first day was guaranteed to hit the budget rail and get no idea at all —
     * the worst possible day to be silent. Optional: rows written before this existed.
     */
    onboardingWatches: v.optional(v.number()),
    marginalCredits: v.number(),
    messages: v.number(),
    spentUsd: v.number(),
  }).index("by_creator_day", ["creatorId", "day"]),

  // ---------------------------------------------------------------- costEvents
  costEvents: defineTable({
    creatorId: v.optional(v.id("creators")),
    vendor: v.union(v.literal("scrapecreators"), v.literal("gemini"), v.literal("openrouter"), v.literal("zernio"), v.literal("groq"), v.literal("telegram"), v.literal("claw"), v.literal("tavily")),
    kind: v.string(),
    units: v.number(), // credits or tokens
    costUsd: v.number(),
    // Historical rows can have zero in costUsd when the vendor omitted cost.
    // New writes explicitly mark unknown amounts and distinguish measured zero.
    costSource: v.union(v.literal("vendor_reported"), v.literal("endpoint_table"), v.literal("tier_table"), v.literal("unknown")),
    cohort: v.optional(v.union(v.literal("pilot"), v.literal("member"), v.literal("sample"), v.literal("shared"), v.literal("unassigned"))),
    promptTokens: v.optional(v.number()),
    completionTokens: v.optional(v.number()),
    mediaSeconds: v.optional(v.number()),
    unit: v.optional(v.union(v.literal("tokens"), v.literal("credits"), v.literal("requests"), v.literal("images"))),
    environment: v.string(),
    latencyMs: v.optional(v.number()),
    succeeded: v.optional(v.boolean()),
    failureKind: v.optional(v.string()),
    /** Prompt tokens billed at the cached rate (2026-10-01): the proof caching works, call by call. */
    cachedTokens: v.optional(v.number()),
    at: v.number(),
  })
    .index("by_at", ["at"])
    .index("by_creator_at", ["creatorId", "at"]),

  // Partnership state is validated by partnerships/contracts at every write boundary.
  partnershipProfiles: defineTable({ creatorId: v.id("creators"), data: v.any(), updatedAt: v.number() }).index("by_creator", ["creatorId"]),
  partnershipOpportunities: defineTable({ creatorId: v.id("creators"), brandDomain: v.string(), data: v.any(), updatedAt: v.number() }).index("by_creator", ["creatorId"]).index("by_brand", ["creatorId", "brandDomain"]),
  partnershipDrafts: defineTable({ creatorId: v.id("creators"), opportunityId: v.id("partnershipOpportunities"), data: v.any(), updatedAt: v.number(), /** The send page's code (/m/<code>): unguessable, the draft's only public handle. */ shareCode: v.optional(v.string()) }).index("by_creator", ["creatorId"]).index("by_opportunity", ["opportunityId"]).index("by_share_code", ["shareCode"]),
  partnershipEvents: defineTable({ creatorId: v.id("creators"), opportunityId: v.id("partnershipOpportunities"), key: v.string(), kind: v.string(), text: v.string(), at: v.number() }).index("by_creator", ["creatorId"]).index("by_opportunity", ["opportunityId"]).index("by_key", ["creatorId", "key"]),
  partnershipResearch: defineTable({ creatorId: v.id("creators"), month: v.string(), calls: v.number(), data: v.any(), queries: v.optional(v.array(v.object({ q: v.string(), at: v.number() }))), updatedAt: v.number() }).index("by_creator", ["creatorId"]).index("by_month", ["creatorId", "month"]),
  // K1: the media kit's settings (partner tier). Kept apart from partnershipProfiles on purpose: a
  // preference change there cancels pending drafts, and a new photo must not.
  mediaKits: defineTable({
    creatorId: v.id("creators"),
    /** Their one line at the top of the kit. She proposes it; only "approved" goes on the page. */
    oneLine: v.optional(v.object({ text: v.string(), status: v.union(v.literal("proposed"), v.literal("approved")), at: v.number() })),
    /** Audience on the PUBLIC page: undefined = not asked yet, then their answer. */
    showAudience: v.optional(v.boolean()),
    /** Where brands reach them, as they said it (2026-10-12): the kit had none unless Gmail was connected, which nobody could. */
    contactEmail: v.optional(v.string()),
    /** "auto" = their profile picture; "upload" = one they sent (its own stored copy); "none" = no photo. */
    photo: v.optional(v.object({ source: v.union(v.literal("auto"), v.literal("upload"), v.literal("none")), storageId: v.optional(v.id("_storage")), at: v.number() })),
    /** Her one look at the default photo; offered at most once. */
    photoCheck: v.optional(v.object({ weak: v.boolean(), reason: v.string(), checkedAt: v.number(), offeredAt: v.optional(v.number()) })),
    /** TikTok doesn't share an account's audience: read from their TikTok Studio screenshot, dated. */
    tiktokAudience: v.optional(v.object({
      age: v.array(v.object({ label: v.string(), share: v.number() })),
      gender: v.array(v.object({ label: v.string(), share: v.number() })),
      countries: v.array(v.object({ label: v.string(), share: v.number() })),
      at: v.number(),
    })),
    /** What she asked them for, so their next image goes to the kit (48 h). */
    pendingAsk: v.optional(v.object({ kind: v.union(v.literal("photo"), v.literal("tiktok_audience")), at: v.number() })),
    /** The kit's one-time questions, by key ("audience", "oneLine", "photo"), with when she asked. */
    asked: v.optional(v.record(v.string(), v.number())),
    photoUpload: v.optional(v.object({ sha256: v.string(), at: v.number() })),
    updatedAt: v.number(),
  }).index("by_creator", ["creatorId"]).index("by_photo", ["photo.storageId"]),
  // K1: a per-brand view of the kit. Leads with the posts she picked for that brand plus one idea;
  // dies when the relationship closes. Opens are counted only here (never on the base kit).
  kitVariants: defineTable({
    creatorId: v.id("creators"),
    opportunityId: v.id("partnershipOpportunities"),
    slug: v.string(),
    brand: v.string(),
    postUrls: v.array(v.string()),
    idea: v.string(),
    createdAt: v.number(),
    openedAt: v.optional(v.number()),
    openedToldAt: v.optional(v.number()),
    closedAt: v.optional(v.number()),
  }).index("by_slug", ["slug"]).index("by_opportunity", ["opportunityId"]).index("by_creator", ["creatorId"]),
  // The engagement text's links (2026-09-30): each post she texts goes out as a short link of ours that
  // forwards to the post, so she knows which ones they opened. Link previews and bots never count.
  engageLinks: defineTable({
    creatorId: v.id("creators"),
    code: v.string(),
    key: v.string(), // platform:postId
    handle: v.string(),
    url: v.string(),
    fromLane: v.optional(v.boolean()),
    sentAt: v.number(),
    openedAt: v.optional(v.number()),
    opens: v.number(),
  }).index("by_code", ["code"]).index("by_creator", ["creatorId"]),
  partnershipMailboxes: defineTable({ creatorId: v.id("creators"), email: v.string(), tokenRef: v.string(), generation: v.string(), attention: v.optional(v.string()), updatedAt: v.number(), /** false: send-only (2026-10-21); absent on older rows, which had read. */ canRead: v.optional(v.boolean()) }).index("by_creator", ["creatorId"]),

  // -------------------------------------------------------------- vendorHealth
  vendorHealth: defineTable({
    vendor: v.string(),
    check: v.string(),
    ok: v.boolean(),
    detail: v.optional(v.any()),
    at: v.number(),
  }).index("by_vendor_at", ["vendor", "at"]),

  vendorBreaker: defineTable({
    vendor: v.string(),
    // The credit-balance breaker (ported): a verdict from the last balance check.
    verdict: v.union(v.literal("ok"), v.literal("low"), v.literal("critical")),
    balance: v.number(),
    detail: v.string(),
    checkedAt: v.number(),
    // Failure breaker (plan §16.2): opened on consecutive vendor failures.
    open: v.optional(v.boolean()),
    openedAt: v.optional(v.number()),
    reason: v.optional(v.string()),
    failures: v.optional(v.number()),
  }).index("by_vendor", ["vendor"]),
});
