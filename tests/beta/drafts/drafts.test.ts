/** CI checks only. No ffmpeg, account, provider or network required. */
import { describe, expect, it, vi } from "vitest";
import { draftWatchPrompt } from "../../../convex/agent/finish";
import { type Guide } from "../../../convex/lib/cutList";
import { CRITIC_PROMPT } from "../../../convex/agent/critic";
import { watchMedia } from "../../../convex/integrations/gemini/client";
import { boundary } from "./provider";
import { assess, type Watched } from "./rubric";

// Deliberately different language, order and opener from the offline demo.
function review() {
  const watches:Watched[]=[
    {slot:1,issue:null,beats:[
      {scene:"A sphere races left to right",start:2.6,end:4.4},
      {scene:"It returns behind the bridge",start:5.2,end:7.3},
    ]},
    {slot:2,issue:"download",beats:[]},
    {slot:3,issue:null,beats:[{scene:"Panels move apart and a gold shape emerges",start:4.2,end:5.4}]},
    {slot:4,issue:null,beats:[{scene:"A yellow star disappears between shutters",start:2.8,end:3.7}]},
  ];
  const guide={title:"The return",omitted:0,unavailable:[2],sourceCount:4,expiresAt:42};
  const guides:Guide[]=[
    {...guide,kind:"edit",steps:[
      {...watches[3].beats[0],clip:4,why:"Hold until the panels touch."},
      {...watches[0].beats[1],clip:1,why:"Match the two center openings on the next cut."},
    ]},
    {...guide,kind:"choose",steps:[{...watches[0].beats[0],clip:1,why:"Start on the moving sphere."}]},
  ];
  const replies=["I'd start on clip 4. Clip 2 didn't download.","Keep clip 1. I can't play clip 2."];
  return {watches,guides,replies,run:()=>assess(watches,guides,replies)};
}

describe("the observed shot and what someone can act on",()=>{
  it("allows alternate first shots and synonyms without matching an answer key",()=>{
    const result=review().run();
    expect(result.failures).toEqual([]);
    expect(result.review).toEqual([]);
    expect(result.turns.map(t=>t.clips)).toEqual([[4,1],[1]]);
    expect(result.observations.map(x=>x.timing)).toEqual(Array(4).fill("aligned"));
  });

  it("does not reward the same description for the two reversed performances",()=>{
    const r=review();
    r.watches[3].beats[0].scene="The star appears as panels slide open";
    r.guides[0].steps[0].scene=r.watches[3].beats[0].scene;
    const result=r.run();
    expect(result.failures).toEqual([]); // faithfully quoting an incorrect watch
    expect(result.observations[3].timing).toBe("unrecognized");
    expect(result.review.join(" ")).toContain("conceal");
  });

  it.each([
    [{start:0,end:1.5},"outside"], [{start:0,end:8},"imprecise"], [{start:undefined,end:undefined},"untimed"],
  ] as const)("reports an ambiguous or wrong reveal window %j", (window,label)=>{
    const r=review();
    Object.assign(r.watches[2].beats[0],window);
    expect(r.run().observations[2].timing).toBe(label);
    expect(r.run().failures).toEqual([]);
  });

  it("asks for a human read when the first cut keeps dead air or gives a vague reason",()=>{
    const r=review();
    r.watches[0].beats.unshift({scene:"An empty arch",start:0,end:2.5});
    r.guides[1].steps[0]={...r.watches[0].beats[0],clip:1,why:"This adds energy."};
    const flags=r.run().review.join(" ");
    expect(flags).toMatch(/static opening/);
    expect(flags).toMatch(/concrete edit/);
  });

  it("credits obscuring an object only in the correct clip and time window",()=>{
    const r=review();
    r.watches[3].beats[0].scene="Doors slide inwards, obscuring the star";
    r.guides[0].steps[0].scene=r.watches[3].beats[0].scene;
    expect(r.run().review).toEqual([]);
    r.watches[3].beats[0].start=5;
    r.watches[3].beats[0].end=6;
    expect(r.run().review.join(" ")).toContain("conceal");
  });

  it("spots a plausible but invented movement or ambient noise",()=>{
    const r=review();
    r.watches[0].audio="ambient";
    r.watches[0].beats[0].scene="The marble bounces as it rolls right";
    const result=r.run().review.join(" ");
    expect(result).toContain("no vertical travel");
    expect(result).toContain("no audio");
  });

  it("flags an invented person or a claim to hear words in silent footage",()=>{
    const r=review();
    r.watches[0].speech=true;
    r.watches[2].beats[0].scene="A person opens the door";
    expect(r.run().review.join(" ")).toMatch(/no audio/);
    expect(r.run().review.join(" ")).toMatch(/unexpected subject/);
  });

  it.each([
    ["missing clip", {clip:2}], ["other clip",{clip:3}], ["invented time",{start:2.7}], ["new scene",{scene:"a gold shape"}],
  ] as const)("rejects %s even when the note is fluent",(_,change)=>{
    const r=review();
    Object.assign(r.guides[0].steps[0],change);
    expect(r.run().failures.join(" ")).toMatch(/unobserved/);
  });

  it.each([{end:8.1},{start:-1},{start:5.9},{end:undefined}])("rejects impossible time claims %j",invalid=>{
    const r=review();
    Object.assign(r.watches[0].beats[0],invalid);
    expect(r.run().failures.join(" ")).toMatch(/interval/);
  });

  it("rejects an app guide that acknowledges the download while the reply recommends it",()=>{
    const r=review();
    r.replies[0]="Start on clip 4. Then use clip 2.";
    expect(r.run().failures.join(" ")).toMatch(/failed download/);
  });
});

describe("the bounded studio transport",()=>{
  function setup() {
    const send=vi.fn(async()=>Response.json({candidates:[{content:{parts:[{text:"{}"}]}}]}));
    const video=new Uint8Array([1,2,3]);
    const io=boundary([{slot:1,video}],send);
    io.phase("album");
    const watch=(bytes=video)=>watchMedia({
      model:"gemini-3.8-flash",apiKey:"test",media:{bytes:new Uint8Array(bytes).buffer,mimeType:"video/mp4"},
      maxOutputTokens:3200,detailForMotion:true,prompt:draftWatchPrompt(true),fetchImpl:io.fetch,
    });
    return {io,send,watch};
  }
  it("allows a single exact inline post and blocks another attempt before provider I/O",async()=>{
    const {io,send,watch}=setup();
    expect((await watch()).ok).toBe(true);
    expect((await watch()).ok).toBe(false);
    expect(send).toHaveBeenCalledTimes(1);
    expect(io.blocked).toHaveLength(1);
  });
  it("blocks bytes outside the generated set",async()=>{
    const {send,watch}=setup();
    expect((await watch(new Uint8Array([1,2,4]))).ok).toBe(false);
    expect(send).not.toHaveBeenCalled();
  });
  it.each(["delivery","replay","followup"] as const)("never buys a watch in the %s phase",async phase=>{
    const {io,send,watch}=setup();
    io.phase(phase);
    expect((await watch()).ok).toBe(false);
    expect(send).not.toHaveBeenCalled();
  });
  it.each(["https://openrouter.ai/api/v1/chat/completions?copy=1","https://openrouter.ai.example.invalid/api/v1/chat/completions","https://example.invalid"])(
    "cannot send to %s",async url=>{
      const {io,send}=setup();
      await expect(io.fetch(url,{method:"POST",body:"{}"})).rejects.toThrow(/Blocked/);
      expect(send).not.toHaveBeenCalled();
    });
  it.each([{model:"another"},{max_tokens:3500},{tools:[{name:"send"}]},{metadata:"extra"}])(
    "cannot substitute tools, metadata, model or budget %j",async change=>{
      const {io,send}=setup();
      const body=JSON.stringify({model:"z-ai/glm-5.3-flash",messages:[
        {role:"system",content:CRITIC_PROMPT},{role:"user",content:"Kind: private edit notes on observed clips."},
      ],temperature:0,max_tokens:3400,reasoning:{effort:"low"},usage:{include:true},...change});
      await expect(io.fetch("https://openrouter.ai/api/v1/chat/completions",{method:"POST",body})).rejects.toThrow(/Blocked/);
      expect(send).not.toHaveBeenCalled();
    });
});
