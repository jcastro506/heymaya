import { MayaMark } from "./Identity";
import { CoffeeScene } from "./CoffeeScene";

/** Illustrated example. All messages are static and readable without JS. */
export function PhoneScene() {
  return (
    <figure className="story-art" aria-label="An example conversation about making an iced coffee video">
      <div className="story-orbit" aria-hidden="true" />
      <svg className="story-sparks" viewBox="0 0 560 588" fill="none" aria-hidden="true">
        <path
          d="m43 89-4 12q-2 7-10 9l-12 4 12 4q8 2 10 10l4 12 4-12q3-8 10-10l12-4-12-4q-7-2-10-9z"
          fill="var(--purple)"
        />
        <path
          d="M112 45q13 11 18 41M147 30q3 15 2 35M184 37q-9 10-14 31"
          stroke="var(--coral)"
          strokeLinecap="round"
          strokeWidth="5"
        />
        <path
          d="M445 534q29-9 44-29m-7 39q21-7 34-22m-2 32 15-11"
          stroke="var(--purple)"
          strokeLinecap="round"
          strokeWidth="5"
        />
      </svg>
      <div className="instant" aria-hidden="true">
        <CoffeeScene />
        <div>
          07:48 AM <span>take 01</span>
        </div>
      </div>
      <div className="device">
        <div className="display">
          <div className="status" aria-hidden="true">
            <b>9:41</b>
            <svg width="51" height="13" viewBox="0 0 51 13">
              <path d="M1 10V8m4 2V6m4 4V4m4 6V2" stroke="currentColor" strokeWidth="2.7" strokeLinecap="round" />
              <path
                d="M18 4q6-6 12 0m-10 2q4-4 8 0m-6 2q2-2 4 0l-2 2z"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
              />
              <rect x="33" y="2" width="16" height="9" rx="2.5" stroke="currentColor" fill="none" />
              <rect x="34.5" y="3.5" width="13" height="6" rx="1" fill="currentColor" />
            </svg>
          </div>
          <div className="contact-head">
            <div className="contact-avatar">
              <MayaMark />
            </div>
            <b>Maya</b>
          </div>
          <div className="sample-thread">
            <small>Messages</small>
            <p className="from-me">
              <span className="sr-only">You. </span>10 mins. ice, coffee, milk. no face today. ideas?
            </p>
            <p className="from-maya">
              <span className="sr-only">Maya. </span>record ice hitting the glass, then the milk pour. cut on the first
              swirl.
            </p>
            <p className="from-me">
              <span className="sr-only">You. </span>wait, why cut there?
            </p>
            <p className="from-maya">
              <span className="sr-only">Maya. </span>that peek makes me want to see the full pour. save it for the end.
            </p>
          </div>
          <div className="compose" aria-hidden="true">
            <span>+</span>
            <span>iMessage</span>
          </div>
        </div>
      </div>
      <figcaption className="sr-only">
        An illustrated example, with a tilted still of milk swirling into a glass of iced coffee.
      </figcaption>
    </figure>
  );
}

export function ShotList() {
  return (
    <figure className="shotlist" aria-label="Example of the Maya iPhone app’s shot list">
      <div className="project-head">
        <span>Today</span>
        <MayaMark />
      </div>
      <div className="project-sheet">
        <div className="project-row">
          <span className="project-state">Filming</span>
          <span>10 min · Hands only</span>
        </div>
        <h3>My iced coffee routine</h3>
        <p>“The part I’d never skip”</p>
        <ol>
          <li>Frame the glass. Film the ice falling in.</li>
          <li>Stop recording. Add the coffee.</li>
          <li>Film the milk pour. Hold until the swirl settles.</li>
        </ol>
      </div>
      <figcaption>Illustrated example of Today</figcaption>
    </figure>
  );
}
