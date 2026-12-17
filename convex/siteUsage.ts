/**
 * Opt-in website counts. No creator, browser ID, route, referrer, IP or query.
 * The app and operator pages never load the control. The only data retained
 * are weekly totals and short replay protection for requests from Next.
 */
import { v } from "convex/values";
import { internal } from "./_generated/api";
import { internalQuery } from "./_generated/server";
import { internalMutation, mutation } from "./lib/functions";
import { SITE_EVENTS, type SiteEvent } from "../lib/siteEvents";
import { signature, siteKey } from "../lib/siteProof";

const MINUTE = 60_000;
const WEEK = 7 * 86_400_000;
const monday = (time: number) => Math.floor((time + 3 * 86_400_000) / WEEK) * WEEK - 3 * 86_400_000;
const prefix = "site-usage:v1:";
const weekKey = (time: number) => prefix + monday(time);
const minuteKey = (minute: number) => prefix + "retry:" + minute;
type Counts = Record<SiteEvent, number>;

function equalProof(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export const count = mutation({
  args: {
    event: v.union(v.literal("visit"), v.literal("try_edit"), v.literal("access"), v.literal("install")),
    minute: v.number(),
    slot: v.number(),
    proof: v.string(),
  },
  returns: v.boolean(),
  handler: async (ctx, a): Promise<boolean> => {
    const secret = process.env.MAYA_SITE_METRICS_KEY;
    const environment = process.env.ENVIRONMENT_NAME;
    const now = Math.floor(Date.now() / MINUTE);
    if (
      !siteKey(secret) ||
      !environment ||
      !["production", "staging", "local"].includes(environment) ||
      !Number.isInteger(a.minute) ||
      a.minute > now ||
      a.minute < now - 1 ||
      !Number.isInteger(a.slot) ||
      a.slot < 0 ||
      a.slot >= 8192 ||
      a.proof.length !== 64 ||
      !equalProof(a.proof, await signature(secret, environment, a))
    )
      return false;

    // One bit per random slot, shared by all events. Forget the bitset after
    // two minutes. Duplicate signed requests are safe. Rare collisions lose
    // one count, appropriate for anonymous directional totals.
    const find = (key: string) =>
      ctx.db
        .query("syncState")
        .withIndex("by_key", (q) => q.eq("key", key))
        .unique();
    const key = weekKey(a.minute * MINUTE);
    const retryKey = minuteKey(a.minute);
    const [row, retry] = await Promise.all([find(key), find(retryKey)]);
    const seen = retry ? Uint8Array.from(atob(retry.value), (c) => c.charCodeAt(0)) : new Uint8Array(1024);
    const index = a.slot >> 3,
      bit = 1 << (a.slot & 7);
    if (seen[index] & bit) return true;
    seen[index] |= bit;
    const bits = btoa(String.fromCharCode(...seen));
    if (retry) await ctx.db.patch(retry._id, { value: bits });
    else {
      await ctx.db.insert("syncState", { key: retryKey, value: bits, updatedAt: a.minute * MINUTE });
      await ctx.scheduler.runAt((a.minute + 2) * MINUTE, internal.siteUsage.expire, { minute: a.minute });
    }
    const week = monday(a.minute * MINUTE);
    const counts: Counts = row ? JSON.parse(row.value) : { visit: 0, try_edit: 0, access: 0, install: 0 };
    counts[a.event]++;
    const value = JSON.stringify(counts);
    if (row) await ctx.db.patch(row._id, { value });
    else {
      await ctx.db.insert("syncState", { key, value, updatedAt: week });
      await ctx.scheduler.runAt(week + 5 * WEEK, internal.siteUsage.expire, { week });
    }
    return true;
  },
});

export const expire = internalMutation({
  args: { minute: v.optional(v.number()), week: v.optional(v.number()) },
  handler: async (ctx, a) => {
    const now = Date.now();
    const key =
      a.week !== undefined && a.week === monday(a.week) && now >= a.week + 5 * WEEK
        ? weekKey(a.week)
        : a.minute !== undefined && now >= (a.minute + 2) * MINUTE
          ? minuteKey(a.minute)
          : null;
    if (!key) return;
    const row = await ctx.db
      .query("syncState")
      .withIndex("by_key", (q) => q.eq("key", key))
      .unique();
    if (row) await ctx.db.delete(row._id);
  },
});

/** No arbitrary filters or partial weeks. Suppress below five actions.
 * These counts cannot establish how many people signed up or installed. */
export const report = internalQuery({
  args: {},
  handler: async (ctx) => {
    const start = monday(Date.now());
    return Promise.all(
      [1, 2, 3, 4].map(async (offset) => {
        const week = start - offset * WEEK;
        const row = await ctx.db
          .query("syncState")
          .withIndex("by_key", (q) => q.eq("key", weekKey(week)))
          .unique();
        const counts: Counts | null = row ? JSON.parse(row.value) : null;
        return {
          weekOf: new Date(week).toISOString().slice(0, 10),
          actions: Object.fromEntries(SITE_EVENTS.map((e) => [e, counts && counts[e] >= 5 ? counts[e] : null])),
        };
      }),
    );
  },
});
