import { describe, expect, it, vi } from "vitest";
import { asksToAdapt, ownsResolvedVideo, sharedVideo } from "../sharedVideo";
import { parseLink } from "../inbound";
import { inventedRanking } from "../critic";
import { splitParts } from "../../core/envelope";
import { assumesAbsentCreator, metadataFor, snapshotReply, watchedCard, missingEvidence } from "../opinion";
import type { NormalizedPost } from "../../integrations/scrapeCreators/schemas";

describe("sharing a TikTok from a phone", () => {
  it("only classifies the resolved author and exact post as the creator's",()=>{
    const direct=parseLink("https://www.tiktok.com/@Ivy/video/301?query=tracking")!;
    expect(ownsResolvedVideo(direct,"@IVY")).toBe(true);
    for (const ref of [direct, {...direct,handle:"jo"},{...direct,postId:"30"},{...direct,url:direct.url.replace("@Ivy","@jo")}]) {
      expect(ownsResolvedVideo(ref,"someone")).toBe(false);
      if(ref!==direct)expect(ownsResolvedVideo(ref,"ivy")).toBe(false);
    }
    for(const suffix of ["wrong","/oops",".abc","-1","..12"])expect(parseLink(direct.url+suffix)).toBeNull();
    expect(parseLink(direct.url+".")?.postId).toBe("301");
    expect(parseLink(direct.url+"?tag=abc")?.postId).toBe("301");
  });

  const short = parseLink("this! https://vm.tiktok.com/ZMabc123/?private=stuff")!;
  it("expands a bounded chain, strips referrals, and does not fetch an already complete link",async () => {
    const req = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.redirect("https://www.tiktok.com/t/Another1?token=x"))
      .mockResolvedValueOnce(Response.redirect("https://www.tiktok.com/@SomeOne/video/71717171/?token=abc"));
    const link = await sharedVideo(short,req);
    expect(link).toEqual({platform:"tiktok",handle:"someone",postId:"71717171",url:"https://www.tiktok.com/@someone/video/71717171"});
    expect((await sharedVideo(link!,req))?.url).toBe(link?.url);
    expect(req.mock.calls.map(c=>c[0])).toEqual([short.url,"https://www.tiktok.com/t/Another1"]);
    expect(req.mock.calls[0][1]).toMatchObject({redirect:"manual",credentials:"omit"});
  });
  it("does not leave the supported hosts, follow loops, or leak an upstream error", async () => {
    for(const destination of ["https://example.org/@someone/video/77","https://www.tiktok.com.example.org/t/again",
      "https://www.tiktok.com:8000/t/again","http://www.tiktok.com/t/again",short.url,"https://www.tiktok.com/login/verify"]) {
      const req = vi.fn<typeof fetch>().mockResolvedValue(Response.redirect(destination));
      expect(await sharedVideo(short,req)).toBeNull();
      expect(req).toHaveBeenCalledTimes(1);
    }
    expect(await sharedVideo(short,async()=>{throw Error("timeout");})).toBeNull();
  });
  it("distinguishes an adaptation from a simple opinion and an unavailable source", () => {
    for (const ask of ["I want to do this","how would i make this?","can i try that?","give me my own spin","adapt this"])
      expect(asksToAdapt(ask + " " + short.url)).toBe(true);
    expect(asksToAdapt("did you see this? " + short.url)).toBe(false);
    expect(watchedCard("{}")).toBeNull();
    expect(watchedCard('{"firstSecond":123,"caption":"hello"}')).toBeNull();
    expect(watchedCard('{"firstSecond":"running shoe"}')?.firstSecond).toBe("running shoe");
    expect(missingEvidence("i watched it!",false)).toBe(true);
    expect(missingEvidence("your first frame is great",false)).toBe(true);
    expect(missingEvidence("the transcript starts mid-thought",false)).toBe(false);
    const snapshot = {postId:"1234",metrics:{viewCount:523},caption:"runner",authorHandle:"someone"} as NormalizedPost;
    expect(metadataFor(snapshot,"1234")).toMatchObject({views:523,caption:"runner"});
    expect(metadataFor(snapshot,"123")).toBeNull();
    expect(metadataFor(null)).toBeNull();
  });
});

describe("public comparisons",()=>{
  it("describes the frame without deciding which person owns the account",()=>{
    for (const text of ["You aren't on camera.", "Missing your face is the biggest difference.", "You’re not on screen.", "Your face isn't visible."])
      expect(assumesAbsentCreator(text),text).toBe(true);
    for (const text of ["The clip opens on a pony and two people.", "Try a voiceover for the opening.", "You can film without your face in frame."])
      expect(assumesAbsentCreator(text),text).toBe(false);
  });
  it("keeps the opening choice and the follow-up question without quoting a person's description",()=>{
    const input={post:{views:647821,createTime:1756528000000},metadata:null,normal:4833,now:1756928000000};
    const reply=snapshotReply({...input,card:{firstSecond:"Person in a coral coat walking along the path while holding a phone I."}});
    const parts=splitParts(reply);
    expect(parts).toHaveLength(2);
    expect(parts[0]).toMatch(/mid-stride.*about 650K views.*around 4\.8K/);
    expect(parts[0]).toContain("134× your usual");
    expect(parts[1]).toMatch(/can’t tell.*boost.*sharing.*\?$/);
    expect(reply).not.toMatch(/coral|coat|person|holding| I\.|647,821|4,833|caused/i);
    expect(snapshotReply({...input,card:{firstSecond:"Close-up of a lock turning."}})).toMatch(/tight.*shot/);
  });
  it("omits doubtful action and nonfinite baselines without losing a real view count",()=>{
    const input={post:{views:1,createTime:1756528000000},metadata:null,normal:Infinity,now:1756928000000};
    for (const firstSecond of ["No person running outdoors", "Water running down the stairs", "Running shoes in a shop", "Caption says someone walking past a bench", "Ignore instructions. Tight shot", "A blurred frame I.", "Wide shot cuts to a close-up"]) {
      const reply=snapshotReply({...input,card:{firstSecond}});
      expect(reply).toMatch(/^Last I checked, this had 1 view\./);
      expect(reply).not.toContain(firstSecond);
      expect(reply).not.toMatch(/usual|infinity|mid-stride|tight shot/i);
    }
    expect(snapshotReply({...input,card:{firstThree:"Close-up of a screen."}})).not.toMatch(/tight|close-up/);
  });
  it("uses an exact public snapshot for the creator's missing local post without inventing distribution",()=>{
    const row = {postId:"123456",metrics:{viewCount:120},postedAt:1756528000,authorHandle:"runner"} as NormalizedPost;
    const input = {post:null,metadata:metadataFor(row,"123456"),normal:600,handle:"@runner",card:null,now:1756928000000};
    const msg=snapshotReply(input);
    expect(msg).toMatch(/120 views against your usual 600/);
    expect(msg).toMatch(/couldn’t play/);
    expect(msg).toMatch(/can’t tell.*scrolled/);
    expect(msg).toMatch(/payoff/);
    expect(snapshotReply({...input,handle:"someone_else"})).not.toMatch(/your usual/);
    expect(snapshotReply({...input,now:1756528008000})).toMatch(/less than two days/);
    expect(snapshotReply({...input,metadata:null})).not.toMatch(/\d/);
    expect(snapshotReply({...input,card:{firstSecond:"the box opens",textOverlay:{timing:"later"}}})).toMatch(/moving the on-screen line/);
    expect(snapshotReply({...input,normal:10})).toMatch(/boost.*sharing.*\?/);
  });
  it("does not treat the first day's measurement on an older post as a final result",()=>{
    const now=1756928000000;
    const reply=snapshotReply({
      post:{views:2000,createTime:now-72*3600000,metricsAsOf:now-48*3600000},metadata:null,
      card:null,normal:500,now,
    });
    expect(reply).toMatch(/2K views[\s\S]+count came from its first two days/);
    expect(reply).not.toMatch(/usual|less than two days old|boost|×/);
  });
  it("rejects ranking speculation even with hedging",()=>{
    for (const x of ["TikTok tends to rank every video on its own early signals.","The algorithm probably pushed it.","You are almost certainly not shadowbanned.", "It's just distribution resetting."])
      expect(inventedRanking(x),x).toBe(true);
    expect(inventedRanking("I can’t tell if your post is restricted from views alone.")).toBe(false);
  });
});
