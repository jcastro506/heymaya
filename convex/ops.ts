/** Operator surface. Fixed windows only. No creator lists, bodies, ids, trace
 * fragments, arbitrary labels, billing identities or unbounded fleet scans. */
import {v} from "convex/values";
import {internal} from "./_generated/api";
import {action, internalQuery, query} from "./_generated/server";
import {accumulator, bounds, budgetUsd, compactCost, type Observation} from "./core/opsReport";
import {readRecent} from "./core/timedJobs";
import {isOperator} from "./lib/operator";

const period = v.union(v.literal("today"), v.literal("yesterday"), v.literal("week"));
const MAX_PAGES = 300;
const VENDORS = new Set(["scrapecreators", "gemini", "google", "openrouter", "groq", "claw", "linq",
  "telegram", "zernio", "tavily", "stripe", "clerk", "convex"]);

export const status = query({
  args: {},
  handler: async ctx => {
    if (!await isOperator(ctx)) return null;
    const env = process.env.ENVIRONMENT_NAME ?? "local";
    const source = ["local", "dev", "development", "test", "staging", "production", "prod"].includes(env) ? env : "other";
    const breakers = (await ctx.db.query("vendorBreaker").take(100)).filter(row => VENDORS.has(row.vendor))
      .map(row => ({vendor: row.vendor, verdict: row.verdict, open: !!row.open}));
    const jobs = (await readRecent(ctx)).map(({job, runs, failed, p100ms}) => ({job, runs, failed, longestMs: p100ms}));
    return {source, breakers, jobs};
  },
});

type Page = {rows: Observation[]; cursor: string; done: boolean; mixed: boolean};

export const ledgerPage = internalQuery({
  args: {start: v.number(), end: v.number(), cursor: v.union(v.string(), v.null())},
  handler: async (ctx, {start, end, cursor}): Promise<Page> => {
    const env = process.env.ENVIRONMENT_NAME ?? "local";
    const page = await ctx.db.query("costEvents").withIndex("by_at", q => q.gte("at", start).lt("at", end))
      .paginate({numItems: 500, cursor, maximumBytesRead: 2_000_000});
    const rows = page.page.filter(e => e.environment === env);
    return {rows: rows.map(compactCost), cursor: page.continueCursor, done: page.isDone, mixed: page.page.length !== rows.length};
  },
});

type Summary = ReturnType<ReturnType<typeof accumulator>["result"]>;
export type Report = Summary & {start: number; end: number; excludedOtherEnvironments: boolean};

export const report = action({
  args: {period},
  handler: async (ctx, a): Promise<Report | null> => {
    if (!await isOperator(ctx)) return null;
    const {start, end, days} = bounds(a.period, Date.now());
    const costs = accumulator();
    let cursor: string | null = null, complete = false, excludedOtherEnvironments = false;
    for (let i = 0; i < MAX_PAGES; i++) {
      const page: Page = await ctx.runQuery(internal.ops.ledgerPage, {start, end, cursor});
      costs.add(page.rows);
      if (page.mixed) excludedOtherEnvironments = true;
      if (page.done) { complete = true; break; }
      if (cursor === page.cursor) break;
      cursor = page.cursor;
    }
    const daily = budgetUsd(process.env.MAYA_LEDGER_DAILY_USD);
    return {start, end, excludedOtherEnvironments, ...costs.result(complete, daily, days)};
  },
});
