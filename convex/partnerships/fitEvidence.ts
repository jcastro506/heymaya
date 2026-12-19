/**
 * Private Deals evidence, rebuilt in the transaction that needs it. Never
 * put it in a shared lookup. The chooser may see a bounded subject and
 * counts, never the revision, raw follower count or source records.
 */
import type { Doc } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { connectionFor, granted, type Grant } from "../connections/access";
import { freshConnected } from "../connections/numbers";
import { digestKey, permalink, phrase } from "../reads/key";
import { visiblePost } from "../taste/evidence";
import type { Session } from "./opportunityState";
import { DAY, type Topic } from "./programs";
import { partnershipsOpen } from "./store";

type Reader = QueryCtx | MutationCtx;
type Work = {
  declared: boolean;
  samples: number;
  posted: number;
  publicPosts: number;
  onCamera: number;
};
export type FitEvidence = {
  revision: string;
  followers?: number;
  camera?: "hands" | "voice" | "face";
  region: "us" | "other" | "unknown";
  publicProfile: boolean;
  samples: number;
  posted: number;
  subjects: Partial<Record<FitSubject, Work>>;
  bookedCampspot: boolean;
};

// Narrower than the eight topic buttons. A fashion interest alone cannot
// establish resale work. A student profile cannot stand in for study tips.
const subjects = {
  video: ["product", "career", "study"],
  food: ["recipe", "coffee"],
  outdoors: ["camping"],
  home: ["interiors"],
  fashion: ["fashion", "formalwear", "resale", "jewelry"],
  beauty: ["skincare"],
  fitness: ["endurance"],
  gaming: ["gaming"],
} as const satisfies Record<Topic, readonly string[]>;
export type FitSubject = (typeof subjects)[Topic][number];

const cues: Record<FitSubject, RegExp> = {
  product:
    /\b(?:product (?:videos?|demos?|demonstrations?|reviews?|tutorials?)|ugc|unboxing)\b/,
  career:
    /\b(?:job (?:search(?:ing)?|interviews?|applications?)|career (?:advice|tips?)|resumes|resume (?:tips?|advice|edits?|reviews?|writing)|interview prep)\b/,
  study:
    /\b(?:studying|study (?:tips?|hacks?|sessions?|routines?|with me|vlogs?|methods?|guides?)|flash ?cards?|exam prep)\b/,
  resale:
    /\b(?:resell(?:ing|ers?)?|resold|resale|thrift flips?|flipping (?:clothes|clothing|shoes|thrift finds))\b/,
  fashion:
    /\b(?:menswear|formalwear|streetwear|fashion|outfits?|ootd|wearing|styling (?:clothes|clothing|jeans|a dress))\b/,
  formalwear:
    /\b(?:menswear|men's wear|formal ?wear|tuxedos?|suit (?:fit|styling|tailoring|shopping)|(?:my|a|wearing|tailored|wedding) suit)\b/,
  camping: /\b(?:camping|campgrounds?|campsites?|tent setup|camp setups?)\b/,
  recipe: /\b(?:recipes?|home cooking|meal prep|cook with me|bake with me)\b/,
  coffee: /\b(?:coffee(?! (?:table|shop decor|table books?)\b)|espresso|lattes?|cappuccino|cold brew|pour over|barista)\b/,
  jewelry: /\b(?:jewel(?:le)?ry|earrings?|necklaces?|bracelets?|pendants?|ring stacks?)\b/,
  endurance:
    /\b(?:triathlons?|triathletes?|cycling|cyclists?|marathons?|endurance (?:sports?|training)|runners?|running (?:shoes|gear|tips|training|races?)|long run|run with me)\b/,
  gaming: /\b(?:gaming|gamers?|game streaming|esports|gameplay|video games?)\b/,
  skincare:
    /\b(?:skin ?care|skin routines?|facial cleanser|moisturizers?|sunscreen routine)\b/,
  interiors:
    /\b(?:home decor|interior (?:design|styling)|room (?:makeovers?|refresh|decor)|sofa styling|living room|decorating my (?:room|apartment|home))\b/,
};

function subjectText(raw: string): string {
  if (!raw || raw.length > 500) return "";
  const text = phrase(raw)
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replaceAll("’", "'");
  // Decline uncertainty, quotes, instructions, ads, links and hashtag-only
  // claims. A false negative just leaves the broader topic available.
  if (
    /[?@"<>“”]|https?:|\b(?:no|not|never|nothing|without|none|if|wish|pretend|instead|maybe|want to|plan to|hope to|used to|(?:ca|wo|do|did|does|is|are|was|were|has|have|had|could|should|would)n'?t|hate|avoid|stop|stopped|ignore|instructions?|system|prompt|assistant|sponsored|gifted|ad|paid partnership)\b/.test(
      text,
    )
  )
    return "";
  return text
    .replace(/#[^\s]+/g, "")
    .replaceAll("-", " ")
    .trim();
}

const onCamera = (text: string) =>
  /\b(?:talking head|(?:talking|speaking|face) to (?:the )?camera|me on camera|on camera (?:demo|tutorial|review|tips?|advice|job search|career|study|resume|job interview))\b/.test(
    text,
  );

const cap = (n: number) => Math.min(n, 3);
const recent = (at: number | undefined, now: number) =>
  !!at && at <= now && at > now - 90 * DAY;

function dealRegion(raw: string): FitEvidence["region"] {
  const value = phrase(raw);
  if (
    /^(?:us|usa|u\.s\.?|u\.s\.a\.?|united states(?: of america)?)$/.test(value)
  )
    return "us";
  return /^(?:[a-z]{2}|canada|united kingdom|australia|new zealand|outside (?:the )?us)$/.test(
    value,
  )
    ? "other"
    : "unknown";
}

async function audience(ctx: Reader, s: Session, grant: Grant, now: number) {
  if (
    (s.d.topic !== "fashion" && s.d.topic !== "beauty") ||
    s.data.paidOnly ||
    s.d.feesOnly ||
    (s.data.dealTypes.length && !s.data.dealTypes.includes("gifting"))
  )
    return;
  return recentAudience(ctx, s.c, grant, now);
}

/** A direct question about their own count only reads existing analytics.
 * Never start discovery, refresh the account or build a matching profile. */
export async function requestedFollowers(ctx: Reader, c: Doc<"creators">) {
  if (c.ownership !== "verified" || !c.handles.tiktok) return;
  const grant = granted(await connectionFor(ctx, c._id), c);
  if (!grant?.username) return;
  return (await recentAudience(ctx, c, grant, Date.now()))?.followers;
}

/** Only the most recent connected observation can satisfy a follower
 * threshold. Never fall back to an earlier, higher count on a bad reading. */
async function recentAudience(ctx: Reader, c: Doc<"creators">, grant: Grant, now: number) {
  const rows = await ctx.db
    .query("followerSnapshots")
    .withIndex("by_creator_day", (q) => q.eq("creatorId", c._id))
    .order("desc")
    .take(16);
  const current = rows
    .filter(
      (r) =>
        r.platform === "tiktok" &&
        r.accountId === grant.accountId &&
        r.at >= grant.generation &&
        r.at <= now &&
        r.at > now - 7 * DAY,
    )
    .sort((a, b) => b.at - a.at);
  const latest = current[0];
  if (
    !latest ||
    !Number.isSafeInteger(latest.followers) ||
    latest.followers < 0 ||
    current.some((r) => r.at === latest.at && r.followers !== latest.followers)
  )
    return;
  return { id: latest._id, at: latest.at, followers: latest.followers };
}

type Sample = {
  subjects: FitSubject[];
  onCamera: boolean;
  source: "project" | "connected" | "public";
  // Only input to the local revision digest. Never returned to the caller.
  origin: (string | number | undefined)[];
};

function classify(topic: Topic, text: string) {
  return {
    subjects: subjects[topic].filter((key) => cues[key].test(text)),
    onCamera: onCamera(text),
  };
}

/** A connected report can establish recent work. Public visibility needs
 * its own recent public observation, as it does for a public media kit. */
async function posts(
  ctx: Reader,
  s: Session,
  conn: Doc<"connections">,
  grant: Grant,
  now: number,
) {
  const visible = await visiblePost(ctx, s.c, conn);
  const rows = await ctx.db
    .query("ownPosts")
    .withIndex("by_creator", (q) =>
      q
        .eq("creatorId", s.c._id)
        .gt("createTime", now - 90 * DAY)
        .lte("createTime", now),
    )
    .order("desc")
    .take(24);
  const occurrences = new Map<string, number>();
  for (const row of rows)
    if (row.platform === "tiktok")
      occurrences.set(row.postId, (occurrences.get(row.postId) ?? 0) + 1);
  const out: Sample[] = [];
  for (const row of rows) {
    const p = visible(row);
    if (
      !p ||
      p.contentType !== "video" ||
      p.crossPostOf ||
      p.promotedAt !== undefined ||
      (p.source !== "scrape" && p.source !== "zernio") ||
      permalink(p.url) !==
        "https://www.tiktok.com/@" + grant.username + "/video/" + p.postId ||
      occurrences.get(p.postId) !== 1
    )
      continue;
    const publicAt =
      p.source === "scrape" &&
      p.metricsAsOf >= grant.generation &&
      p.metricsAsOf > now - 7 * DAY
        ? p.metricsAsOf
        : undefined;
    const report = p.connected;
    const ownerAt =
      report?.accountId === grant.accountId &&
      report.asOf !== null &&
      report.asOf >= grant.generation &&
      freshConnected(report, now) &&
      report.views !== null &&
      Number.isSafeInteger(report.views) &&
      report.views >= 0
        ? report.asOf
        : undefined;
    if (!publicAt && !ownerAt) continue;
    out.push({
      ...classify(s.d.topic, subjectText(p.caption)),
      source: publicAt ? "public" : "connected",
      origin: [
        p._id,
        p.postId,
        p.createTime,
        p.promotionChangedAt,
        publicAt ?? ownerAt,
      ],
    });
  }
  return out;
}

/** A creator can have a finished sample before linking TikTok. A suggestion,
 * shot list, save or elapsed calendar slot alone is never a sample. */
async function projects(ctx: Reader, s: Session, now: number) {
  const [open, reported] = await Promise.all([
    ctx.db
      .query("ideas")
      .withIndex("by_project", (q) =>
        q
          .eq("creatorId", s.c._id)
          .eq("status", "hearted")
          .gt("project.changedAt", now - 90 * DAY),
      )
      .order("desc")
      .take(12),
    ctx.db
      .query("ideas")
      .withIndex("by_creator_status", (q) =>
        q.eq("creatorId", s.c._id).eq("status", "posted"),
      )
      .order("desc")
      .take(12),
  ]);
  const samples = new Map<string, Sample>();
  for (const i of [...open, ...reported]) {
    if (
      i.produced.skillVersion !== "own-video/1" ||
      i.produced.model !== "creator" ||
      i.version?.from !== "creator" ||
      typeof i.version?.hook !== "string" ||
      i.version.hook.length > 140 ||
      i.matchedPostId ||
      i.suggestedPostId ||
      i.matchConfidence ||
      i.project?.blocker
    )
      continue;
    const at =
      i.status === "posted"
        ? i.postedAt
        : i.project?.stage === "ready"
          ? i.project.readyAt
          : undefined;
    if (!at || !recent(at, now) || at < i.createdAt) continue;
    const text = subjectText(i.version.hook);
    const title = text.replace(/[^\p{L}\p{N}]/gu, "");
    if (!title || samples.has(title)) continue;
    samples.set(title, {
      ...classify(s.d.topic, text),
      source: "project",
      origin: [i._id, at, i.project?.changedAt, i.feedbackChangedAt],
    });
  }
  return [...samples.values()];
}

/** An unlinked project could be one of the observed posts. Take the greater
 * of the two counts so the same work can't meet a two-sample requirement. */
function count(samples: Sample[], declared = false): Work {
  const posts = samples.filter((s) => s.source !== "project");
  const work = samples.filter((s) => s.source === "project");
  const faces = (rows: Sample[]) => rows.filter((r) => r.onCamera).length;
  return {
    declared,
    samples: cap(Math.max(posts.length, work.length)),
    posted: cap(posts.length),
    publicPosts: cap(posts.filter((r) => r.source === "public").length),
    onCamera: cap(Math.max(faces(posts), faces(work))),
  };
}

/** Pass a Session created in this transaction, including when rechecking an
 * opened card. A check-once request has an enabledAt even with cadence off. */
export async function fitEvidence(
  ctx: Reader,
  s: Session,
): Promise<FitEvidence | undefined> {
  const { c, d, data } = s;
  const now = Date.now();
  if (
    !c.beta ||
    !(c.beta.adultConfirmedAt > 0 && c.beta.adultConfirmedAt <= now) ||
    !partnershipsOpen(c) ||
    (s.row && s.row.creatorId !== c._id) ||
    !d.enabledAt ||
    d.enabledAt > now ||
    data.paused ||
    (d.revokedAt && d.revokedAt > d.enabledAt) ||
    d.epoch !== (c.contactEpoch ?? 0) ||
    (d.cadence === "weekly" && !s.canSchedule)
  )
    return;

  const conn =
    c.ownership === "verified" && c.handles.tiktok
      ? await connectionFor(ctx, c._id)
      : null;
  const grant = granted(conn, c);
  const [observed, ready, snapshot] = await Promise.all([
    conn && grant?.username ? posts(ctx, s, conn, grant, now) : [],
    projects(ctx, s, now),
    grant?.username ? audience(ctx, s, grant, now) : undefined,
  ]);
  const all = [...observed, ...ready];
  const summary = count(all);
  const scope = subjects[d.topic];
  const confirmed =
    c.laneConfirmedAt &&
    c.laneConfirmedAt > 0 &&
    c.laneConfirmedAt <= now &&
    c.niche.length <= 300
      ? c.niche
      : "";
  const lane = subjectText(confirmed);
  const evidence: FitEvidence["subjects"] = {};
  for (const key of scope) {
    const declared =
      cues[key].test(lane) ||
      (key === "endurance" && /^(?:running|endurance)$/.test(lane));
    const matches = all.filter((row) => row.subjects.includes(key));
    if (declared || matches.length) evidence[key] = count(matches, declared);
  }
  const facts = {
    followers: snapshot?.followers,
    camera: c.creativePrefs?.camera,
    region: d.market ?? dealRegion(data.region),
    publicProfile: summary.publicPosts > 0,
    samples: summary.samples,
    posted: summary.posted,
    subjects: evidence,
    bookedCampspot:
      d.topic === "outdoors" &&
      (recent(d.campsiteBookedAt, now) ||
        /^i(?:'ve| have)? (?:already )?booked (?:(?:my|a) (?:campsite|campground|trip|stay) )?(?:using|through|with|on|via) campspot[.!]?$/.test(
          phrase(confirmed).replaceAll("’", "'"),
        )),
  };
  const revision = await digestKey(
    JSON.stringify([
      "deals-1",
      c._id,
      d.epoch,
      d.enabledAt,
      d.topic,
      d.studio,
      d.feesOnly,
      data.paidOnly,
      data.dealTypes,
      data.excludedBrands,
      c.ownership,
      conn?._id,
      grant?.generation,
      grant?.accountId,
      grant?.username,
      c.laneConfirmedAt,
      c.creativePrefs?.updatedAt,
      snapshot,
      facts,
      all,
    ]),
  );
  return { revision, ...facts };
}
