/** Synthetic contracts matching the analytics delta SDK and account-health payloads.
 * No customer records, tokens or live network access. */
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { modules } from "../../../tests/_modules";
import { seedCreator } from "../../../tests/lib/creatorRow";
import { api, internal } from "../../_generated/api";
import schema from "../../schema";
import { listAccounts, normalizeAccount, zernioClient } from "../../integrations/zernio";
import { withHealth } from "../zernio";
import { accountRow, normalizeConnected, retainedAtThree } from "../analytics";
import { freshConnected, STALE_AFTER_MS } from "../numbers";

const sync = internal.connections.sync;
const social = internal.connections.zernio;
const key = "zernio:analytics:delta";
const DAY = 86_400_000;
const postId = "7222222222222222222";
const profileId = "profile_first";
const accountId = "account_first";
const platform = "tiktok" as const;
const username = "tt_first";
const url = "https://www.tiktok.com/@tt_first/video/" + postId;
const account = { platform, username, accountId, canFetchAnalytics:true, needsReconnect:false };
const metrics = {views:345, likes:12, comments:0, shares:2, reach:0, completionRate:0.41, retentionCurve:{"0":1,"3":0.74}};
const iso = (delta=0) => new Date(Date.now() + delta).toISOString();
const item = (over:Record<string,unknown>={}) => ({
  platform, profileId, accountId, postId:"external", platformPostId:postId,
  publishedAt:iso(-10*DAY), syncedAt:iso(-5_000), isDeleted:false, metrics, ...over,
});
const page = (data:unknown[],nextCursor="next",hasMore=false) => ({data,nextCursor,hasMore});
const response = (data:unknown, status=200) => new Response(JSON.stringify(data),{status});

beforeEach(() => {
  vi.stubEnv("ZERNIO_API_KEY","synthetic_test_key");
  vi.stubEnv("ZERNIO_BASE_URL","https://provider.invalid");
  vi.stubGlobal("fetch", vi.fn(async () => response({},403)));
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

async function world() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async ctx => {
    const now = Date.now();
    const first = await seedCreator(ctx,"first",{ownership:"verified", beta:{slot:1,joinedAt:now,adultConfirmedAt:now},
      plan:{status:"active",tier:"partner",founding:false}, dossier:{lane:"outdated"}});
    const second = await seedCreator(ctx,"second");
    const grant = await ctx.db.insert("connections",{
      creatorId:first,provider:"zernio",status:"connected",updatedAt:now,zernioProfileId:profileId,
      zernioAccountId:accountId,zernioGeneration:10,zernioAccounts:[account],historyRequestedAt:now,
    });
    const publicPost = {platform,postId,url,createTime:now - 10 * DAY,contentType:"video" as const,
      caption:"First video", hashtags:[],metrics:{views:111,likes:3,comments:0,shares:0},metricsAsOf:now - DAY,source:"scrape" as const};
    const id = await ctx.db.insert("ownPosts",{...publicPost,creatorId:first});
    const otherId = await ctx.db.insert("ownPosts",{...publicPost,creatorId:second,url:url.replace(username,"tt_second")});
    return {first,second,grant,id,otherId};
  });
  const scope = {creatorId:ids.first,accountId,generation:10};
  await t.mutation(sync.setCursor,{key,value:"first-cursor"});
  const delta = async (data:unknown[]) => {
    vi.stubGlobal("fetch",vi.fn(async () => response(page(data))));
    return t.action(sync.delta,{});
  };
  return { t, ...ids, scope, delta,
    owner:t.withIdentity({subject:"u_first"}), outsider:t.withIdentity({subject:"u_second"}),
    post:()=>t.run(ctx=>ctx.db.get(ids.id)),
    cursor:()=>t.query(sync.cursor,{key}),
  };
}

describe("SDK feed to private app and Messages", () => {
  it("honors cursor order across regressing syncedAt times, preserving public numbers and real zeroes",async()=>{
    const w = await world();
    const later = item({syncedAt:iso(-10_000),metrics:{...metrics,views:987,retentionCurve:{"3":0}}});
    const fetch = vi.fn(async(input:string) => new URL(input).searchParams.get("cursor") === "first-cursor"
      ? response(page([item()],"opaque /=+?",true)) : response(page([later],"tail")));
    vi.stubGlobal("fetch",fetch);
    expect(await w.t.action(sync.delta,{})).toEqual({pages:2,rows:2,written:2,skipped:0});
    expect(new URL(fetch.mock.calls[1][0]).searchParams.get("cursor")).toBe("opaque /=+?");
    expect(await w.cursor()).toBe("tail");
    expect(await w.post()).toMatchObject({source:"scrape",metrics:{views:111},
      connected:{accountId,views:987,comments:0,reach:null,retentionAt3s:0,completionRate:0.41}});
    const view = await w.owner.query(api.ui.post,{id:w.id});
    expect(view).toMatchObject({publicCounts:{views:111},connected:{views:987,retentionAt3s:0},
      headline:{value:987,basis:"connected"}});
    const text = await w.t.query(internal.connections.numbers.forPost,{ownPostId:w.id});
    expect(text?.lines.join(" ")).toContain("0% were still watching at 3 seconds");
    expect(await w.outsider.query(api.ui.post,{id:w.id})).toBeNull();
    expect((await w.t.run(ctx=>ctx.db.get(w.otherId)))?.connected).toBeUndefined();
  });

  it("rejects a foreign profile, another handle, malformed ID, bad delete signal or future observation",async()=>{
    const w = await world();
    const bad = [
      item({profileId:"another",isDeleted:true}), item({profileId:null}), item({platform:"instagram"}),
      item({accountId:"another"}), item({isDeleted:"true"}), item({platformPostId:42}),
      item({syncedAt:iso(DAY)}), item({platformPostUrl:url.replace("tt_first","other")}),
      item({platformPostUrl:"https://wrong.invalid/@tt_first/video/"+postId}), item({metrics:[metrics]}),
    ];
    expect(await w.delta(bad)).toMatchObject({written:0,skipped:bad.length});
    expect((await w.post())?.connected).toBeUndefined();
    expect(await w.t.query(sync.accountOwner,{accountId})).toMatchObject(w.scope);
  });

  it("uses one rescan per account when a new delta lacks the permalink and media type",async()=>{
    const w = await world();
    const r=await w.delta([item({platformPostId:"101"}),item({platformPostId:"102"})]);
    expect(r).toMatchObject({written:0,skipped:2});
    const jobs = await w.t.run(ctx=>ctx.db.system.query("_scheduled_functions").collect());
    expect(jobs.filter(j=>j.name.endsWith("sync:bootstrap"))).toHaveLength(1);
    expect((await w.t.run(ctx=>ctx.db.query("ownPosts").collect()))).toHaveLength(2);
  });

  it("deletes only this account's imports, retracts derived evidence and blocks late writers",async()=>{
    const w = await world();
    const now = Date.now();
    await w.t.run(async ctx=>{
      await ctx.db.insert("ownPostReads",{creatorId:w.first,ownPostId:w.id,card:{},depth:"read",createdAt:now,
        produced:{skillVersion:"v",model:"fake",thresholdsVersion:"v"}});
      for (const [creatorId,aid] of [[w.first,accountId],[w.second,"other"]] as const) {
        await ctx.db.insert("postComments",{creatorId,accountId:aid,platform,platformPostId:postId,
          commentId:"c",text:"how?",authorKey:"anon",isOwner:false,question:true,createdAt:now,fetchedAt:now,source:"sync"});
      }
    });
    expect(await w.delta([item({isDeleted:true,metrics:null}),item()])).toMatchObject({written:1,skipped:1});
    expect(await w.post()).toBeNull();
    expect(await w.t.run(ctx=>ctx.db.get(w.otherId))).not.toBeNull();
    expect(await w.t.run(ctx=>ctx.db.query("ownPostReads").collect())).toEqual([]);
    expect((await w.t.run(ctx=>ctx.db.query("postComments").collect())).map(c=>c.creatorId)).toEqual([w.second]);
    expect((await w.t.run(ctx=>ctx.db.get(w.first)))?.dossier).toEqual({mode:"full",version:1});
    expect(await w.t.mutation(internal.connections.timeline.merge,{...w.scope,platform,postId,readings:[{views:50,at:now}]})).toMatchObject({merged:false});
    expect(await w.t.mutation(internal.connections.comments.write,{...w.scope,platform,platformPostId:postId,
      permalink:url,comments:[],source:"webhook",now})).toBeNull();
    await w.t.mutation(internal.onboarding.ingest.upsertOwnPosts,{creatorId:w.first,handle:username,now,
      posts:[{postId,platform,url,metrics:{viewCount:5,likeCount:0,commentCount:0,shareCount:0}}]});
    expect((await w.t.run(ctx=>ctx.db.query("ownPosts").collect()))).toHaveLength(1);
  });

  it("applies later pages after an empty first page and never credits one account with aggregate metrics",async()=>{
    const w = await world();
    const adapted = {platform,platformPostId:postId,platformPostUrl:url,accountId,analytics:{...metrics,lastUpdated:iso(-1_000)}};
    const row = {_id:"external",platform,publishedAt:iso(-10*DAY),profileId,analytics:{...metrics,views:9999},
      platformAnalytics:[{...adapted,accountId:"foreign"},adapted]};
    const request = vi.fn(async(input:string)=> {
      const q = new URL(input).searchParams;
      return response({posts:q.get("page")==="1" ? [] : [row],pagination:{pages:2}});
    });
    vi.stubGlobal("fetch",request);
    expect(await w.t.action(sync.bootstrap,{creatorId:w.first,generation:10})).toMatchObject({rows:1,written:1});
    expect(request).toHaveBeenCalledTimes(2);
    expect((await w.post())?.connected?.views).toBe(345);
    expect(accountRow({...row,platformAnalytics:[adapted,adapted]},accountId,profileId)).toBeNull();
    expect(accountRow({...row,platformAnalytics:[adapted,{...adapted,analytics:null}]},accountId,profileId)).toBeNull();
  });

  it("discards missing, stale or swapped connected evidence before app and learning reads",async()=>{
    const w = await world();
    await w.delta([item()]);
    const post = (await w.post())!;
    await w.t.run(ctx=>ctx.db.patch(w.id,{connected:{...post.connected!,asOf:Date.now()-STALE_AFTER_MS-1}}));
    expect(await w.owner.query(api.ui.post,{id:w.id})).toMatchObject({connected:null,headline:{basis:"public",value:111}});
    await w.t.run(ctx=>ctx.db.patch(w.id,{source:"zernio"}));
    expect(await w.t.mutation(internal.onboarding.ingest.computeMultiples,{creatorId:w.first})).toEqual({baseline:null,posts:0});
    await w.t.run(ctx=>ctx.db.patch(w.id,{connected:{...post.connected!,accountId:"other"}}));
    expect(await w.owner.query(api.ui.post,{id:w.id})).toBeNull();
    expect(await w.t.query(internal.onboarding.ingest.ownPostsFor,{creatorId:w.first})).toEqual([]);
  });
});

describe("feed replay and authorization",()=>{
  it("blocks account switches, duplicate claims and stale OAuth replies without breaking the original feed",async()=>{
    const w = await world();
    expect(await w.t.mutation(social.ensureProfileRow,{creatorId:w.second,zernioProfileId:profileId})).toBeNull();
    await w.t.mutation(social.ensureProfileRow,{creatorId:w.second,zernioProfileId:"profile_other"});
    expect(await w.t.mutation(social.applyAccounts,{creatorId:w.second,accounts:[account]})).toMatchObject({status:"attention"});
    expect(await w.t.query(sync.accountOwner,{accountId})).toMatchObject(w.scope);
    const old=await w.t.query(social.connection,{creatorId:w.first});
    const another={...account,accountId:"account_other",username:"tt_second"};
    await w.t.mutation(social.applyAccounts,{creatorId:w.first,accounts:[another,account]});
    expect(await w.owner.query(api.connections.zernio.status,{})).toMatchObject({accounts:[],access:"ambiguous"});
    expect(await w.t.query(sync.accountOwner,{accountId})).toBeNull();
    expect(await w.t.mutation(social.applyAccounts,{creatorId:w.first,accounts:[account],expected:old!.updatedAt})).toMatchObject({status:"attention"});
    expect(await w.t.mutation(social.applyAccounts,{creatorId:w.first,accounts:[another]})).toMatchObject({status:"attention"});
    expect((await w.t.run(ctx=>ctx.db.get(w.first)))?.handles.tiktok).toBe(username);
  });

  it("disables data, link and old jobs immediately and retries failed provider cleanup without replaying memory removal",async()=>{
    const w = await world();
    await w.delta([item()]);
    const first = await w.owner.mutation(api.partnerships.kitPage.kitLink,{on:true,owner:String(w.first)});
    const slug = first.url!.split("/k/")[1];
    await w.t.run(async ctx=>{
      const p=(await ctx.db.get(w.id))!;
      const manual={creatorId:w.first,platform,postId:"111",url:url.replace(postId,"111"),createTime:p.createTime,
        contentType:p.contentType,caption:"Saved",hashtags:[],metrics:p.metrics,metricsAsOf:p.metricsAsOf,source:"screenshot" as const,
        connected:p.connected,history:[{at:Date.now(),views:7}]};
      await ctx.db.insert("ownPosts",manual);
      await ctx.db.insert("mediaKits",{creatorId:w.first,showAudience:true,updatedAt:Date.now()});
    });
    const begun = (await w.t.mutation(social.beginDisconnect,{creatorId:w.first}))!;
    expect(await w.owner.query(api.ui.post,{id:w.id})).toBeNull();
    expect(await w.t.query(internal.connections.numbers.forPost,{ownPostId:w.id})).toBeNull();
    expect(await w.t.query(api.partnerships.kitPage.publicKit,{slug})).toBeNull();
    expect(await w.t.query(internal.onboarding.ingest.ownPostsFor,{creatorId:w.first})).toEqual([expect.objectContaining({source:"screenshot",caption:"Saved"})]);
    expect(await w.t.mutation(sync.writeSnapshot,{...w.scope,platform,followers:20,day:iso().slice(0,10)})).toBe(false);
    const calls:string[]=[];
    const remote=(rows:unknown[])=>vi.stubGlobal("fetch",vi.fn(async(input:string,opts:RequestInit)=>{
      const path=new URL(input).pathname; calls.push(opts.method+" "+path);
      return response(path.endsWith("/accounts")?{accounts:rows}:{ok:true});
    }));
    remote([{...account,profileId:"wrong-profile"}]);
    expect(await w.owner.action(api.connections.zernio.disconnect,{})).toMatchObject({ok:false});
    remote([{...account,platform:"instagram",profileId}]);
    expect(await w.owner.action(api.connections.zernio.disconnect,{})).toMatchObject({ok:false});
    expect(calls.some(call=>call.startsWith("DELETE"))).toBe(false);
    expect(await w.owner.query(api.connections.zernio.status,{})).toMatchObject({access:"disconnecting",accounts:[]});
    remote([{...account,profileId}]);
    expect(await w.owner.action(api.connections.zernio.disconnect,{})).toMatchObject({ok:true});
    expect(calls.filter(call=>call.startsWith("DELETE"))).toEqual(["DELETE /api/v1/accounts/"+accountId,"DELETE /api/v1/profiles/"+profileId]);
    expect((await w.t.run(ctx=>ctx.db.get(w.first)))?.memoryEpoch).toBe(1);
    expect(await w.t.query(social.connection,{creatorId:w.first})).toMatchObject({status:"disconnected",zernioAccounts:[]});
    const posts=await w.t.run(ctx=>ctx.db.query("ownPosts").collect());
    expect(posts).toHaveLength(2);
    expect(posts.find(p=>p.source==="screenshot")?.connected).toBeUndefined();
    expect(posts.find(p=>p.creatorId===w.second)?._id).toBe(w.otherId);
    await w.t.mutation(social.ensureProfileRow,{creatorId:w.first,zernioProfileId:"new_profile"});
    await w.t.mutation(social.forget,{creatorId:w.first,generation:begun.generation});
    expect((await w.t.query(social.connection,{creatorId:w.first}))?.zernioProfileId).toBe("new_profile");
  });

  it("never stores a partial public scrape as all zeroes",async()=>{
    const w=await world();
    const post={platform,postId:"777",url:url.replace(postId,"777"),mediaType:"video",postedAt:Date.now()-DAY,
      metrics:{viewCount:null,commentCount:0,shareCount:0,likeCount:0}};
    const upsert=(p:unknown)=>w.t.mutation(internal.onboarding.ingest.upsertOwnPosts,{creatorId:w.first,handle:username,now:Date.now(),posts:[p]});
    expect(await upsert(post)).toMatchObject({inserted:0});
    expect(await upsert({...post,metrics:{...post.metrics,viewCount:0}})).toMatchObject({inserted:1});
  });

  it("keeps a real zero, never treats a stale snapshot or a different account's count as today's audience",async()=>{
    const w=await world();
    const write=(day:string,followers:number)=>w.t.mutation(sync.writeSnapshot,{...w.scope,platform,followers,day});
    const read=async()=>(await w.owner.query(api.ui.analytics,{}))!.accounts[0];
    expect(await write("2026-02-31",9)).toBe(false);
    expect(await write(iso(DAY).slice(0,10),9)).toBe(false);
    expect(await write(iso(-10*DAY).slice(0,10),40)).toBe(true);
    await w.t.run(ctx=>ctx.db.insert("followerSnapshots",{creatorId:w.first,platform,accountId:"other",day:iso().slice(0,10),at:Date.now(),followers:777}));
    expect((await read()).followers).toBeNull();
    expect(await write(iso().slice(0,10),0)).toBe(true);
    expect((await read()).followers).toBe(0);
  });

  it("preserves unrelated imports and the entered public handle on repeated cancellation before OAuth",async()=>{
    const w=await world();
    await w.t.mutation(social.ensureProfileRow,{creatorId:w.second,zernioProfileId:"pending"});
    const first=await w.t.mutation(social.beginDisconnect,{creatorId:w.second});
    expect(first?.imported).toBe(false);
    expect(await w.t.mutation(social.beginDisconnect,{creatorId:w.second})).toEqual(first);
    await w.t.mutation(social.clearImported,{creatorId:w.second,generation:first!.generation});
    expect(await w.t.run(ctx=>ctx.db.get(w.otherId))).not.toBeNull();
    expect((await w.t.run(ctx=>ctx.db.get(w.second)))?.handles.tiktok).toBe("tt_second");
  });

  it("ignores unsupported, malformed and borrowed comment targets",async()=>{
    const w=await world();
    const write=(permalink:string)=>w.t.mutation(internal.connections.comments.write,{...w.scope,platform,platformPostId:postId,
      permalink, comments:[],source:"webhook",now:Date.now()});
    expect(await write(url.replace(username,"someone_else"))).toBeNull();
    expect(await write(url.replace("www.tiktok.com","unrelated.invalid"))).toBeNull();
    expect(await write(url)).toEqual({inserted:0,updated:0});
    expect(await w.t.query(sync.accountOwner,{accountId,profileId:"unexpected"})).toBeNull();
  });

  it("starts from a persisted cursor before the first baseline",async()=>{
    const w = await world();
    await w.t.mutation(sync.setCursor,{key,value:""});
    const paths:string[]=[];
    vi.stubGlobal("fetch",vi.fn(async(input:string)=>{
      const path=new URL(input).pathname;
      paths.push(path);
      return response(path.endsWith("/delta")?page([],"anchor"):{posts:[]});
    }));
    await w.t.action(sync.bootstrap,{creatorId:w.first,generation:10});
    expect(paths).toEqual(["/api/v1/analytics/delta","/api/v1/analytics"]);
    expect(await w.cursor()).toBe("anchor");
  });

  it("does not advance over malformed pages and does not let an earlier worker write or release the new lease",async()=>{
    const w = await world();
    vi.stubGlobal("fetch",vi.fn(async()=>response({data:{},nextCursor:"bad",hasMore:false})));
    await w.t.action(sync.delta,{});
    expect(await w.cursor()).toBe("first-cursor");
    const a = (await w.t.mutation(sync.claimDelta,{}))!;
    expect(await w.t.mutation(sync.claimDelta,{})).toBeNull();
    expect(await w.t.action(sync.delta,{})).toMatchObject({pages:0});
    await w.t.mutation(sync.releaseDelta,{lease:a.lease,resume:false});
    const b = (await w.t.mutation(sync.claimDelta,{}))!;
    await expect(w.t.mutation(sync.commitDelta,{lease:a.lease,previous:a.cursor,cursor:"stale",recover:false})).rejects.toThrow(/expired/);
    await expect(w.t.mutation(sync.removePost,{...w.scope,postId,lease:a.lease})).rejects.toThrow(/expired/);
    await w.t.mutation(sync.releaseDelta,{lease:a.lease,resume:false});
    await w.t.mutation(sync.commitDelta,{lease:b.lease,previous:b.cursor,cursor:"safe",recover:true});
    expect(await w.cursor()).toBe("safe");
    const jobs = await w.t.run(ctx=>ctx.db.system.query("_scheduled_functions").collect());
    expect(jobs.some(j=>j.name.endsWith("sync:recoverPage"))).toBe(true);
    expect(await w.post()).not.toBeNull();
  });
});

describe("missing and zero are different",()=>{
  it("shows only a valid exact second from a video with views",()=>{
    expect(retainedAtThree({"0":1,"3":0})).toBe(0);
    for(const bad of [undefined,[],{},{"1":0.7,"4":0.3},{"3":"0.7"},{"3":NaN},{"3":-0.1},{"3":1.01},
      Object.fromEntries(Array.from({length:62},(_,i)=>[i,0.5]))]) expect(retainedAtThree(bad)).toBeNull();
    const row={_id:"post",platform,platformPostId:postId,analytics:metrics,syncedAt:iso(-1_000)};
    expect(normalizeConnected(row)).toMatchObject({views:345,comments:0,reach:null,retentionAt3s:0.74});
    expect(normalizeConnected({...row,mediaType:"carousel"})?.retentionAt3s).toBeNull();
    expect(normalizeConnected({...row,analytics:{...metrics,videoDurationSeconds:2}})?.retentionAt3s).toBeNull();
    expect(normalizeConnected({...row,analytics:{...metrics,views:0}})?.retentionAt3s).toBeNull();
    const fresh=(age:number)=>freshConnected({syncStatus:"synced",asOf:Date.now()-age},Date.now());
    expect(fresh(STALE_AFTER_MS - 1000)).toBe(true);
    expect(fresh(STALE_AFTER_MS + 1)).toBe(false);
    expect(fresh(-1000)).toBe(false);
  });

  it("does not require publishing or DM access and respects missing analytics and disabled tokens",()=>{
    const base = normalizeAccount({...account,canFetchAnalytics:true},true)!;
    const health=(over:Record<string,unknown>)=>withHealth(base,[normalizeAccount({...account,analyticsSupported:true,
      tokenValid:true,scopeAreas:{analytics:"granted"},...over})!]);
    expect(health({needsReconnect:true,issues:["Missing posting permissions: video.publish"]})).toMatchObject({needsReconnect:false,canFetchAnalytics:true});
    for (const over of [{tokenValid:false},{scopeAreas:{analytics:"missing"}},{canFetchAnalytics:false},
      {disconnectReason:"revoked"},{needsReconnect:true,issues:["Missing analytics permissions"]}])
      expect(health(over)).toMatchObject({needsReconnect:true,canFetchAnalytics:false});
    expect(health({analyticsSupported:false,scopeAreas:{analytics:"not_requested"}}).canFetchAnalytics).toBe(false);
    expect(()=>withHealth(base,[])).toThrow(/Missing/);
    expect(()=>health({username:"another"})).toThrow(/Inconsistent/);
  });

  it("walks every account page and refuses conflicting profile or duplicate IDs",async()=>{
    const get=(extra:Record<string,unknown>)=>listAccounts(zernioClient("fake",vi.fn(async(input)=>{
      const n=Number(new URL(String(input)).searchParams.get("page"));
      return response({accounts:[n===1?{...account,profileId}:extra],pagination:{page:n,pages:2}});
    })),profileId);
    expect(await get({...account,accountId:"two",profileId:{_id:profileId}})).toHaveLength(2);
    await expect(get({...account,accountId:"two",profileId:"other"})).rejects.toThrow(/Zernio/);
    await expect(get(account)).rejects.toThrow(/Zernio/);
  });

  it("does not repeat a failed profile creation or log credentials and response bodies",async()=>{
    const send=vi.fn(async()=>response({error:"private response"},503));
    const client=zernioClient("fake",send);
    await expect(client.request("/profiles",{method:"POST",query:{state:"secret-state"}})).rejects.toMatchObject({message:"Zernio 503"});
    expect(send).toHaveBeenCalledTimes(1);
  });
});
