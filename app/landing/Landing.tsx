import Link from "next/link";
import { appLink } from "@/lib/appLink";
import { siteCounters } from "@/lib/siteConfig";
import { Arrow, Site } from "./Site";
import { MayaMark } from "./Identity";
import { pilot } from "./platformCopy";
import { PhoneScene, ShotList } from "./Screens";
import { ExampleEdit } from "./ExampleEdit";
import { Opportunity } from "./Opportunity";

const questions = [
  [
    "Can I start from zero?",
    "Yes. No followers needed. Pick something you can film today. You can skip linking TikTok and keep your face off camera.",
  ],
  [
    "What goes in Messages?",
    "Text Maya questions, public TikTok links or up to four short clips at once. The iPhone app keeps your shot lists, edits and brand matches. You make the edit. Maya never posts for you.",
  ],
  [
    "How does Maya learn my style?",
    "She can remember filming preferences like “hands only”. Share how a post did and she can suggest what to test next. Views alone can’t tell her why it worked. Review or clear memories in the app.",
  ],
  [
    "Can I choose how often she texts?",
    "Yes. The default is up to three check-ins a week, plus replies and reminders you request. Set quiet hours or choose “Only when I ask”. Reply STOP to pause check-ins and reminders. Message and data rates may apply.",
  ],
  [
    "What can Maya see?",
    "What you share and public posts. Linking TikTok for more stats and granting calendar access for planning are optional.",
  ],
  [
    "How do brand matches work?",
    "Pick a topic in Deals. Check once or weekly. Maya looks at selected official pages and flags unknown terms. Results stay in the app. For email pitches, open a draft in Mail or Gmail if it’s your default. You decide whether to send. Maya doesn’t read your inbox.",
  ],
];

export default function Landing() {
  const paused = appLink().kind === "paused";
  return (
    <Site page="visit">
      <section className="site-width site-hero" aria-labelledby="site-title">
        <div className="hero-text">
          <h1 id="site-title">
            Your TikTok
            <br />{" "}
            <em>
              assistant.
              <svg viewBox="0 0 240 17" preserveAspectRatio="none" aria-hidden="true">
                <path
                  d="M4 14Q99-2 236 7M46 16Q107 6 208 12"
                  stroke="currentColor"
                  fill="none"
                  strokeWidth="5"
                  strokeLinecap="round"
                />
              </svg>
            </em>
          </h1>
          <p className="hero-lede">
            Text Maya for your first video idea, feedback on your rough cut and brands worth pitching.
          </p>
          <div className="hero-actions">
            <a className="primary-action" href="#example">
              Try a sample edit <Arrow direction="down" />
            </a>
          </div>
          <p className="fine">{paused ? "Invitations are paused." : "iPhone + Messages · Free by invitation"}</p>
        </div>
        <PhoneScene />
      </section>

      <section id="example" className="example-band" aria-labelledby="example-title">
        <div className="site-width">
          <ExampleEdit measured={!!siteCounters()}>
            <ShotList />
          </ExampleEdit>
        </div>
      </section>

      <Opportunity />

      <section id="beta" className="site-width invitation" aria-labelledby="beta-title">
        <div>
          <h2 id="beta-title">{paused ? "Invitations are paused." : "A beta for 50 creators."}</h2>
          <p>
            iPhone with iOS 18 or later. U.S. number. Ages 18 and up.
            <br /> {pilot.terms}
          </p>
          <Link className="primary-action" href="/join" prefetch={false}>
            {paused ? "Check access" : "I have an invite"} <Arrow />
          </Link>
        </div>
        <MayaMark reversed />
      </section>

      <section id="faq" className="site-width questions" aria-labelledby="questions-title">
        <div>
          <h2 id="questions-title">Questions?</h2>
          <Link prefetch={false} className="plain-action" href="/support">
            Get support <Arrow />
          </Link>
        </div>
        <div className="answers">
          {questions.map(([q, a]) => (
            <details key={q}>
              <summary>{q}</summary>
              <p>{a}</p>
            </details>
          ))}
        </div>
      </section>
    </Site>
  );
}
