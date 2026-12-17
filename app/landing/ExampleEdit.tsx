"use client";

import { memo, useEffect, useRef, useState, type CSSProperties } from "react";
import { countOnce } from "../analytics";
import { CoffeeScene } from "./CoffeeScene";

const Still = memo(CoffeeScene);
const length = 8;
const shots = [
  {
    at: 0,
    preview: 1.2,
    title: "Give us a glimpse.",
    note: "Start close on the first curl of milk. Cut before it spreads.",
    alt: "A close-up of a white curl in dark coffee.",
  },
  {
    at: 2,
    preview: 3,
    title: "Go back one step.",
    note: "Keep the clink of the ice. Skip the whole walk to the freezer.",
    alt: "Ice falls into an empty glass.",
  },
  {
    at: 4,
    preview: 6.5,
    title: "Finish the pour.",
    note: "Use the same clip again, this time until the swirl fills the glass.",
    alt: "The milk spreads through the coffee until the glass fills with caramel swirls.",
  },
];
const clamp = (n: number) => Math.min(1, Math.max(n, 0));
const time = (n: number) => "0:0" + Math.floor(n);

/** One illustrated sample assembled for the website. It never reads the
 * visitor's camera, uploads a file or calls a model. Play only on request. */
export function ExampleEdit({ measured }: { measured: boolean }) {
  const [ready, setReady] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [position, setPosition] = useState(0);
  const current = useRef(0);
  const active = position < 2 ? 0 : position < 4 ? 1 : 2;
  const sceneTime = position - shots[active].at;
  const seen = () => {
    if (measured) countOnce("try_edit");
  };

  function seek(seconds: number) {
    setPlaying(false);
    current.current = seconds;
    setPosition(seconds);
    seen();
  }

  function toggle() {
    if (current.current >= length) seek(0);
    setPlaying(!playing);
    seen();
  }

  useEffect(() => {
    let mounted = true;
    queueMicrotask(() => {
      if (mounted) setReady(true);
    });
    function pause() {
      if (document.hidden) setPlaying(false);
    }
    document.addEventListener("visibilitychange", pause);
    return () => {
      mounted = false;
      document.removeEventListener("visibilitychange", pause);
    };
  }, []);

  useEffect(() => {
    if (!playing) return;
    const started = performance.now() - current.current * 1000;
    let frame: number;
    function tick(now: number) {
      const next = Math.min(length, Math.max(0, (now - started) / 1000));
      current.current = next;
      setPosition(next);
      if (next < length) frame = requestAnimationFrame(tick);
      else setPlaying(false);
    }
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing]);

  const progress = clamp(active === 0 ? 0.22 + sceneTime * 0.16 : 0.54 + sceneTime * 0.15);
  const fall = clamp(sceneTime / 0.7);
  const second = clamp((sceneTime - 0.35) / 0.85);
  const frameStyle = {
    "--elapsed": (100 * position) / length + "%",
    "--swirl": progress,
    "--fall": (Math.pow(fall, 2) - 1) * 360 + "px",
    "--drop": (Math.pow(second, 2) - 1) * 360 + "px",
    "--stream": active === 2 ? clamp((3.2 - sceneTime) * 2) : 1,
    "--lighten": active === 2 ? clamp((sceneTime - 1) * 0.32) : 0,
  } as CSSProperties;

  return (
    <div className="sample-edit" data-ready={ready}>
      <div className="edit-preview" style={frameStyle}>
        <div className={"edit-frame cut-" + active} role="img" aria-label={shots[active].alt}>
          <Still />
          <span className="shot-chip" aria-hidden="true">
            0{active + 1} / 03
          </span>
        </div>
        <div className="playback">
          <button
            type="button"
            className="play-toggle"
            onClick={toggle}
            aria-label={playing ? "Pause edit" : position >= length ? "Replay edit" : "Play edit"}
          >
            <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true" fill="currentColor">
              <path
                d={playing ? "M3 3h5v14H3zm9 0h5v14h-5z" : "M4 2.7q0-1.5 1.4-.7L18 9q1.6 1 0 2L5.4 18q-1.4.8-1.4-.7Z"}
              />
            </svg>
          </button>
          <input
            type="range"
            min="0"
            max={length}
            step=".1"
            value={position}
            aria-label="Edit playhead"
            aria-valuetext={position.toFixed(1) + " seconds"}
            onChange={(e) => seek(Number(e.target.value))}
          />
          <time>{time(position)} / 0:08</time>
        </div>
      </div>
      <div className="edit-copy">
        <p className="site-label">How it works</p>
        <h2 id="example-title">
          One coffee.
          <br /> Three shots.
        </h2>
        <p>
          Film the ice and the milk pour. Send both clips in Messages and ask “where would you cut?” See how one clip
          works twice in this silent, illustrated example.
        </p>
        <ol className="cut-notes" aria-label="Maya’s edit notes">
          {shots.map((shot, i) => (
            <li key={shot.at}>
              <button type="button" onClick={() => seek(shot.preview)} aria-pressed={active === i} disabled={!ready}>
                <span className="cut-time">{time(shot.at)}</span>
                <span>
                  <b>{shot.title}</b> <span>{shot.note}</span>
                </span>
              </button>
            </li>
          ))}
        </ol>
        <p className="fine">You make the edit and decide when to post. Maya never posts for you.</p>
      </div>
    </div>
  );
}
