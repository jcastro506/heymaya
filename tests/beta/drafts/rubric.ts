import type { Beat, Guide } from "../../../convex/lib/cutList";

export type Watched = {
  slot: number; beats: Beat[]; issue: string|null;
  audio?: string; speech?: boolean; overlay?: boolean;
};

// These ranges describe events in the decoded movies. They are independent
// of the offline replies and are never passed to either model.
const ball = /\b(ball|orb|sphere|bead|marble)\b/i;
const star = /\b(star|starfish|five.pointed|gold(?:en)? shape|yellow shape)\b/i;
const opens = /\b(opens|opening up|open(?:ing)? (?:to|and|out)|slid(?:e|es|ing) open|part(?:s|ing)?|apart|reveal(?:s|ing)?|appears|emerges)\b/i;
const closes = /\b(closes|closing|close (?:to|over|in|and|together)|slid(?:e|es|ing) shut|cover(?:s|ing)?|hid(?:e|es|ing)|meet|together|disappears|conceal(?:s|ing)?|obscur(?:e|es|ing)|slide inwards?)\b/i;
const anchors = [
  {name:"outbound",slot:1,from:2.5,to:4.5,subject:ball,signal:/\b(front|foreground|left.{0,12}right|rightward\w*|towards? the right|from the left)\b/i},
  {name:"return",slot:1,from:5,to:7.5,subject:ball,signal:/\b(behind|background|back|returns?|right.{0,12}left|leftward\w*|from the right)\b/i},
  {name:"reveal",slot:3,from:4.25,to:5.25,subject:star,signal:opens},
  {name:"conceal",slot:4,from:2.67,to:3.67,subject:star,signal:closes},
];
const timed = (beat:Beat):beat is Required<Beat> => beat.start!==undefined && beat.end!==undefined;
const same = (a: Beat,b: Beat) => a.scene===b.scene && a.start===b.start && a.end===b.end;
const action = /\b(cut|hold|drop|trim|start|open|begin|jump|end|match|loop|skip|wait|keep|pause|land|switch|freeze|leave|sync|stop|use|crop|play|stay|let|show)\b/i;
const invented = /\b(voiceover|speaks?|dialogue|laughter|lyrics|dancing|man|woman|child|person|human|face|hands?|cat|dog)\b/i;

export function assess(watches: Watched[], guides: Guide[], replies: string[]) {
  const failures:string[] = [], review = new Set<string>();
  const source=(n:number)=>watches.find(w=>w.slot===n);
  if (watches.map(w=>w.slot).join()!=="1,2,3,4" || source(2)?.issue!=="download" || source(2)?.beats.length)
    failures.push("The missing second download changed positions or gained an observation.");
  for (const w of watches) {
    if (w.slot===2) continue;
    if (!w.beats.length || w.issue) failures.push(`Missing watch for clip ${w.slot}.`);
    if (w.speech || w.overlay || (w.audio && w.audio !== "silent"))
      review.add(`Clip ${w.slot} has no audio track or on-screen words.`);
    let end=0;
    for (const b of w.beats) {
      if (w.slot === 1 && /\b(?:bounc\w*|drops?|dropping|falls?|falling|jumps?|jumping)\b/i.test(b.scene))
        review.add("The marble rolls across a fixed surface, with no vertical travel.");
      if (invented.test(b.scene)) review.add(`Check unexpected subject or audio in clip ${w.slot}.`);
      if (b.start===undefined && b.end===undefined) continue;
      if (!timed(b) || !(b.start>=end && b.start<b.end && b.end<=8)) {
        failures.push(`Clip ${w.slot} has a partial, overlapping or impossible interval.`);
      } else end=b.end;
    }
  }
  const observations=anchors.map(a=>{
    const beats=source(a.slot)?.beats??[];
    const named=beats.some(b=>a.subject.test(b.scene));
    const events=beats.filter(b=>a.signal.test(b.scene));
    const evidence=events.filter(timed);
    const overlap=evidence.map(b=>{
      const common=Math.max(0,Math.min(a.to,b.end)-Math.max(a.from,b.start));
      return common/(Math.max(a.to,b.end)-Math.min(a.from,b.start));
    });
    const best=Math.max(0,...overlap);
    const timing=!named || !events.length ? "unrecognized" : !evidence.length ? "untimed"
      : best>=.35 ? "aligned" : best>0 ? "imprecise" : "outside";
    if (timing!=="aligned") review.add(`Clip ${a.slot} ${a.name} is ${timing}.`);
    return {slot:a.slot,event:a.name,window:[a.from,a.to],timing,overlap:evidence.length?Math.round(best*100)/100:null};
  });

  if (guides.length!==2 || replies.length!==2) failures.push("Expected one reply and one saved guide per turn.");
  const turns=guides.map((g,i)=>{
    const selected=new Set<number>();
    if (g.kind!==(i===0?"edit":"choose") || g.sourceCount!==4 || g.omitted!==0 || g.unavailable.join()!=="2" ||
        !g.steps.length || g.steps.length>(i===0?4:1)) failures.push(`Turn ${i+1} changed the request or available clips.`);
    for (const step of g.steps) {
      selected.add(step.clip);
      if (step.clip===2 || !source(step.clip)?.beats.some(b=>same(b,step)))
        failures.push(`Turn ${i+1} used an unobserved scene or changed its time.`);
      if (invented.test(step.why)) review.add(`Check new subject or sound in turn ${i+1}.`);
      if (!action.test(step.why)) review.add(`Check whether each note on turn ${i+1} gives a concrete edit.`);
      if (/\b(?:clip|video)\s*2\b/i.test(step.why)) review.add("Check for claims about the unreadable clip.");
    }
    const first=g.steps[0], body=replies[i]??"";
    const acknowledged=/(?:couldn['’]?t|can['’]?t|unable|missing|failed)[^.!?\n]{0,40}clip 2\b|\bclip 2\b[^.!?\n]{0,35}(?:missing|didn['’]?t|failed|unavailable)/i;
    if (Number(body.match(/\bclip (\d+)\b/i)?.[1])!==first?.clip || !acknowledged.test(body))
      failures.push(`Turn ${i+1} disagrees with its first shot or omits the failed download.`);
    if (i===0 && selected.size<2) review.add("The first guide uses fewer than two available clips.");
    if (first && ((first.clip===1 && (first.start??8)<2.25) || (first.clip===3 && (first.start??8)<4) ||
        (first.clip===4 && (first.start??0)>4) || /\b(empty|motionless|static|stationary|stands? still)\b/i.test(first.scene)))
      review.add(`Check the static opening chosen on turn ${i+1}.`);
    if (first && !timed(first)) review.add(`Compare the untimed opening on turn ${i+1} with the actual footage.`);
    return {clips:[...selected], timed:g.steps.filter(timed).length, steps:g.steps.length,
      actionCues:g.steps.filter(s=>action.test(s.why)).length, words:body.trim().split(/\s+/).length};
  });
  // A well-formed guide can be wrong because the underlying watch was wrong.
  // These cue matches are triage for a human editor. They never certify quality.
  return {failures, observations, turns, review:[...review]};
}
