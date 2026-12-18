/** Operator surface. Fixed windows only. No creator lists, bodies, ids, trace
 * fragments, arbitrary labels, billing identities or unbounded fleet scans. */
import {v} from "convex/values";
import {internal} from "./_generated/api";
import {action, internalQuery, query, type ActionCtx, type QueryCtx} from "./_generated/server";
import {internalMutation} from "./lib/functions";
import {listPhoneNumbers, resolveLinqIdentity, safeReasons, type LineReason} from "./integrations/linq/client";
import {accumulator, bounds, budgetUsd, compactCost, type Observation} from "./core/opsReport";
import {readRecent} from "./core/timedJobs";
import {isOperator} from "./lib/operator";

import type {Doc} from "./_generated/dataModel";
import {currentStudy, DAY_MS, marks, measured, type Mark, VERSION} from "./lib/usage";
import {MIN_GROUP} from "./core/opsReport";
import {CAPACITY} from "./onboarding/access";

const period = v.union(v.literal("today"), v.literal("yesterday"), v.literal("week"));
const MAX_PAGES = 300;
const VENDORS = new Set(["scrapecreators", "gemini", "google", "openrouter", "groq", "claw", "linq",
  "telegram", "zernio", "tavily", "stripe", "clerk", "convex"]);

// Messages readiness is independent of request failures. One operator check
// covers the whole deployment. Loading /ops or opening the app never calls Linq.
const CHECK_KEY = "ops:linq:refresh";
const CHECK_TTL = 15 * 60_000;
const RETRY_TTL = 60_000;
const apiBase = "https://api.linqapp.com/api/partner";
const lines = () => {
  const all = [...new Set((process.env.LINQ_LINE_NUMBER ?? "").split(",").map(v=>v.trim()))];
  const id = resolveLinqIdentity();
  return id?.baseUrl === apiBase && all.length <= 50 && all.every(x=>/^\+[1-9]\d{7,14}$/.test(x)) ? all : [];
};
const readSync = (ctx: Pick<QueryCtx,"db">, key: string) =>
  ctx.db.query("syncState").withIndex("by_key", q=>q.eq("key",key)).unique();

type PhoneLevel = "unconfigured" | "unknown" | "limited" | "attention" | "watch" | "healthy";
export type PhoneStatus = {level:PhoneLevel; observedAt:number|null; reasons:LineReason[]; failed:boolean};
async function readPhone(ctx: QueryCtx): Promise<PhoneStatus> {
  const numbers = lines();
  if (!numbers.length) return {level:"unconfigured",observedAt:null,reasons:[],failed:false};
  const poll = await readSync(ctx,CHECK_KEY);
  const rows = await Promise.all(numbers.map(n=>readSync(ctx,"linq:line:"+n)));
  const flags = new Set<PhoneLevel>();
  const reasons = new Set<LineReason>();
  for (const row of rows) {
    if (!row) { flags.add("unknown"); continue; }
    try {
      const data = JSON.parse(row.value);
      if (data.status==="FLAGGED" || data.reputation==="CRITICAL") flags.add("limited");
      else if (data.reputation==="AT_RISK") flags.add("attention");
      else if (data.status!=="ACTIVE" || data.reputation!=="HEALTHY") flags.add("unknown");
      else if (data.watch===true) flags.add("watch");
      for (const reason of safeReasons(data.reasons)) reasons.add(reason);
    } catch { flags.add("unknown"); }
  }
  const failed = poll?.value==="failed";
  if (failed) flags.add("unknown");
  const level = (["limited","attention","unknown","watch"] as const).find(v=>flags.has(v)) ?? "healthy";
  const oldest = Math.min(...rows.map(r=>r?.updatedAt ?? 0));
  return {level,observedAt:oldest||null,reasons:[...reasons],failed};
}

export const claimPhone = internalMutation({
  args: {},
  handler: async (ctx):Promise<number|null> => {
    const now = Date.now();
    const row = await readSync(ctx,CHECK_KEY);
    if (row && now-row.updatedAt < (row.value==="ok" ? CHECK_TTL : RETRY_TTL)) return null;
    const data = {key:CHECK_KEY, value:"checking", updatedAt:now};
    if (row) await ctx.db.patch(row._id,data);
    else await ctx.db.insert("syncState",data);
    return now;
  },
});

export const finishPhone = internalMutation({
  args: { started:v.number(), results:v.array(v.object({
    number:v.string(), status:v.union(v.literal("ACTIVE"),v.literal("FLAGGED")),
    reputation:v.union(v.literal("HEALTHY"),v.literal("AT_RISK"),v.literal("CRITICAL")),
    watch:v.boolean(), reasons:v.array(v.string()),
  })) },
  handler: async (ctx,{started,results}):Promise<boolean> => {
    const poll = await readSync(ctx,CHECK_KEY);
    if (poll?.value!=="checking" || poll.updatedAt!==started) return false;
    const configured = lines();
    const complete = configured.length>0 && results.length===configured.length &&
      configured.every(n=>results.some(r=>r.number===n));
    for (const {number,status,reputation,watch,reasons} of results) {
      if (!configured.includes(number)) continue;
      const key = "linq:line:"+number;
      const row = await readSync(ctx,key);
      // A webhook delivered during this check has priority over the older directory snapshot.
      if (row && row.updatedAt>=started) continue;
      const value = JSON.stringify({status,reputation,watch,reasons:safeReasons(reasons)});
      if (row) await ctx.db.patch(row._id,{value,updatedAt:started});
      else await ctx.db.insert("syncState",{key,value,updatedAt:started});
    }
    await ctx.db.patch(poll._id,{value:complete?"ok":"failed",updatedAt:Date.now()});
    return complete;
  },
});

type PhoneCheck = "updated"|"cached"|"unavailable"|null;
export const checkPhone = action({
  args: {},
  handler: async (ctx):Promise<PhoneCheck> => {
    if (!await isOperator(ctx)) return null;
    const identity = resolveLinqIdentity(), configured = lines();
    if (!identity || !configured.length || identity.baseUrl!==apiBase) return "unavailable";
    const started:number|null = await ctx.runMutation(internal.ops.claimPhone,{});
    if (started===null) return "cached";
    const result = await listPhoneNumbers(identity,(url,options)=>fetch(url,{...options,redirect:"error",
      signal:AbortSignal.timeout(8_000)})).catch(()=>null);
    const results = result?.ok ? configured.flatMap(number=>{
      const found = result.lines.filter(line=>line.phoneNumber===number);
      if (found.length!==1) return [];
      const {status,reputation,watch,reasons} = found[0];
      if ((status!=="ACTIVE" && status!=="FLAGGED") ||
          (reputation!=="HEALTHY" && reputation!=="CRITICAL" && reputation!=="AT_RISK")) return [];
      return [{number,status,reputation,watch,reasons} as const];
    }) : [];
    return await ctx.runMutation(internal.ops.finishPhone,{started,results}) ? "updated" : "unavailable";
  },
});

export const status = query({
  args: {},
  handler: async ctx => {
    if (!await isOperator(ctx)) return null;
    const env = process.env.ENVIRONMENT_NAME ?? "local";
    const source = ["local", "dev", "development", "test", "staging", "production", "prod"].includes(env) ? env : "other";
    const breakers = (await ctx.db.query("vendorBreaker").take(100)).filter(row => VENDORS.has(row.vendor))
      .map(row => ({vendor: row.vendor, verdict: row.verdict, open: !!row.open}));
    const jobs = (await readRecent(ctx)).map(({job, runs, failed, p100ms}) => ({job, runs, failed, longestMs: p100ms}));
    return {source, breakers, jobs, phone:await readPhone(ctx)};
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
type Discovery = {successful:number; cached:number; upstream:number; subscriptions:number};
export type Report = Summary & {start: number; end: number; excludedOtherEnvironments: boolean; discovery:Discovery|null};

// Operational reads only. No source names, membership, creator-scoped requests
// or per-job splits. Refuse a partial scan instead of extrapolating a hit rate.
async function weeklyDiscovery(ctx:ActionCtx, since:number, until:number):Promise<Discovery|null> {
  if (["spec","recorded"].includes(process.env.SCRAPE_FIXTURES ?? "")) return null;
  let cursor:string|undefined;
  const total = {successful:0,cached:0,upstream:0,subscriptions:0};
  for (let i=0;i<4;i++) {
    const page = await ctx.runQuery(internal.scout.discovery.countsPage,{since,until,cursor});
    for (const c of [page.counts.sampler,page.counts.sweep]) {
      if (c.successful > c.requested || c.successful > c.subscriptions || c.successful !== c.cached+c.upstream) return null;
      total.successful += c.successful;
      total.cached += c.cached;
      total.upstream += c.upstream;
      total.subscriptions += c.subscriptions;
    }
    if (!page.next) {
      if (!Object.values(total).every(Number.isSafeInteger) || total.successful < 2*MIN_GROUP) return null;
      const cells = [total.cached,total.upstream,total.subscriptions-total.successful];
      return cells.some(n => n !== 0 && n < MIN_GROUP) ? null : total;
    }
    if (cursor === page.next) break;
    cursor = page.next;
  }
  return null;
}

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
    // Discovery records belong to this deployment and have no environment
    // column. A mixed ledger cannot establish a clean comparison.
    const discovery = a.period === "week" && !excludedOtherEnvironments && complete ?
      await weeklyDiscovery(ctx,start,end).catch(()=>null) : null;
    return {start, end, excludedOtherEnvironments, discovery, ...costs.result(complete, daily, days)};
  },
});

type Sample = Doc<"pilotUsage">;

function maskedCount(total:number, n:number): number|null {
  return n >= MIN_GROUP && total-n >= MIN_GROUP ? n : null;
}

function smallRemainder(total:number|null, part:number|null) {
  return total !== null && part !== null && total !== part && total-part < MIN_GROUP;
}

// Publish a partition only if every non-empty cell has enough people.
// In particular, exposing the number answering must not reveal a small
// number who declined or have not visited the setting.
function partition<K extends string>(cells:Record<K,number>) {
  return (Object.values(cells) as number[]).every(n => n === 0 || n >= MIN_GROUP) ? cells : null;
}

// Day numbers are relative to the current opt-in. Do not try to order
// events on one day, join projects, or measure time before the grant.
function timing(firstDays:number[], horizon:7|28) {
  return partition({
    firstDay:firstDays.filter(d=>d===0).length,
    restOfWeek:firstDays.filter(d=>d>0 && d<7).length,
    afterwards:firstDays.filter(d=>d>=7 && d<horizon).length,
  });
}

function milestone(days:Sample["days"][], mark:Mark, count:number|null, horizon:7|28) {
  if (count === null) return null;
  const first = days.map(list=>Math.min(...list.filter(d=>d.flags.includes(mark)).map(d=>d.day)));
  return {observed:count, noEvidence:days.length-count, timing:timing(first,horizon)};
}

const creatorWork = new Set<Mark>(["started","projectCreated","filmed","markedFilmed","editing","ready","sharedDraft","posted"]);

// Compare the same volunteers in the first and fourth weeks of one grant.
// Receiving an edit guide counts toward repeat work but cannot establish a return.
function workRetention(workDays:number[][], repeat:number|null, milestones:ReturnType<typeof timing>[]) {
  const active = workDays.filter(days => days.some(day => day < 7));
  const firstWeek = maskedCount(workDays.length, active.length);
  if (firstWeek === null) return null;
  const returned = maskedCount(firstWeek, active.filter(days => days.some(day => day >= 21 && day < 28)).length);
  if (returned === null) return null;
  // Published first-week milestones are subsets of the denominator. Every
  // return is also repeat work. Withhold both figures for a small remainder.
  if (smallRemainder(repeat,returned)) return null;
  if (milestones.some(t => t && smallRemainder(firstWeek,t.firstDay+t.restOfWeek))) return null;
  return {firstWeek, returned};
}

function sliceOf(rows:Sample[], horizon:7|28) {
  if (rows.length < 2*MIN_GROUP) return null;
  const observations = rows.map(r => r.days.filter(d => Number.isInteger(d.day) && d.day >= 0 && d.day < horizon));
  const counts = Object.fromEntries(marks.map(mark => [mark, maskedCount(rows.length,
    observations.filter(days => days.some(d => d.flags.includes(mark))).length)])) as Record<Mark,number|null>;
  // Project milestones are nested. Publishing both a narrow mark and
  // its parent can identify a handful of people who only have the latter.
  function protect(parent:Mark, children:Mark[]) {
    const total = counts[parent];
    if (total === null) return;
    for (const child of children) if (smallRemainder(total,counts[child])) counts[child] = null;
  }
  protect("started",["projectCreated","filmed","markedFilmed","editing","ready"]);
  protect("filmed",["markedFilmed","editing","ready"]);
  protect("messageIn",["sharedDraft"]);
  protect("messageDelivered",["suggestion","recovered"]);
  // Linked posts are necessarily a subset of reports. Hide this cell when
  // subtraction from the published total would reveal a small complement.
  if (counts.posted === null || counts.linkedPost === null ||
      maskedCount(counts.posted,counts.linkedPost) === null) counts.linkedPost = null;
  const posts = observations.map(days => [...new Set(days.filter(d => d.flags.includes("posted")).map(d => d.day))]);
  const postDays = posts.map(days => Math.min(...days));
  const workDays = observations.map(days => days.filter(d => d.flags.some(m => creatorWork.has(m))).map(d => d.day));
  const repeat = maskedCount(rows.length, observations.filter((days,i) => new Set([
    ...workDays[i], ...days.filter(d => d.flags.includes("editGuide")).map(d => d.day),
  ]).size >= 2).length);
  // Only people who joined unpaired could have a first pairing in this
  // window. A later re-pair cannot count as a new onboarding success.
  const hasPair = (days:Sample["days"]) => days.some(d=>d.flags.includes("paired"));
  const eligible = observations.filter((_,i)=>!rows[i].alreadyPaired);
  const alreadyPaired = rows.length-eligible.length;
  const newlyPaired = eligible.filter(hasPair).length;
  const noPairing = eligible.length-newlyPaired;
  const pairedAgain = observations.filter((days,i)=>rows[i].alreadyPaired && hasPair(days)).length;
  const entry = partition({alreadyPaired,unpaired:eligible.length});
  const pairing = entry && partition({newlyPaired,noPairing});
  if (!pairing || !partition({pairedAgain,remaining:alreadyPaired-pairedAgain})) counts.paired = null;
  const draftThenPosted = observations.filter((days,i) => days.some(d => d.flags.includes("sharedDraft") &&
    posts[i].some(day => day >= d.day))).length;
  // Pride is voluntary and explicitly about the first video reported as
  // posted since joining. It cannot verify a publish or corroborate a post.
  const publishers = rows.filter((_,i) => posts[i].length > 0);
  const answered = (value: Sample["feeling"]) => publishers.filter(r => r.feeling === value).length;
  const reporting = counts.posted !== null && publishers.length >= 2*MIN_GROUP;
  const firstPost = reporting ? timing(postDays,horizon) : null;
  const projectCreated = milestone(observations,"projectCreated",counts.projectCreated,horizon);
  const markedFilmed = milestone(observations,"markedFilmed",counts.markedFilmed,horizon);
  const repeatPost = reporting ? maskedCount(publishers.length,posts.filter(p => p.length > 1).length) : null;
  return {
    horizon, participants:rows.length, counts,
    repeat,
    retention:horizon===28 ? workRetention(workDays,repeat,[firstPost,projectCreated?.timing ?? null,markedFilmed?.timing ?? null]) : null,
    appOnly:pairing ? maskedCount(rows.length,noPairing) : null,
    onboarding:{
      entry,
      pairing:milestone(eligible,"paired",pairing ? maskedCount(eligible.length,newlyPaired) : null,horizon),
      projectCreated, markedFilmed,
    },
    repeatPost:smallRemainder(repeat,repeatPost) ? null : repeatPost,
    draftThenPosted:reporting && counts.sharedDraft !== null && maskedCount(counts.sharedDraft,draftThenPosted) !== null ?
      maskedCount(publishers.length,draftThenPosted) : null,
    firstPost,
    feeling:reporting ? partition({proud:answered("proud"),unsure:answered("unsure"),no:answered("no"),missing:answered(undefined)}) : null,
  };
}

/** Distinct observation periods. Never project a person's last event,
 * identity, age, or pairing time. No joining with the cost ledger. */
export function pilotSummary(rows:Sample[], admitted:number, now:number) {
  const volunteers = rows.filter(r => measured(r,now));
  const hidden = {version:VERSION,admitted:admitted >= MIN_GROUP ? admitted : null,
    volunteers:null, groups:null, week:null, month:null, usefulness:null};
  if (volunteers.length < 2*MIN_GROUP || volunteers.length > admitted ||
    (volunteers.length !== admitted && admitted-volunteers.length < MIN_GROUP)) return hidden;
  const week:Sample[] = [], month:Sample[] = [];
  let early = 0;
  for (const row of volunteers) {
    if (now-row.since < 7*DAY_MS) early++;
    else if (now-row.since < 28*DAY_MS) week.push(row);
    else month.push(row);
  }
  const groups = partition({immature:early, week:week.length, month:month.length});
  const useful = (value: Sample["useful"]) => volunteers.filter(r=>r.useful===value).length;
  return {
    version:VERSION, admitted, volunteers:volunteers.length, groups,
    week:groups ? sliceOf(week,7) : null,
    month:groups ? sliceOf(month,28) : null,
    usefulness:partition({helpful:useful("helpful"),off:useful("off"),missing:useful(undefined)}),
  };
}

export type PilotReport = ReturnType<typeof pilotSummary>;
export const pilot = query({
  args:{},
  handler: async ctx => {
    if (!await isOperator(ctx)) return null;
    const now = Date.now();
    const admissions = await ctx.db.query("betaInvites").withIndex("by_slot",q => q.gt("slot",0).lte("slot",CAPACITY)).take(CAPACITY+1);
    const rows = await ctx.db.query("pilotUsage").withIndex("by_expiry",q => q.gt("expiresAt",now)).take(CAPACITY+1);
    if (rows.length > CAPACITY || admissions.length > CAPACITY || new Set(rows.map(r=>r.creatorId)).size !== rows.length ||
        new Set(admissions.map(i=>i.slot)).size !== admissions.length)
      throw new Error("Check the study inventory before reporting.");
    const redeemed = new Map(admissions.filter(i=>Number.isInteger(i.slot) && i.redeemedAt !== undefined &&
        i.redeemedAt > 0 && i.redeemedAt <= now && i.revokedAt === undefined)
      .map(i=>[i.slot,i.redeemedAt]));
    // Check authorization again at read time. The creator record is used
    // only for the current grant and seat, never to reconstruct activity.
    const occupied = new Set<number>();
    const volunteers:Sample[] = [];
    for (const row of rows) {
      if (!measured(row,now)) continue;
      const c = await ctx.db.get(row.creatorId);
      if (!currentStudy(c,row,now) || !c?.beta || redeemed.get(c.beta.slot) !== c.beta.joinedAt) continue;
      if (occupied.has(c.beta.slot)) throw new Error("Check the study inventory before reporting.");
      occupied.add(c.beta.slot);
      volunteers.push(row);
    }
    return pilotSummary(volunteers,redeemed.size,now);
  },
});
