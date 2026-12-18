// A clean-room vertical video. The backend never receives a transcript or this answer key.
// Without --live this just builds and checks the fixture locally.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";

const file = join(mkdtempSync(join(tmpdir(),"maya-cuts-")),"stack.mp4");
const shapes = [
  "drawbox=x=80:y=420:w=200:h=88:c=red:t=fill",
  "drawbox=x=100:y=316:w=160:h=88:c=blue:t=fill:enable='gte(t,2)'",
  "drawbox=x=119:y=212:w=122:h=88:c=yellow:t=fill:enable='gte(t,4)'",
  "drawbox=x=140:y=108:w=80:h=88:c=lime:t=fill:enable='gte(t,6)'",
];
execFileSync("ffmpeg",["-hide_banner","-loglevel","error","-f","lavfi","-i",
  "color=c=0x181624:s=360x640:d=8:r=10","-vf",shapes.join(","),"-vcodec","libx264",
  "-pix_fmt","yuv420p","-movflags","+faststart",file]);
const duration = Number(execFileSync("ffprobe",["-v","error","-show_entries","format=duration","-of","csv=p=0",file]));
assert.equal(duration,8);
const mp4=readFileSync(file).toString("base64");
assert.ok(mp4.length<80000);
console.error("Test file",file,"duration",duration,"s. Red from 0, blue from 2, yellow from 4, green from 6.");
if (process.argv.includes("--fixture")) console.log(mp4);
else if (process.argv.includes("--live")) {
  const output=execFileSync("npx",["convex","run","--deployment-name","impressive-roadrunner-997",
    "eval/draftStudio:run",JSON.stringify({mp4})],{encoding:"utf8",timeout:180000});
  const r=JSON.parse(output);
  console.log(JSON.stringify(r,null,2));
  assert.equal(r.bodies.length,1);
  assert.equal(r.guide?.kind,"edit");
  assert.ok(r.guide.steps.length>=2,"Need at least two distinct cuts");
  assert.ok(r.costs.some(c=>c.vendor==="gemini" && c.ok!==false));
  assert.ok(r.costs.some(c=>c.kind.includes("edit_guide") && c.ok!==false));
  for (const step of r.guide.steps) {
    assert.ok(r.beats.some(b=>b.scene===step.scene && b.start===step.start && b.end===step.end));
    if (step.start===undefined) continue;
    assert.ok(step.start>=0 && step.end<=duration && step.start<step.end);
    const names = ["red","blue","yellow","green"];
    for(const [i,c] of names.entries()) if(step.scene.toLowerCase().includes(c))
      assert.ok(step.start>=i*2-.5,"A named object is absent at the suggested cut");
  }
}
