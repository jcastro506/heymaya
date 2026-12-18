// Original stop-motion sets. No fonts, stock assets, camera input or audio.
// Only the three freshly encoded movies can become inputs to the studio.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";
import sharp from "sharp";

const W = 360, H = 640, FPS = 12, SECONDS = 8, FRAMES = SECONDS * FPS;
const BYTES = W * H * 3;
const clamp = x => Math.max(0, Math.min(1, x));
const ease = x => (x = clamp(x), x * x * (3 - 2 * x));
const sampleTimes = [0, 30, 36, 42, 48, 54, 63, 70, 75, 81, 86, 93].map(i => i/FPS);

function frame(defs, art) {
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="360" height="640">
    <defs>${defs}</defs>${art}</svg>`);
}

function arch(t) {
  const near = t < 4.75;
  const x = near ? -38 + (t - 2.5) * 218 : 398 - (t - 5) * 174.4;
  const r = near ? 34 : 26;
  const y = near ? 411 : 353;
  const marble = x < -r || x > W + r ? "" : `
    <ellipse cx="${x}" cy="${y+r}" rx="${r*1.14}" ry="7" fill="#574335" opacity=".17"/>
    <circle cx="${x}" cy="${y}" r="${r}" fill="url(#ruby)"/>
    <g transform="translate(${x} ${y}) rotate(${x*57.3/r})">
      <circle cx="0" cy="${-r*.62}" r="${r*.14}" fill="#ffdac4"/>
    </g>`;
  const gateway = `
    <path d="M62 416V272a118 118 0 0 1 236 0v144h-76V272a42 42 0 0 0-84 0v144Z" fill="#14525c"/>
    <path d="M62 401V272a118 118 0 0 1 236 0v129h-76V272a42 42 0 0 0-84 0v129Z" fill="url(#teal)"/>
    <path d="M72 265a108 108 0 0 1 216 0" fill="none" stroke="#98dbc5" stroke-width="3"/>
    <path d="M62 370h76m84 0h76" stroke="#8fd5c7" stroke-width="5"/>`;
  return frame(`
    <linearGradient id="teal" x2="0" y2="1"><stop stop-color="#64c6b6"/><stop offset="1" stop-color="#157783"/></linearGradient>
    <radialGradient id="ruby" cx=".32" cy=".24" r=".8"><stop stop-color="#ff7247"/><stop offset=".5" stop-color="#f03829"/><stop offset="1" stop-color="#aa1535"/></radialGradient>`,
    `<rect width="360" height="640" fill="#fff3dc"/>
    <rect y="308" width="360" height="332" fill="#f2dfc2"/>
    <ellipse cx="184" cy="409" rx="144" ry="19" fill="#574335" opacity=".13"/>
    <path d="M0 477h360" stroke="#fff5db" stroke-width="6"/>
    ${near ? gateway + marble : marble + gateway}`);
}

function points(n, outer, inner) {
  return Array.from({ length: n*2 }, (_, i) => {
    const a = i * Math.PI / n, r = i % 2 ? inner : outer;
    return `${r * Math.sin(a)},${-r * Math.cos(a)}`;
  }).join(" ");
}

function theater(t) {
  const open = ease(t - 4.25);
  const lift = ease((t - 5.3)/1.5);
  const twinkle = [[86,190],[277,374],[93,389],[241,164]].map(([x,y], i) =>
    `<polygon points="${points(4,16,4)}" fill="#fffcef"
      transform="translate(${x} ${y}) scale(${lift*(.64+.35*Math.sin(7*t+i*1.5))})"/>`).join("");
  const door = `<rect width="180" height="640" fill="url(#door)"/>
    <rect x="23" y="72" width="130" height="490" rx="56" stroke="#b44345" stroke-width="7" fill="none"/>
    <circle cx="148" cy="332" r="17" fill="#9e3f50"/>
    <circle cx="148" cy="327" r="17" fill="#ffe4d3"/>
    <rect x="177" width="3" height="640" fill="#973543"/>`;
  const star = points(5,103,51);
  return frame(`<linearGradient id="door" x2="0" y2="1"><stop stop-color="#ff9174"/><stop offset="1" stop-color="#cf4950"/></linearGradient>
    <linearGradient id="gold" x2=".35" y2="1"><stop stop-color="#ffed61"/><stop offset="1" stop-color="#ffac17"/></linearGradient>`,
    `<rect width="360" height="640" fill="#172a52"/>
    <circle cx="180" cy="311" r="142" fill="#233d71"/>
    <ellipse cx="180" cy="453" rx="72" ry="11" fill="#131f4d"/>
    <g transform="translate(180 ${339-51*lift}) rotate(${-12+24*lift})">
      <polygon transform="translate(0 8)" points="${star}" fill="#df6723"/>
      <polygon points="${star}" stroke="#fff090" stroke-width="4" stroke-linejoin="round" fill="url(#gold)"/>
    </g>${twinkle}
    <g transform="translate(${-145*open} 0)">${door}</g>
    <g transform="translate(${360+145*open} 0) scale(-1 1)">${door}</g>`);
}

// Encode the two performances of the theater in opposite frame order.
// Reverse the RGB input, not the interpretation recorded by the watcher.
async function render(draw) {
  const raw = Buffer.allocUnsafe(FRAMES * BYTES);
  let previous;
  for (let i=0; i<FRAMES; i++) {
    const svg = draw(i/FPS);
    if (previous?.equals(svg)) raw.copy(raw, i*BYTES, (i-1)*BYTES, i*BYTES);
    else {
      const pixels = await sharp(svg).removeAlpha().raw().toBuffer();
      assert.equal(pixels.length, BYTES);
      pixels.copy(raw, i*BYTES);
    }
    previous = svg;
  }
  return raw;
}

const command = (bin, args, input) => execFileSync(bin, args, {
  input, maxBuffer: 8 * 1024 * 1024,
  // No application secrets in renderer or encoder subprocesses.
  env: { PATH: process.env.PATH, LC_ALL: "C" },
});
const ff = ["-v","error","-nostdin","-threads","1","-filter_threads","1"];
const shape = `${W}x${H}`;

function encode(dir, slot, raw) {
  const file = join(dir, `take-${slot}.mp4`);
  command("ffmpeg", [...ff,"-n","-f","rawvideo","-s",shape,"-pix_fmt","rgb24","-r",String(FPS),"-i","pipe:0",
    "-an","-map_metadata","-1","-vf",slot===4 ? "reverse" : "null","-vcodec","libx264","-threads","1",
    "-crf","22","-pix_fmt","yuv420p","-movflags","+faststart",file],raw);
  const info = JSON.parse(command("ffprobe", ["-v","error","-show_streams","-of","json",file]));
  assert.equal(info.streams.length, 1);
  const [s] = info.streams;
  assert.deepEqual([s.codec_name,s.width,s.height,s.pix_fmt,+s.nb_frames,+s.duration],
    ["h264",W,H,"yuv420p",FRAMES,SECONDS]);
  const video = readFileSync(file);
  assert.ok(video.length <= 80_000);
  const sha256 = createHash("sha256").update(video).digest("hex");
  const frames = command("ffmpeg", [...ff,"-i",file,"-vf","scale=90:160:flags=area",
    "-pix_fmt","rgb24","-f","rawvideo","-threads","1","pipe:1"]);
  assert.equal(frames.length, FRAMES * 90*160*3);
  return { slot, video, sha256, frames };
}

// Check what survived encoding independently of the shot script. Detect the
// marble and star by hue in the decoded video, never by MP4 metadata.
function samples(frames, slot) {
  const result = [];
  for (let i=0; i<FRAMES; i++) {
    let count = 0, x = 0, y = 0;
    for (let p=0; p<90*160; p++) {
      const idx = (i*90*160+p)*3;
      const r=frames[idx], g=frames[idx+1], b=frames[idx+2];
      if (!(slot===1 ? r>150 && g<95 && b<90 : r>195 && g>155 && b<130)) continue;
      count++; x+=p%90; y+=Math.floor(p/90);
    }
    result.push({ n: count, x: count ? Math.round(x/count) : null, y: count ? Math.round(y/count) : null });
  }
  return result;
}

export async function makeFixtures(dir) {
  sharp.concurrency(1);
  const takes = [encode(dir, 1, await render(arch))];
  const second = await render(theater);
  takes.push(encode(dir, 3, second), encode(dir, 4, second));
  const [a,b,c] = takes.map(take => samples(take.frames,take.slot));
  const at = t => a[Math.round(t*FPS)];
  assert.ok(a.slice(0,30).every(p => p.n===0), "The opening must be empty.");
  assert.ok(at(3).x < at(3.5).x && at(3.5).x < at(4).x && at(3.5).n > 170, "Near pass missing.");
  assert.ok(at(5.33).x > at(6.25).x && at(6.25).x > at(7.17).x && at(6.25).y < at(3.5).y, "Far pass missing.");
  assert.ok(at(5.83).n < 6 && at(6.75).n < 6, "Rear pass should go behind each column.");
  assert.ok(b.slice(0,51).every(p=>!p.n) && b[66].n>500 && c[0].n>500 && c[48].n===0, "Door timing changed.");
  assert.ok(b.every((p,i)=>Math.abs(p.n-c[FRAMES-1-i].n)<60), "The two reveals must be temporal inverses.");
  const tiles = takes.flatMap(({ frames }, row) => sampleTimes.map((t,col) => {
    const size=90*160*3, start=t*FPS*size;
    return {input:frames.subarray(start,start+size),raw:{width:90,height:160,channels:3},left:col*90,top:row*160};
  }));
  await sharp({create:{width:90*sampleTimes.length,height:480,channels:3,background:"#fff"}})
    .composite(tiles).png().toFile(join(dir, "frames.png"));
  const manifest = {
    frames: FRAMES, fps: FPS, seconds: SECONDS, sampleTimes,
    encoder: command("ffmpeg", ["-version"]).toString().split("\n")[0],
    renderer: sharp.versions.rsvg, fault: {slot:2,status:503},
    takes: takes.map(({slot,sha256,video},i) => ({slot,sha256,bytes:video.length,
      objectPixels:[a,b,c][i].map(p=>p.n)})),
  };
  writeFileSync(join(dir,"manifest.json"), JSON.stringify(manifest,null,2) + "\n");
  return takes.map(({slot,video}) => ({slot,video}));
}
