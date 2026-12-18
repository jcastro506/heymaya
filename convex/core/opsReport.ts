import type {Doc} from "../_generated/dataModel";
import {unpriced} from "./costs";

type Cost = Doc<"costEvents">;
export const DAY = 86_400_000;
export type Period = "today" | "yesterday" | "week";
export function bounds(period: Period, now: number) {
  const midnight = Math.floor(now / DAY) * DAY;
  if (period === "today") return {start: midnight, end: now, days: 1};
  const days = period === "week" ? 7 : 1;
  return {start: midnight - days * DAY, end: midnight, days};
}

export const MIN_GROUP = 5;

/** Fixed labels only. A historical model, URL or failure string never becomes a dimension. */
function expensePurpose(c: Cost) {
  const purpose = c.kind.split(":", 1)[0];
  if (c.vendor === "openrouter") {
    if (["converse", "converse_fallback", "converse_rewrite"].includes(purpose)) return "replies";
    if (purpose === "critic" || purpose === "critic_fallback") return "checks";
    if (purpose === "first_shot") return "first_shot";
    if (purpose === "opportunity_choice") return "opportunity_choice";
    if (purpose === "edit_guide") return "edit_guide";
  }
  if (c.vendor === "gemini") {
    if (purpose === "watch_draft") return "watch_draft";
    if (purpose === "watch_finish") return "watch_finish";
    if (purpose === "watch_public" && !c.creatorId && c.cohort === "shared") return "watch_public";
    if (purpose === "embed_batch" || purpose === "embed_single") return "embeddings";
  }
  if (c.vendor === "tavily" && !c.creatorId && c.cohort === "shared" && c.kind === "topic_search:search_basic")
    return "topic_search";
  return "other";
}

/** A page of ledger reads never leaves Convex. Keep only accounting columns.
 * Labels such as kind, environment and failureKind can contain arbitrary text. */
export function compactCost(c: Cost) {
  return {
    vendor: c.vendor, owner: c.creatorId, cohort: c.cohort ?? "unassigned" as const,
    usd: unpriced(c) ? null : c.costUsd, source: c.costSource, unit: c.unit,
    units: c.units, latency: c.latencyMs, success: c.succeeded,
    purpose: expensePurpose(c), prompt: c.promptTokens, completion: c.completionTokens,
    cached: c.cachedTokens, seconds: c.mediaSeconds,
  };
}
export type Observation = ReturnType<typeof compactCost>;
const LATENCY = [250, 500, 1000, 2000, 5000, 10000, 15000, 30000, 60000, 120000];
const usd = (n: number) => Math.round(n * 1e9) / 1e9;
const count = (n: number | undefined) => typeof n === "number" && Number.isFinite(n) && n >= 0 ? n : 0;

class Bucket {
  private histogram = Array.from({length: LATENCY.length + 1}, () => 0);
  events = 0;
  outcomes = 0;
  failed = 0;
  timeSamples = 0;
  unpriced = 0;
  reported = 0;
  estimated = 0;
  tokens = 0;
  credits = 0;
  requests = 0;
  images = 0;
  prompt = 0;
  completion = 0;
  cached = 0;
  seconds = 0;
  durationSamples = 0;
  add(c: Observation) {
    this.events++;
    if (c.usd === null) this.unpriced++;
    // A returned credit count still needs a negotiated dollar conversion.
    else if (c.source === "vendor_reported" && c.vendor !== "scrapecreators") this.reported += c.usd;
    else this.estimated += c.usd;
    if (c.success !== undefined) this.outcomes++;
    if (c.success === false) this.failed++;
    if (c.unit) this[c.unit] += count(c.units);
    this.prompt += count(c.prompt);
    this.completion += count(c.completion);
    this.cached += Math.min(count(c.cached), count(c.prompt));
    if (count(c.seconds)) {
      this.seconds += count(c.seconds);
      this.durationSamples++;
    }
    if (c.latency !== undefined && c.latency >= 0 && Number.isFinite(c.latency)) {
      this.timeSamples++;
      const i = LATENCY.findIndex(limit => c.latency! <= limit);
      this.histogram[i < 0 ? LATENCY.length : i]++;
    }
  }
  private percentile(fraction: number) {
    if (!this.timeSamples) return null;
    let k = Math.ceil(fraction * this.timeSamples);
    for (let i = 0; i < this.histogram.length; i++) {
      k -= this.histogram[i];
      if (k <= 0) return LATENCY[i] ?? "over" as const;
    }
    return null;
  }
  output() {
    return {events: this.events, outcomes: this.outcomes, failed: this.failed, unpriced: this.unpriced,
      knownUsd: usd(this.reported + this.estimated), reportedUsd: usd(this.reported), estimatedUsd: usd(this.estimated),
      tokens: this.tokens, credits: this.credits, requests: this.requests, images: this.images,
      timeSamples: this.timeSamples, p50Ms: this.percentile(.5), p95Ms: this.percentile(.95)};
  }
  usage() {
    return {promptTokens: this.prompt, completionTokens: this.completion, cachedPromptTokens: this.cached,
      attemptedSeconds: this.seconds, durationSamples: this.durationSamples};
  }
}

export function budgetUsd(value: string | undefined): number | null {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 && n <= 1e7 ? n : null;
}

export function accumulator() {
  const fleet = new Bucket();
  const vendors = new Map<Cost["vendor"], Bucket>();
  const groups = new Map<Observation["cohort"], Bucket>();
  const purposes = new Map<Observation["purpose"], Bucket>();
  // Five owners in each vendor and each group can still leave a single
  // person at their intersection. Count each owner once per cell across pages.
  const serviceGroups = new Map<string, Set<string>>();
  const cells = new Map<string, Set<string>>();
  function remember(map:Map<string,Set<string>>, key:string, owner:string) {
    const owners = map.get(key) ?? new Set<string>();
    if (owners.size < MIN_GROUP) owners.add(owner);
    map.set(key, owners);
  }
  function add(rows: Observation[]) {
    for (const row of rows) {
      fleet.add(row);
      const vendor = vendors.get(row.vendor) ?? new Bucket();
      vendor.add(row);
      vendors.set(row.vendor, vendor);
      const group = groups.get(row.cohort) ?? new Bucket();
      group.add(row);
      groups.set(row.cohort, group);
      const purpose = purposes.get(row.purpose) ?? new Bucket();
      purpose.add(row);
      purposes.set(row.purpose, purpose);
      if (row.owner) {
        const serviceGroup = row.vendor + "/" + row.cohort;
        remember(serviceGroups, serviceGroup, row.owner);
        remember(cells, [serviceGroup, row.purpose, Boolean(count(row.seconds))].join("/"), row.owner);
      }
    }
  }
  function result(complete: boolean, daily: number | null, days: number) {
    const totals = fleet.output();
    const limitUsd = daily === null ? null : usd(daily * days);
    const budget: "unset"|"reached"|"watch"|"unknown"|"within" = !limitUsd ? "unset" : totals.knownUsd >= limitUsd ? "reached" :
      totals.knownUsd >= limitUsd * .8 ? "watch" : !complete || totals.unpriced ? "unknown" : "within";
    // Do not expose the complement of a small group through totals or another slice.
    const visible = [...serviceGroups.values()].every(owners => owners.size >= MIN_GROUP);
    const showPurposes = complete && visible && [...cells.values()].every(owners => owners.size >= MIN_GROUP);
    return {
      complete, limitUsd, budget, totals, breakdowns: visible,
      highFailures: totals.outcomes >= 20 && totals.failed / totals.outcomes >= .05,
      vendors: visible ? [...vendors].sort(([a],[b]) => a.localeCompare(b))
        .map(([vendor, b]) => ({vendor, ...b.output()})) : [],
      groups: visible ? [...groups].sort(([a],[b]) => a.localeCompare(b))
        .map(([group, b]) => ({group, ...b.output()})) : [],
      purposes: showPurposes ? [...purposes].sort(([a],[b]) => a.localeCompare(b))
        .map(([purpose, b]) => ({purpose, ...b.output(), ...b.usage()})) : [],
    };
  }
  return {add, result};
}
