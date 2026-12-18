import Link from "next/link";
import type { Guide, AppCallback } from "@/lib/appHandoff";
import { MayaMark } from "../landing/Identity";
import { Arrow, Site } from "../landing/Site";
import "./guide.css";

const pages = {
  calendar: {
    title: "Choose a calendar in Maya.",
    path: ["You", "Settings", "Your calendar"],
    note: "Choose an iPhone calendar or connect Google Calendar. Review access first. You can skip this.",
  },
  today: {
    title: "Pick up your video.",
    path: ["Today"],
    note: "Find your next step and upcoming shoots. For another video, open Ideas.",
  },
  plan: {
    title: "Find your filming plans.",
    path: ["Today"],
    note: "Check upcoming sessions. For help confirming a time, text Maya.",
  },
  ideas: {
    title: "Find your next idea.",
    path: ["Ideas", "For you"],
    note: "Pick a video or tap Saved for bookmarks.",
  },
  idea: {
    title: "Find the idea from your text.",
    path: ["Ideas"],
    note: "Tap the original link in Messages again. If needed, check For you, Saved or History. Private ideas stay in the app.",
  },
  post: {
    title: "Find the post from your text.",
    path: ["Today"],
    note: "Tap the original link in Messages again, or check your post numbers in Today.",
  },
  lane: {
    title: "See who Maya watches.",
    path: ["You", "Watchlist"],
    note: "Text Maya a TikTok handle to add or remove it.",
  },
  results: {
    title: "Check your numbers.",
    path: ["Today"],
    note: "Post results appear here when available.",
  },
  you: {
    title: "Review your preferences.",
    path: ["You"],
    note: "Choose Messages for check-ins or Filming & memory for preferences.",
  },
  settings: {
    title: "Find your settings.",
    path: ["You", "Settings"],
    note: "Tap the gear on You for accounts, calendar, plan and text preferences.",
  },
  tiktok: {
    title: "Check your TikTok connection.",
    path: ["You", "Settings", "Your accounts"],
    note: "Check the listed account. Connect or retry here when you want post results.",
  },
  billing: {
    title: "Check your plan in Maya.",
    path: ["You", "Settings", "Plan"],
    note: "Check your plan. If a payment is unclear, contact support before trying again.",
  },
  gmail: {
    title: "Check Gmail in Maya.",
    path: ["Deals"],
    note: "Check your sending address in Deals if your plan supports Gmail. In the beta, send drafts without linking a mailbox.",
  },
  deals: {
    title: "See your opportunities.",
    path: ["Deals"],
    note: "Check the source and requirements before you apply or pitch.",
  },
  help: {
    title: "This link didn’t open Maya.",
    path: ["Today"],
    note: "Try the original text link again. Still stuck? Tell support which screen you expected. Keep the link private.",
  },
} satisfies Record<Guide, { title: string; path: string[]; note: string }>;

export function MayaGuide({ guide, handoff }: { guide: Guide; handoff?: AppCallback }) {
  const page = pages[guide];
  return (
    <Site privateLink>
      <article className="site-width app-guide">
        <p className="site-label">{handoff ? "Back to the app" : "Maya for iPhone"}</p>
        <h1>{page.title}</h1>
        <p className="guide-intro">
          {handoff
            ? "Check Maya on your original iPhone. This page can’t confirm a change."
            : "Open Maya on your iPhone and sign in."}
        </p>
        {handoff && (
          <a className="primary-action" href={handoff}>
            Back to Maya on iPhone <Arrow />
          </a>
        )}
        <div className="guide-path">
          <ol aria-label="Where to go in Maya">
            {page.path.map((step, index) => (
              <li key={step}>
                {index ? <Arrow /> : <MayaMark />}
                {step}
              </li>
            ))}
          </ol>
          <p>{page.note}</p>
        </div>
        <p className="guide-help">
          Need the app?{" "}
          <Link href="/join" prefetch={false}>
            See invitation steps
          </Link>
          .
        </p>
      </article>
    </Site>
  );
}
