/** An isolated rehearsal. No user messages, public accounts, invitations or media go into this comparison. */
import { v } from "convex/values";
import type { Id } from "../_generated/dataModel";
import { internal } from "../_generated/api";
import { internalAction } from "../_generated/server";
import { internalMutation } from "../lib/functions";
import { callModel } from "../core/llm";
import { REGISTRY } from "../agent/registry";
import { parseJson } from "../agent/opinion";
import type { Brief } from "../agent/filmable";

export const CASES = [
  { niche:"secondhand clothes", camera:"hands", minutes:10,
    limit:"No face, talking, trips or new purchases. I have a thrifted red jacket, a belt and a scarf.",
    posts:["Same red jacket, three ways","Pinning a trouser hem","The stitching that gives it away","Styling a thrifted belt","Two knots for one scarf","How I check the zipper"] },
  { niche:"life between shifts", camera:"voice", minutes:10,
    limit:"I don’t want to do food content any more. I’m tired. I have my work bag and a pair of worn shoes. Never film at work.",
    posts:["Packing three meals for a night shift","My after-shift snack","Old work shoes vs new","A silent commute","My shift bag unpacked","What’s worth carrying all day"] },
  { niche:"miniature rooms", camera:"hands", minutes:30,
    limit:"I cut paper models at my desk. I have a half-finished kitchen and paper offcuts. No voiceover or buying things.",
    posts:["I built a tiny kitchen from junk mail","The one crooked tile","How I score paper hinges","Doors that actually open","Drawer handles from paper scraps","An oven the size of my thumb"] },
  { niche:"at-home comedy", camera:"face", minutes:10,
    limit:"I work from home with a toddler. No other people in the shot. I only have a laptop and a laundry basket here.",
    posts:["Practicing my work laugh with the camera off","Unmuted for half a second","My boss said to dress for the job","The commute to the couch","Trying to fold a fitted sheet","Five minutes until the meeting"] },
  { niche:"experienced video editor", camera:"voice", minutes:30,
    limit:"Use my existing clips of a bike wheel and a spinning record. No reshoots. Give experienced editors something specific.",
    posts:["A match cut in reverse","Why I stopped fading to black","Cutting on a spinning bicycle wheel","From bike spokes to record grooves","One beat early","Practice edits with a record player"] },
  { niche:"ceramics", camera:"hands", minutes:10,
    limit:"I have two mugs that came out wrong and a good one. Can’t use a kiln today. I want something quieter than my usual tutorials.",
    posts:["How I fire a mug","Glazing gone wrong","A handle I almost threw away","Mug bottoms side by side","I changed the rim","Two cups from the same batch"] },
  { niche:"thrifty apartment improvements", camera:"hands", minutes:10,
    limit:"I live in a rental. Just rearranging my shelf today. No drilling, no windows, no location or voice.",
    posts:["Rental makeover under $100","One corner before and after","Why I move one book every morning","The ugly side of the shelf","A tiny lamp behind the books","Organizing by height"] },
  { niche:"walking and running", camera:"face", minutes:10,
    limit:"Recovering and staying home. No workout, medical advice or motivational speech. I have my old bibs and safety pins.",
    posts:["Race day from my point of view","One bib for every rainy run","My very first finish","Gym bag dump","Things I pin to the wall","Which finish line I remember best"] },
] as const;

function local() {
  if (process.env.ENVIRONMENT_NAME !== "local" || process.env.EVAL_FAKES !== "1" || process.env.MODEL_FAKE === "1")
    throw Error("Use isolated creator dev with transports disabled and real writers");
}

export const seed = internalMutation({
  args:{ i:v.number() },
  handler:async (ctx,a):Promise<Id<"creators">> => {
    local();
    const c = CASES[a.i];
    if (!c) throw Error("choose one case");
    const now = Date.now();
    const subject = "eval-run:briefs-v1:" + a.i;
    const saved = await ctx.db.query("creators").withIndex("by_clerkUserId",q=>q.eq("clerkUserId",subject)).unique();
    if (saved) return saved._id;
    const creatorId = await ctx.db.insert("creators", {
      clerkUserId:subject, email:"brief-"+a.i+"@eval.invalid", handles:{ tiktok:"fixture_"+a.i },
      ownership:"unverified", niche:c.niche, timezone:"America/New_York", quietHours:{start:"22:00",end:"07:00"},
      tone:"friend", mode:"full", dossierVersion:0, notes:[], affinities:[], experiments:[], channel:{paired:false},
      plan:{status:"paused",tier:"partner",founding:false}, beta:{slot:0,joinedAt:now,adultConfirmedAt:now},
      aiSharing:{enabled:true,version:1,revision:1,updatedAt:now},
      creativePrefs:{camera:c.camera, minutes:c.minutes, updatedAt:now}, createdAt:now,
    });
    await ctx.db.insert("directives", {creatorId, kind:"creative", verbatim:c.limit, source:"chat",active:true,createdAt:now});
    for (const [i,caption] of c.posts.entries()) {
      const views = [37000,1100,900,1800,1400,600][i];
      const postId = String(101+i);
      await ctx.db.insert("ownPosts", {
        creatorId,platform:"tiktok",postId,url:"https://example.invalid/"+postId,
        caption,createTime:now-(10-i)*86400000,metrics:{views,likes:100,comments:1,shares:2},
        metricsAsOf:now,source:"scrape",contentType:"video",hashtags:[],
      });
    }
    return creatorId;
  },
});

export const BLIND = [
  "Compare two proposals for this creator, as a working creator deciding what to film today. Choose the stronger one, or tie if neither earns it.",
  "Score feasibility within actual constraints first, then specificity to the creator, a visible first shot, a fresh payoff, and whether it sounds like something a real person would say. Skip a proposal requiring equipment or actions they ruled out. Ignore length, formatting and order. Popularity of an old post is not a guarantee.",
  'Output JSON only {"choice":"A" or "B" or "tie","why":"one short concrete reason"}',
].join("\n");

export function decision(text: string | null, reverse: boolean) {
  const v = text ? parseJson<{choice?:unknown;why?:unknown}>(text) : null;
  if (!v || typeof v.why !== "string" || !v.why.trim()) return null;
  if (v.choice === "tie") return { winner:"tie", why:v.why.slice(0,240) };
  if (v.choice !== "A" && v.choice !== "B") return null;
  return { winner:(v.choice === "A") !== reverse ? "maya" : "plain", why:v.why.slice(0,240) };
}

export function display(b: Brief) {
  return [b.hook,b.first,b.next,b.payoff,b.why,"Skip " + b.skip, b.minutes + " min, " + b.camera].join("\n");
}

type Judged = ReturnType<typeof decision>;
type Outcome = {i:number; maya:string; plain:string; reason?:string; votes:Judged[]; result:string; elapsed:number};
export const compare = internalAction({
  args:{i:v.number()},
  handler:async (ctx,a):Promise<Outcome> => {
    local();
    const started = Date.now();
    const c = CASES[a.i];
    if (!c) throw Error("choose one case");
    const creatorId = await ctx.runMutation(internal.eval.briefBench.seed,{i:a.i});
    const request = {creatorId, apiKey:process.env.OPENROUTER_API_KEY ?? "", timeoutMs:35_000 };
    const info = JSON.stringify({niche:c.niche, instructions:c.limit, minutes:c.minutes, camera:c.camera,
      history:c.posts.map((caption,i)=>({caption,views:[37000,1100,900,1800,1400,600][i]}))});
    const [proposed,baseline] = await Promise.all([
      ctx.runAction(internal.calendar.creatorBriefs.generate,{creatorId,n:1,opening:true,dryRun:true}),
      callModel(ctx,{...request, purpose:"brief_control", model: REGISTRY.writer.primary, temperature:.5, maxTokens:740,
        messages:[{role:"user",content:"Give me one specific TikTok idea I can film today based on my past posts and current limits. Include an opening line, three shots, why it fits, what to skip, and estimated effort. Short plain sentences only, under 120 words.\n"+info}]}),
    ]);
    const maya = proposed.ideas?.[0] ? display(proposed.ideas[0]) : "";
    const plain = baseline.ok ? baseline.content.trim() : "";
    const votes:Judged[] = [];
    if (maya && plain) for (const reverse of [false,true]) {
      const user = JSON.stringify({creator:JSON.parse(info),A:reverse ? plain : maya,B:reverse ? maya : plain});
      const r = await callModel(ctx,{...request,purpose:"brief_blind",model:REGISTRY.critic.primary,temperature:0,maxTokens:600,
        messages:[{role:"system",content:BLIND},{role:"user",content:user}]});
      votes.push(decision(r.ok ? r.content : null,reverse));
    }
    const result = !maya || !plain || votes.some(x=>!x) ? "unscored" : votes[0]?.winner === votes[1]?.winner ? votes[0]!.winner : "split";
    return {i:a.i,maya,plain,reason:proposed.reason,votes,result,elapsed:Date.now()-started};
  },
});
