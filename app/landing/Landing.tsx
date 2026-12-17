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
    "Do I need a following?",
    "No. You can start with your first video and skip connecting TikTok. Pick a subject, how much time you have and whether you want to show your face.",
  ],
  [
    "What goes in the app and what do I text?",
    "Use the iPhone app for your shot lists, current projects and edit notes. Text questions, public TikTok links and the clips you want Maya to watch in Messages. Try up to four short clips at a time.",
  ],
  [
    "How often will Maya text me?",
    "After setup, the default is up to three check-ins a week, plus replies and reminders you request. You can set quiet hours or choose “Only when I ask”. Reply STOP to pause check-ins and reminders. Message and data rates may apply.",
  ],
  [
    "What can Maya see?",
    "Maya uses what you share and can look up public posts. Linking TikTok for more stats or giving calendar access to plan shoots is optional. You choose which clips to send.",
  ],
  [
    "Can she help with brand work?",
    "Yes. If you’re interested, explore matches in the app or share an offer for a second look. Maya can help draft a pitch. You decide whether to send it from your own mail app. No inbox access is required.",
  ],
  [
    "Does it cost anything?",
    "One invitation includes all features in the beta, including help with brand work. There’s no card, trial countdown or automatic charge. A future paid plan would be a separate choice.",
  ],
] as const;

export default function Landing() {
  const paused = appLink().kind === "paused";
  return (
    <Site page="visit">
      <section className="site-width site-hero" aria-labelledby="site-title">
        <div className="hero-text">
          <p className="site-label hero-kicker">For your first post and beyond</p>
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
            Text Maya what you have time for. She’ll help you pick an idea, plan the shots and watch your rough cut to
            suggest one edit.
          </p>
          <div className="hero-actions">
            <a className="primary-action" href="#example">
              Try a sample edit <Arrow direction="down" />
            </a>
            <a className="plain-action" href="#beta">
              About the beta
            </a>
          </div>
          <p className="fine">
            {paused ? "New invitations are paused." : "iPhone + Messages · Free by invitation · 18+"}
          </p>
        </div>
        <PhoneScene />
      </section>

      <section id="example" className="example-band" aria-labelledby="example-title">
        <div className="site-width">
          <ExampleEdit measured={!!siteCounters()} />
        </div>
      </section>

      <section className="site-width continuity" aria-labelledby="continuity-title">
        <div>
          <p className="site-label">Inside the iPhone app</p>
          <h2 id="continuity-title">
            Pick up where <br />
            you left off.
          </h2>
          <p>
            Start in Messages. Today keeps your shot list in filming order, so you only make the coffee once. Come back
            to Maya’s notes when you’re ready to edit.
          </p>
          <h3>Coming back after a break?</h3>
          <p>
            Save “hands only” and ten minutes as your filming preferences. Maya can use them for your next idea, even if
            it’s been a while. Set check-ins to “Only when I ask” whenever you want some space.
          </p>
          <h3>Once you’ve posted</h3>
          <p>
            Mark the project posted. If you share the results, Maya can help you decide what to test next. For the
            coffee video, try a second cut that opens on the clink of ice. Views alone can’t tell you which opening held
            attention.
          </p>
        </div>
        <ShotList />
      </section>

      <Opportunity />

      <section id="beta" className="site-width invitation" aria-labelledby="beta-title">
        <div>
          <p className="site-label">Creator beta · No followers needed</p>
          <h2 id="beta-title">{paused ? "Invitations are paused." : "One invite. All of Maya."}</h2>
          <p>
            We’re starting with 50 creators. You’ll need an iPhone with iOS 18 or later, a U.S. number and an
            invitation. Ages 18 and up. {pilot.terms}
          </p>
          <Link className="primary-action" href="/join" prefetch={false}>
            {paused ? "Check access" : "I have an invite"} <Arrow />
          </Link>
        </div>
        <MayaMark reversed />
      </section>

      <section id="faq" className="site-width questions" aria-labelledby="questions-title">
        <div>
          <p className="site-label">Before you join</p>
          <h2 id="questions-title">Questions?</h2>
          <Link className="plain-action" href="/support">
            Get support <Arrow />
          </Link>
        </div>
        <div>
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
