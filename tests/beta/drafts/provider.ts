/** All outbound I/O in the studio goes through this boundary, including the
 * fake attachment host. The two real credentials are never set in Convex. */
import { Buffer } from "node:buffer";
import { FINISH_WATCH_PROMPT } from "../../../convex/agent/finish";
import { CRITIC_PROMPT } from "../../../convex/agent/critic";
import { CLASSIFY_PROMPT } from "../../../convex/agent/classify";
import { CUT_WATCH } from "../../../convex/lib/cutList";

export const attachment = (n: number) => "https://draft.invalid/attachment/" + n;
export const ASK = "help me cut these into one quick loop. i want to skip all the waiting.";
export const MORE = "which one should i keep if i can only use a single clip?";
const GEMINI = "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent";
const ROUTER = "https://openrouter.ai/api/v1/chat/completions";
export type Take = { slot: number; video: Uint8Array };
type Phase = "delivery" | "album" | "replay" | "followup";
type Task = "watch" | "edit" | "critic" | "classify";
export type Approved = (vendor: "google" | "router", url: string, body: string) => Promise<Response>;

// These exercise parsing, storage, selection, and cache behavior only. They
// never go into a live request and are deliberately not labels for the grader.
function rehearsal(task: Task, slot: number, followup: boolean) {
  const moments: Record<number, [string, number, number][]> = {
    1: [["An empty archway",0,2.5],["A red marble rolls right in front of the gate",2.5,4.5],["It rolls back to the left behind the teal arch",5,7.5]],
    3: [["Two coral doors stand closed",0,4],["The doors slide open to reveal a yellow star",4.3,5.4],["A gold star rises with small sparkles around it",5.4,8]],
    4: [["A star sinks as the sparkles fade",0,2.7],["The doors close over the star",2.7,3.8],["Both panels stay still",4,8]],
  };
  if (task === "watch") {
    const text = JSON.stringify({
      about: "A silent miniature set", pacing: { lengthSec: 8 },
      beats: moments[slot].map(([scene,start,end])=>({scene,start,end,confident:true})),
    });
    return Response.json({ candidates:[{content:{parts:[{text}]}}], usageMetadata:{promptTokenCount:10,candidatesTokenCount:8} });
  }
  const close = {clip:4,beat:2,why:"Cut back to the moving marble as the doors meet."};
  const reveal = {clip:3,beat:2,why:"Start as the doors split to skip the wait for the star."};
  const reply = task === "classify" ? {intent:"text"} : task === "critic" ? {pass:true,problems:[],note:""} :
    {title:"Marble and star",steps:followup ? [reveal] : [
      {clip:1,beat:2,why:"Start with the marble already rolling so the arch is never empty."},reveal,close,
    ]};
  return Response.json({choices:[{finish_reason:"stop",message:{content:JSON.stringify(reply)}}],
    usage:{prompt_tokens:10,completion_tokens:8,cost:0}});
}

export function boundary(takes: Take[], send?: Approved) {
  let phase: Phase = "delivery";
  const blocked: string[] = [];
  const calls: { phase: Phase; task: Task; model: string; slot?: number }[] = [];
  const packets = takes.map(({slot,video})=>({ slot, encoded:Buffer.from(video).toString("base64") }));
  const deny = (reason: string): never => { blocked.push(reason); throw Error("Blocked in studio: " + reason); };

  const fetch: typeof globalThis.fetch = async (request, init) => {
    if (typeof request!=="string") return deny("unknown request");
    if (phase==="delivery" && init?.method===undefined) {
      if (request===attachment(2)) return new Response(null,{status:503});
      const take = takes.find(t => request===attachment(t.slot));
      if (take) return new Response(new Uint8Array(take.video),{headers:{"content-type":"video/mp4"}});
    }
    if ((phase!=="album" && phase!=="followup") || blocked.length || init?.method!=="POST" ||
        typeof init.body!=="string" || init.body.length>125_000) return deny("unexpected request");
    const data = JSON.parse(init.body);
    let task: Task, model: string, slot: number|undefined;
    if (request===GEMINI) {
      const packet = packets.find(t => t.encoded===data.contents?.[0]?.parts?.[0]?.inlineData?.data);
      slot=packet?.slot;
      // Compare the complete wire payload, including bytes and prompt. A
      // second part, URL, hidden metadata or changed budget must fail closed.
      const allowed = {
        contents:[{role:"user",parts:[{inlineData:{mimeType:"video/mp4",data:packet?.encoded}},{text:FINISH_WATCH_PROMPT+"\n"+CUT_WATCH}]}],
        generationConfig:{responseMimeType:"application/json",maxOutputTokens:3200,temperature:0.2,thinkingConfig:{thinkingLevel:"LOW"}},
      };
      if (phase!=="album" || !slot || ![1,3,4].includes(slot) || init.body!==JSON.stringify(allowed) ||
          calls.some(x=>x.slot===slot)) return deny("unapproved video or repeat watch");
      task="watch";
      model="gemini-3.8-flash";
    } else if (request===ROUTER) {
      const [system,user] = data.messages ?? [];
      const prompt = system?.content;
      if (data.messages?.length!==2 || system?.role!=="system" || user?.role!=="user" ||
          typeof user.content!=="string" || typeof prompt!=="string" || init.body.length>30_000 ||
          /https?:\/\/|@example\.com|\+1202555|inlineData|fileData|api[_-]?key/i.test(init.body)) return deny("out of scope text");
      model=data.model;
      if (model==="google/gemini-3.7-flash" && prompt.startsWith("You are Maya, a concise TikTok editor.") &&
          user.content.includes(phase==="album"?ASK:MORE)) task="edit";
      else if (model==="z-ai/glm-5.3-flash" && prompt===CLASSIFY_PROMPT && phase==="followup" && user.content.endsWith(MORE)) task="classify";
      else if (model==="z-ai/glm-5.3-flash" && prompt===CRITIC_PROMPT &&
          user.content.startsWith("Kind: private edit notes on observed clips.")) task="critic";
      else return deny("unexpected role or model");
      const allowed = {
        model, messages:[{role:"system",content:prompt},{role:"user",content:user.content}],
        temperature:task==="edit" ? .35 : 0, max_tokens:{edit:3750,classify:3500,critic:3400}[task],
        ...(task==="edit"?{}:{reasoning:{effort:"low"}}), usage:{include:true},
      };
      if (init.body!==JSON.stringify(allowed)) return deny("changed text payload or budget");
      if (calls.some(x=>x.phase===phase && x.task===task)) return deny("duplicate model request");
    } else return deny("unapproved destination");
    calls.push({phase,task,model,...(slot?{slot}:{})});
    return send ? send(task==="watch"?"google":"router",request,init.body) : rehearsal(task,slot??0,phase==="followup");
  };
  return {fetch, calls, blocked, phase:(next:Phase)=>{ phase=next; }};
}
