import { v, type Infer } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc } from "../_generated/dataModel";
import { internalQuery, type ActionCtx, type QueryCtx } from "../_generated/server";
import { TAVILY_USD_PER_CALL } from "../agent/web";
import { recordExpense } from "../core/costs";
import { internalMutation } from "../lib/functions";
import { DAY, PROGRAMS, Topic } from "./programs";

// Only these eight literal queries can leave the deployment. There are no
// creator arguments, personalized cache keys, free-form terms or link reads.
const queries: Record<Topic, string> = {
  video: "US product demo creator programs paid UGC video portfolio applications",
  food: "US cooking and recipe video creator programs recipe app affiliate applications",
  outdoors: "US camping and outdoor gear brands creator collaboration video programs",
  home: "US home decor and room lighting creator programs affiliate applications",
  fashion: "US clothing style fashion videos resale creator brand collaboration programs",
  beauty: "US skincare and beauty brands creator rewards and affiliate applications",
  fitness: "US endurance training and fitness gear brands creator affiliate programs",
  gaming: "US gaming gear and PC equipment creator partner programs applications",
};
const topicArg = v.union(
  v.literal("video"),
  v.literal("food"),
  v.literal("outdoors"),
  v.literal("home"),
  v.literal("fashion"),
  v.literal("beauty"),
  v.literal("fitness"),
  v.literal("gaming"),
);

const KIND = "creator.topicSearch.v1";
const PAUSE = KIND + ":outage";
const ENDPOINT = "https://api.tavily.com/search";
const LIMIT = 10;
const BODY_BYTES = 128 * 1024;
const FETCH_MS = 4_000;
const LEASE_MS = 15_000;
const failure = v.union(
  v.literal("timeout"),
  v.literal("network"),
  v.literal("http"),
  v.literal("limit"),
  v.literal("payload"),
  v.literal("usage"),
  v.literal("abandoned"),
);
type Result = { keys: string[]; credits?: number; error?: Infer<typeof failure> };
type State = { state: "ready"; keys: string[] } | { state: "pending" } | { state: "cold" };
const unavailable: State = { state: "ready", keys: [] };

function enabled() {
  return (
    process.env.PARTNERSHIP_TOPIC_SEARCH_ENABLED === "true" &&
    !process.env.EVAL_FAKES &&
    !process.env.TAVILY_BASE_URL &&
    !!process.env.TAVILY_API_KEY?.trim()
  );
}

function approvedKeys(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > LIMIT) return [];
  return [...new Set(value.filter((k): k is string => typeof k === "string" && PROGRAMS.some((p) => p.key === k)))];
}

type Reader = Pick<QueryCtx, "db">;
const cacheRow = (ctx: Reader, topic: Topic) =>
  ctx.db
    .query("readCache")
    .withIndex("by_key", (q) => q.eq("kind", KIND).eq("key", topic))
    .unique();
const pauseRow = (ctx: Reader) =>
  ctx.db
    .query("syncState")
    .withIndex("by_key", (q) => q.eq("key", PAUSE))
    .unique();

async function inspect(ctx: Reader, row: Doc<"readCache"> | null, now: number): Promise<State> {
  if (!enabled() || row?.creatorId || row?.fixture) return unavailable;
  if (row && row.expiresAt > now) {
    if (row.inFlightSince !== undefined) {
      const age = now - row.inFlightSince;
      return row.token && age >= 0 && age < LEASE_MS ? { state: "pending" } : unavailable;
    }
    if (row.error || row.fetchedAt === undefined || row.fetchedAt > now || now - row.fetchedAt >= DAY)
      return unavailable;
    return { state: "ready", keys: approvedKeys(row.value) };
  }
  // A provider outage never blocks a good cached hint for another topic.
  const hold = await pauseRow(ctx);
  return hold && Number(hold.value) > now ? unavailable : { state: "cold" };
}

export const read = internalQuery({
  args: { topic: topicArg },
  handler: async (ctx, { topic }): Promise<State> => inspect(ctx, await cacheRow(ctx, topic), Date.now()),
});

export const reserve = internalMutation({
  args: { topic: topicArg },
  handler: async (ctx, { topic }): Promise<State | { state: "owner"; token: string; deadline: number }> => {
    const now = Date.now();
    const row = await cacheRow(ctx, topic);
    const prior = await inspect(ctx, row, now);
    if (prior.state !== "cold") return prior;
    // A worker may own publication for 15 seconds. Its one daily attempt is
    // reserved even if the request times out or the worker dies.
    const token = String(now) + "-" + Math.random().toString(36).slice(2);
    const claim = { kind: KIND, key: topic, params: {}, inFlightSince: now, token, expiresAt: now + DAY };
    if (row) await ctx.db.replace(row._id, claim);
    else await ctx.db.insert("readCache", claim);
    // The watchdog can only settle its original token. It cannot initiate a search.
    await ctx.scheduler.runAfter(LEASE_MS, internal.partnerships.topicSearch.finish, {
      topic,
      token,
      keys: [],
      error: "abandoned",
    });
    return { state: "owner", token, deadline: now + LEASE_MS };
  },
});

export const finish = internalMutation({
  args: {
    topic: topicArg,
    token: v.string(),
    keys: v.array(v.string()),
    credits: v.optional(v.number()),
    error: v.optional(failure),
  },
  handler: async (ctx, a): Promise<string[]> => {
    const row = await cacheRow(ctx, a.topic);
    if (!row || row.creatorId || row.fixture || row.token !== a.token || row.inFlightSince === undefined) return [];
    const now = Date.now();
    const elapsed = now - row.inFlightSince;
    const active = elapsed >= 0 && elapsed < LEASE_MS && row.expiresAt > now;
    if (a.error === "abandoned" && active) return [];
    const credits = checkedCredits(a.credits);
    const error = !active ? "abandoned" : (a.error ?? (credits === undefined || credits > 1 ? "usage" : undefined));
    const keys = !error && enabled() ? approvedKeys(a.keys) : [];
    // The cache, pause and single shared expense settle atomically. A second
    // completion, including the watchdog, sees no token and records nothing.
    await recordExpense(ctx, {
      vendor: "tavily",
      kind: "topic_search:search_basic",
      purpose: "topic_search",
      resource: "search_basic",
      at: row.inFlightSince,
      unit: "credits",
      units: credits ?? 0,
      costUsd: credits === undefined ? undefined : credits * TAVILY_USD_PER_CALL,
      costSource: credits === undefined ? "unknown" : "tier_table",
      succeeded: !error,
      failureKind: error,
      latencyMs: Math.max(0, elapsed),
    });
    await ctx.db.patch(row._id, {
      token: undefined,
      inFlightSince: undefined,
      value: error ? undefined : keys,
      fetchedAt: error ? undefined : now,
      expiresAt: now + DAY,
      error,
      credits,
    });
    if (error) {
      const previous = await pauseRow(ctx);
      const until = now + (error === "limit" || error === "usage" ? DAY : 30 * 60_000);
      if (!previous || Number(previous.value) < until) {
        const hold = { key: PAUSE, value: String(until), updatedAt: now };
        if (previous) await ctx.db.replace(previous._id, hold);
        else await ctx.db.insert("syncState", hold);
      }
    }
    return keys;
  },
});

function checkedCredits(value: unknown) {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

async function responseBody(response: Response, signal: AbortSignal): Promise<unknown> {
  if (
    !response.body ||
    !/^application\/json(?:\s*;|$)/i.test(response.headers.get("content-type") ?? "") ||
    Number(response.headers.get("content-length")) > BODY_BYTES
  )
    return;
  const reader = response.body.getReader();
  const bytes = new Uint8Array(BODY_BYTES);
  let size = 0;
  const stop = () => void reader.cancel().catch(() => undefined);
  signal.addEventListener("abort", stop, { once: true });
  try {
    while (!signal.aborted) {
      const part = await reader.read();
      if (part.done) return JSON.parse(new TextDecoder().decode(bytes.subarray(0, size)));
      if (part.value.length + size > BODY_BYTES) {
        stop();
        return;
      }
      bytes.set(part.value, size);
      size += part.value.length;
    }
  } finally {
    signal.removeEventListener("abort", stop);
  }
}

function parse(value: unknown): Result {
  const data = value as {
    usage?: { credits?: unknown };
    auto_parameters?: { search_depth?: unknown };
    results?: { url?: unknown }[];
    error?: unknown;
  } | null;
  const credits = checkedCredits(data?.usage?.credits);
  const depth = data?.auto_parameters?.search_depth;
  if (depth !== undefined && depth !== "basic") return { keys: [], credits, error: "usage" };
  if (data?.usage !== undefined && (credits === undefined || credits > 1)) return { keys: [], credits, error: "usage" };
  if (data?.error != null || !Array.isArray(data?.results) || data.results.length > LIMIT)
    return { keys: [], credits, error: "payload" };
  const keys: string[] = [];
  for (const hit of data.results) {
    if (typeof hit?.url !== "string") return { keys: [], credits, error: "payload" };
    // Compare the original string. URL normalization would silently accept
    // alternate ports, dot segments, credentials and some malformed inputs.
    const program = PROGRAMS.find((p) => p.url.startsWith("https://") && p.url === hit.url);
    if (program && !keys.includes(program.key)) keys.push(program.key);
  }
  return { keys, credits: credits ?? 1 };
}

async function search(topic: Topic): Promise<Result> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_MS);
  try {
    const response = await fetch(ENDPOINT, {
      method: "POST",
      redirect: "error",
      signal: controller.signal,
      headers: { Authorization: "Bearer " + process.env.TAVILY_API_KEY!.trim(), "Content-Type": "application/json" },
      body: JSON.stringify({
        query: queries[topic],
        topic: "general",
        search_depth: "basic",
        auto_parameters: false,
        max_results: LIMIT,
        include_answer: false,
        include_raw_content: false,
        include_images: false,
        include_usage: true,
        include_domains_mode: "restrict",
        include_domains: [...new Set(PROGRAMS.map((p) => new URL(p.url).hostname))],
      }),
    });
    if (response.redirected || (response.url && response.url !== ENDPOINT)) return { keys: [], error: "http" };
    if (response.status !== 200)
      return { keys: [], error: [401, 402, 403, 429, 432, 433].includes(response.status) ? "limit" : "http" };
    const body = await responseBody(response, controller.signal);
    return controller.signal.aborted ? { keys: [], error: "timeout" } : parse(body);
  } catch (err) {
    return {
      keys: [],
      error: controller.signal.aborted ? "timeout" : err instanceof SyntaxError ? "payload" : "network",
    };
  } finally {
    clearTimeout(timer);
  }
}

/** Optional ordering hint for the reviewed catalog. A miss, outage or disabled
 * deployment returns no signal. Eligibility and official verification stay separate. */
export async function topicSearch(ctx: ActionCtx, topic: Topic): Promise<string[]> {
  if (!enabled() || !Topic.safeParse(topic).success) return [];
  const api = internal.partnerships.topicSearch;
  try {
    for (let attempt = 0; attempt < 9; attempt++) {
      const cached = await ctx.runQuery(api.read, { topic });
      const state = cached.state === "cold" ? await ctx.runMutation(api.reserve, { topic }) : cached;
      if (state.state === "ready") return state.keys;
      if (state.state === "owner") {
        // A delayed action must never dispatch after its publication lease ends.
        if (!enabled() || Date.now() + FETCH_MS >= state.deadline) return [];
        const result = await search(topic);
        return await ctx.runMutation(api.finish, { topic, token: state.token, ...result });
      }
      if (attempt < 8) await new Promise((resolve) => setTimeout(resolve, Math.min(800, 80 * 2 ** attempt)));
    }
  } catch {
    // Optional hints must never block or leak a provider error into a creator's match.
  }
  return [];
}
