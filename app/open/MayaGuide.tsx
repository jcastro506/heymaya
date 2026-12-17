import Link from "next/link";
import type { Guide, AppCallback } from "@/lib/appHandoff";
import { MayaMark } from "../landing/Identity";
import { Arrow, Site } from "../landing/Site";
import "./guide.css";

const pages = {
  calendar: {
    title: "Choose a calendar in Maya.",
    path: ["You", "Settings", "Your calendar"],
    note: "Tap the gear on You. Choose an iPhone calendar or connect Google Calendar. Review what you’ll share before allowing access. You can skip this and still plan a shoot.",
  },
  today: {
    title: "Pick up your video.",
    path: ["Today"],
    note: "Look here for your next step and any upcoming sessions. If you’re looking for a different video, try Ideas.",
  },
  plan: {
    title: "Find your filming plans.",
    path: ["Today"],
    note: "Check for upcoming sessions. If you don’t see a time you discussed, ask Maya in Messages which times are booked.",
  },
  ideas: {
    title: "Find your next idea.",
    path: ["Ideas", "For you"],
    note: "Start with a video in progress or look for a suggestion. Tap Saved for ideas you bookmarked or set aside.",
  },
  idea: {
    title: "Find the idea from your text.",
    path: ["Ideas"],
    note: "Tap the original link in Messages after signing in. If it opens here again, look in For you, Saved or History. This page can’t show your private idea.",
  },
  post: {
    title: "Find the post from your text.",
    path: ["Today"],
    note: "After signing in, tap the original link in Messages again. You can also look under Your numbers or Past numbers if Maya has data for the post.",
  },
  lane: {
    title: "See who Maya watches.",
    path: ["You", "Watchlist"],
    note: "See which accounts are on your list and when Maya last checked. To change the list, text Maya the TikTok handle and ask her to watch it or stop.",
  },
  results: {
    title: "Check your numbers.",
    path: ["Today"],
    note: "Look for Your numbers or Past numbers. You’ll only see this section when Maya has post data to show.",
  },
  you: {
    title: "Review your preferences.",
    path: ["You"],
    note: "Choose Messages to change your pace, or Filming & memory to review your instructions and filming preferences.",
  },
  settings: {
    title: "Find your settings.",
    path: ["You", "Settings"],
    note: "Tap the gear on You to review your accounts, calendar and plan. You can also change when Maya texts you.",
  },
  tiktok: {
    title: "Check your TikTok connection.",
    path: ["You", "Settings", "Your accounts"],
    note: "Tap the gear on You. Check which TikTok account is listed. If you’re still getting started, return to setup to check the connection or continue without TikTok.",
  },
  billing: {
    title: "Check your plan in Maya.",
    path: ["You", "Settings", "Plan"],
    note: "Tap the gear on You to check your current plan. If you’re unsure whether a payment went through, contact support before trying again.",
  },
  gmail: {
    title: "Check Gmail in Maya.",
    path: ["Deals"],
    note: "This page can’t verify a connection. If your plan offers Gmail, look for the sending address in Deals or start again there. In the creator beta, you send your own drafts without linking a mailbox.",
  },
  deals: {
    title: "See your opportunities.",
    path: ["Deals"],
    note: "Review any matches in the app. Check the original source and requirements before deciding whether to apply or send a pitch.",
  },
  help: {
    title: "This link didn’t open Maya.",
    path: ["Today"],
    note: "If you came from Messages, try the original link again after signing in. If it still opens here, tell support which screen you were expecting. Keep the link private.",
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
            ? "Return to Maya on the iPhone you started with. This page can’t confirm whether anything changed."
            : "Open Maya on your iPhone. If asked, sign in with your usual account."}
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
