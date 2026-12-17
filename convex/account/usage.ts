/** Optional 35-day pilot study. Only the authenticated creator can enroll,
 * correct or clear their answers. No public event ingestion endpoint. */
import {v} from "convex/values";
import {internal} from "../_generated/api";
import {query} from "../_generated/server";
import {internalMutation, mutation} from "../lib/functions";
import {creatorForIdentity} from "../core/identity";
import {active, DAY_MS, pilot, observe, pride, STUDY_DAYS, usageFor, usefulness, VERSION} from "../lib/usage";

export const settings = query({
  args: {},
  handler: async ctx => {
    const c = await creatorForIdentity(ctx);
    if (!pilot(c)) return null;
    const now = Date.now(), grant = c.usageConsent;
    const row = active(c, now) ? await usageFor(ctx.db, c._id) : null;
    const enabled = !!row && row.revision === grant?.revision && row.expiresAt > now;
    return {owner:c._id, revision:grant?.revision ?? 0, version:VERSION, enabled,
      hasPost:enabled && row.days.some(d=>d.flags.includes("posted")),
      until:enabled ? row.expiresAt : null, useful:enabled ? row.useful ?? null : null,
      feeling:enabled ? row.feeling ?? null : null};
  },
});

const lease = {owner:v.id("creators"), revision:v.number(), version:v.number()};
export const choose = mutation({
  args: {...lease,enabled:v.boolean()},
  handler: async (ctx,a):Promise<boolean> => {
    const c = await creatorForIdentity(ctx);
    if (!c || c._id !== a.owner || (c.usageConsent?.revision ?? 0) !== a.revision) return false;
    if (a.enabled && (!pilot(c) || a.version !== VERSION)) return false;
    const now = Date.now();
    const previous = await usageFor(ctx.db,c._id);
    if (a.enabled && active(c,now) && previous?.revision === a.revision) return true;
    if (previous) await ctx.db.delete(previous._id);
    if (!a.enabled && !c.usageConsent?.enabled) return true;
    const revision = (c.usageConsent?.revision ?? 0) + 1;
    await ctx.db.patch(c._id,{usageConsent:{revision,version:VERSION,enabled:a.enabled,changedAt:now}});
    if (a.enabled) {
      const expiresAt = now + STUDY_DAYS * DAY_MS;
      const id = await ctx.db.insert("pilotUsage",{creatorId:c._id,revision,version:VERSION,since:now,expiresAt,
        alreadyPaired:c.channel.paired, days:[]});
      await ctx.scheduler.runAt(expiresAt,internal.account.usage.expire,{id});
    }
    return true;
  },
});

export const feedback = mutation({
  args: {...lease, useful:v.optional(v.union(usefulness,v.literal("clear"))), feeling:v.optional(v.union(pride,v.literal("clear")))},
  handler: async (ctx,a):Promise<boolean> => {
    const c = await creatorForIdentity(ctx);
    if (!c || c._id !== a.owner || a.version !== VERSION || !active(c,Date.now()) ||
        c.usageConsent?.revision !== a.revision || (a.useful === undefined && a.feeling === undefined)) return false;
    const row = await usageFor(ctx.db,c._id);
    if (!row || row.revision !== a.revision || row.expiresAt <= Date.now()) return false;
    if (a.feeling && a.feeling !== "clear" && !row.days.some(d=>d.flags.includes("posted"))) return false;
    await ctx.db.patch(row._id,{
      ...(a.useful !== undefined ? {useful:a.useful === "clear" ? undefined : a.useful} : {}),
      ...(a.feeling !== undefined ? {feeling:a.feeling === "clear" ? undefined : a.feeling} : {}),
    });
    return true;
  },
});

export const expire = internalMutation({
  args:{id:v.id("pilotUsage")},
  handler:async (ctx,{id}) => {
    const row = await ctx.db.get(id);
    if (!row || row.expiresAt > Date.now()) return;
    await ctx.db.delete(id);
    const c = await ctx.db.get(row.creatorId);
    if (c?.usageConsent?.revision === row.revision) {
      await ctx.db.patch(row.creatorId,{usageConsent:{...c.usageConsent,enabled:false,revision:row.revision+1}});
    }
  },
});

// A detail view is distinguishable from a card scrolled past. The idea
// identifier is checked for ownership and discarded before aggregation.
export const briefOpened = mutation({
  args:{...lease,idea:v.id("ideas")},
  handler:async (ctx,a):Promise<boolean> => {
    const c = await creatorForIdentity(ctx);
    if (!c || c._id !== a.owner || a.version !== VERSION || !active(c,Date.now()) ||
        c.usageConsent?.revision !== a.revision) return false;
    const idea = await ctx.db.get(a.idea);
    if (idea?.creatorId !== c._id || !idea.version?.hook) return false;
    await observe(ctx.db,c._id,["briefOpened"]);
    return true;
  },
});
