/** Discovery is about a public page, never a similarity score between people.
 * Only match known spelling variants. No stemming, translation or inferred
 * sensitive categories. A direct creator search still uses their own words. */
import { phrase } from "../reads/key";
import type { Doc, Id } from "../_generated/dataModel";

export const HOUR_MS = 3_600_000;
export const DAY_MS = 24 * HOUR_MS;
export const PAGE_INTERESTS = 160;
export const MAX_RECIPIENTS = 32;
export const SAMPLE_PLANS = new Set(["active", "comped", "trialing", "past_due"]);
const generic = new Set([
  "fyp",
  "foryou",
  "for you",
  "foryoupage",
  "viral",
  "trending",
  "tiktok",
  "trend",
  "video",
  "content",
  "vlog",
]);
const spelling = new Map([
  ["make-up", "makeup"],
  ["skin care", "skincare"],
  ["skin-care", "skincare"],
  ["thrift-shopping", "thrift shopping"],
  ["thriftshopping", "thrift shopping"],
  ["half-marathon", "half marathon"],
  ["halfmarathon", "half marathon"],
  ["half-marathon training", "half marathon training"],
  ["halfmarathontraining", "half marathon training"],
  ["meal-prep", "meal prep"],
  ["mealprep", "meal prep"],
  ["runclub", "run club"],
  ["5k-training", "5k training"],
]);

export function discoveryTopic(input: string): string | null {
  const key = phrase(input).replace(/^#/, "");
  if (
    key.length < 2 ||
    key.length > 64 ||
    generic.has(key) ||
    key.split(" ").length > 6 ||
    !/\p{L}/u.test(key) ||
    /[\p{Cc}\p{Cf}<>@|:/\\?=]|www\.|(?:\d[\s\-.]*){6,}/iu.test(key)
  )
    return null;
  return spelling.get(key) ?? key;
}

export type Schedule = Pick<
  Doc<"schedule">,
  "creatorId" | "status" | "isEval" | "paired" | "timezone" | "keywords" | "discoveryRegion"
>;
export const MARKET_NAMES: Record<string, string> = {
  US: "United States",
  GB: "United Kingdom",
  CA: "Canada",
  AU: "Australia",
  NZ: "New Zealand",
  IE: "Ireland",
  BR: "Brazil",
  MX: "Mexico",
  FR: "France",
  DE: "Germany",
  ES: "Spain",
  IT: "Italy",
  JP: "Japan",
  PH: "Philippines",
  ZA: "South Africa",
  SG: "Singapore",
};
export const REGIONS = Object.keys(MARKET_NAMES);
const defaults: Record<string, string> = {
  "Europe/London": "GB",
  "Europe/Dublin": "IE",
  "Europe/Paris": "FR",
  "Europe/Berlin": "DE",
  "Europe/Madrid": "ES",
  "Europe/Rome": "IT",
  "Asia/Tokyo": "JP",
  "Asia/Manila": "PH",
  "Asia/Singapore": "SG",
  "Africa/Johannesburg": "ZA",
  "America/Mexico_City": "MX",
  "America/Sao_Paulo": "BR",
  "Pacific/Auckland": "NZ",
};
export function regionFor(timezone: string, choice?: string): string {
  if (choice && REGIONS.includes(choice)) return choice;
  // A search origin only. Never infer the location of the user or posts.
  if (timezone.startsWith("Australia/")) return "AU";
  if (/^America\/(?:Toronto|Vancouver|Halifax|Edmonton|Winnipeg|Regina|St_Johns)$/.test(timezone)) return "CA";
  return Object.hasOwn(defaults, timezone) ? defaults[timezone] : "US";
}

export function eligible(row: Schedule | null, scoped = false) {
  return (
    !!row &&
    (scoped
      ? SAMPLE_PLANS.has(row.status) || row.status === "onboarding"
      : !row.isEval && row.paired && SAMPLE_PLANS.has(row.status))
  );
}

export function topicsOf(row: Pick<Schedule, "keywords">): string[] {
  return [...new Set(row.keywords.map(discoveryTopic).filter((k): k is string => !!k))].slice(0, 8);
}

/** Two main topics plus two rotating slots. Every valid topic is explored
 * within three daily passes and duplicate synonyms spend no extra slots. */
export function dueTopics(row: Pick<Schedule, "keywords">, now: number) {
  const list = topicsOf(row);
  if (list.length <= 4) return list;
  const offset = (Math.floor(now / DAY_MS) * 2) % (list.length - 2);
  return list.slice(0, 2).concat(list[2 + offset], list[2 + ((offset + 1) % (list.length - 2))]);
}

export function quietSource(t: Pick<Doc<"trackedAccounts">, "lastPostedAt" | "lastSampledAt">, now: number) {
  return !!t.lastSampledAt && (!t.lastPostedAt || now - t.lastPostedAt >= 21 * DAY_MS);
}

export type WatchRow = { id: Id<"trackedAccounts">; creatorId: Id<"creators"> };
export type WatchGroup = { platform: "tiktok" | "instagram"; handle: string; rows: WatchRow[] };
export type TopicGroup = { keyword: string; region?: string; creatorIds: Id<"creators">[] };
export function groupTopics(rows: Schedule[], now?: number): TopicGroup[] {
  const groups = new Map<string, TopicGroup>();
  for (const c of rows) {
    const region = regionFor(c.timezone, c.discoveryRegion);
    for (const keyword of now === undefined ? topicsOf(c) : dueTopics(c, now)) {
      const key = region + "|" + keyword;
      const group: TopicGroup = groups.get(key) ?? { keyword, region, creatorIds: [] };
      group.creatorIds.push(c.creatorId);
      groups.set(key, group);
    }
  }
  return [...groups.values()];
}

/** Stable offsets avoid re-shuffling the same source across a six-hour
 * boundary. Batches on different database pages never all start at zero. */
export function delayFor(key: string, span: number): number {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
  return (h >>> 0) % span;
}

/** Counts refer to public reads, not credits. A failed or skipped lookup
 * never counts as savings. Use costEvents for actual charges and retries. */
export function discoveryCounts() {
  return { requested: 0, skipped: 0, successful: 0, subscriptions: 0, cached: 0, upstream: 0, oldestAgeMs: 0,
    publicationFailures: 0, retryQueued: 0, retryAttempts: 0, retryCompletions: 0 };
}
export function countPage(
  counts: ReturnType<typeof discoveryCounts>,
  audience: number,
  r: { cached: boolean; fetchedAt: number },
  now: number,
) {
  counts.successful++;
  counts.subscriptions += audience;
  if (r.cached) counts.cached++;
  else counts.upstream++;
  counts.oldestAgeMs = Math.max(counts.oldestAgeMs, now - r.fetchedAt);
}
