import {describe,it,expect,vi} from "vitest";
import {convexTest} from "convex-test";
import {tiktok} from "../../integrations/scrapeCreators/platforms/tiktok";
import {tiktokSearchKeywordFixture} from "../../integrations/scrapeCreators/__tests__/fixtures/tiktok";
import {ScrapeCreatorsClient} from "../../integrations/scrapeCreators/client";
import {usablePage} from "../cache";
import {modules} from "../../../tests/_modules";
import schema from "../../schema";
import {internal} from "../../_generated/api";

describe("production HTTP and parser boundaries",()=>{
  it("parses both flat and wrapped TikToks across every supported search envelope",async()=>{
    const row=tiktokSearchKeywordFixture.search_item_list[0];
    for(const post of [row,row.aweme_info]){
      for(const envelope of [[post],{data:[post]},{search_item_list:[post]},{data:{search_item_list:[post]}},{aweme_list:[post]}]){
        const client=new ScrapeCreatorsClient({apiKey:"test",fetchImpl:async()=>new Response(JSON.stringify(envelope))});
        const result=await tiktok.searchKeyword("nyc",{client,region:"US"});
        expect(result.posts[0]).toMatchObject({postId:row.aweme_info.id,postedAt:row.aweme_info.createTime,metrics:{viewCount:14015}});
      }
    }
  });
  it("refreshes a warm page containing only unparseable posts, without retrying empty pages",async()=>{
    const t=convexTest(schema,modules),now=Date.now();
    for(const key of ["broken","empty","good"]){
      const value={posts:key==="broken"?[{postId:"",postedAt:null}]:key==="empty"?[]:[{postId:"abc"}]};
      const kind="search.keyword";
      await t.run(ctx=>ctx.db.insert("readCache",{key,kind,params:{},expiresAt:now+10000,fetchedAt:now,value}));
      expect(usablePage(kind,value)).toBe(key!=="broken");
      expect((await t.mutation(internal.reads.cache.claim,{key,kind,params:{},now})).claimed).toBe(key==="broken");
    }
  });
  it("honors a long rate limit without leaving a worker asleep beyond the claim",async()=>{
    const sleep=vi.fn(),fetchImpl=vi.fn(async()=>new Response("busy",{status:429,headers:{"retry-after":"200"}}));
    const client=new ScrapeCreatorsClient({apiKey:"test",fetchImpl,sleep});
    await expect(client.request("/test")).rejects.toMatchObject({retryAfterSec:200});
    expect(sleep).not.toHaveBeenCalled();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});

