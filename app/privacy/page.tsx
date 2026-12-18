import Link from "next/link";
import { Article, Contact } from "../landing/Site";
import { siteMetadata } from "../landing/siteMetadata";

export const metadata = siteMetadata(
  "/privacy",
  "Privacy at Maya",
  "What Maya uses to help you make TikToks, the connections you control and how to request a copy or delete your account.",
);

export default function Privacy() {
  return (
    <Article label="Creator beta · December 16, 2026" title="Privacy at Maya">
      <p className="article-lede">
        Maya is software. To suggest a shot or review an edit, she uses what you tell her, what you share and the
        accounts you choose to connect.
      </p>
      <p>
        Start with a subject and a few filming preferences if you like. You can use a shot list without connecting
        TikTok, a calendar or an inbox. The beta is for adults 18 and older.
      </p>

      <h2>What you share</h2>
      <ul>
        <li>
          <strong>Account.</strong> We use sign-in details, your name, invitation status and age confirmation to provide
          access. Pairing in Messages connects your phone number and records your choice to receive texts.
        </li>
        <li>
          <strong>Conversation.</strong> We process your messages and Maya’s replies, including the links, screenshots,
          video clips and voice notes you send. A draft can include faces, voices, background details and text. Check
          what’s visible and get permission before sharing someone else’s information.
        </li>
        <li>
          <strong>Your work.</strong> We keep the ideas, shot lists, edit notes and projects you work on. Preferences,
          corrections, reactions and things you tell Maya can inform future suggestions. You can review filming
          preferences and remove saved notes in the app. Removing a note leaves the original conversation and projects
          in place.
        </li>
      </ul>

      <h2>Your accounts and other public posts</h2>
      <p>
        Public TikTok links and accounts can provide captions, clips to analyze, transcripts, public comments, sounds
        and counts. We may reuse public data and observations about how a public video was made across relevant
        requests. Your unpublished clips, private analytics, calendar and personal advice stay separate from that shared
        research.
      </p>
      <p>
        When you connect TikTok, Zernio handles the authorized connection. We can use available account and post metrics
        to compare your own work. Maya doesn’t need your TikTok password. You can also share a screenshot of the
        specific numbers you want help with.
      </p>

      <h2>Optional permissions</h2>
      <ul>
        <li>
          <strong>Calendar.</strong> With permission, Maya can check availability and add or update filming sessions.
          The iPhone connection shares the next 21 days of busy times from one calendar you choose. Personal event
          titles, notes and locations stay on your phone. Maya writes sessions you book there, or to Google Calendar if
          you connect both.
        </li>
        <li>
          <strong>Google Calendar.</strong> This separate connection requests calendar read access and permission to
          manage events. We start with your primary calendar. Maya can check selected calendars from the past day
          through the next three weeks, process short titles, times, links, identifiers, recurrence and all-day status,
          and edit filming sessions. A language model can help classify titles for planning. Calendar access can reveal
          sensitive details. Leave it off if you prefer.
        </li>
        <li>
          <strong>Nearby suggestions.</strong> A city or market you choose can help Maya check relevant events or
          opportunities. You don’t need to give your home address.
        </li>
        <li>
          <strong>Brand work.</strong> If you opt in, Maya can use your work and preferences to suggest leads. We keep
          your choices, saved matches and outcomes you report. In the beta, edits to a sample pitch stay on your screen
          until you copy them or open your mail app. You choose whether to send. Maya doesn’t need inbox access.
          Existing accounts with media kits should review them before publishing. Anyone with the public link can see
          what you publish.
        </li>
      </ul>

      <h2>Who helps run Maya</h2>
      <p>
        Vercel hosts the website, Clerk manages sign-in and Convex stores data and runs the service. Our messaging
        provider, Linq or Claw, and your phone service handle texts and attachments. Stripe processes existing paid
        subscriptions. The invitation-only beta doesn’t ask for payment.
      </p>
      <p>
        ScrapeCreators supplies public post data. Tavily can help check public information. Google’s Gemini models
        analyze media and help retrieve relevant notes. OpenRouter routes text tasks to model providers, including
        Google and Z.ai. Prompts can include relevant conversation, project notes, preferences, descriptions of media
        and account information. We may use other configured models to complete or check a response if one fails. Don’t
        share passwords or verification codes.
      </p>
      <p>
        Before joining the beta, you choose whether to allow AI assistance. This permission is required for Maya to
        reply. Turn it off in <strong>You → Settings → Privacy</strong> to pause replies and new model requests for
        your account. Your saved work stays available. This cannot recall requests already sent. Turning it back on
        does not undo a texting opt-out or enroll you in the optional study.
      </p>

      <h2>What we measure</h2>
      <p>
        We keep operational records such as delivery attempts, errors, model usage and cost to run and troubleshoot
        Maya. You can use Maya without joining the optional study.
      </p>
      <p>
        During the beta, <strong>Settings → Help improve Maya</strong> lets you share progress for 35 days. If you join,
        we record which days you open a brief, work on a video, mark it posted, use Messages or explore opportunities.
        We also count pairing, pauses, delivery and any answers you choose to share. These records are linked to your
        account. They leave out your words, videos, contacts, locations and links. The study dashboard shows group
        results and hides small groups. You can clear either answer or turn the study off to erase your study records at
        any time. Reporting ends after 35 days, when those records are scheduled for deletion. Your projects and
        conversation stay separate.
      </p>
      <p>
        On these public pages we don’t use advertising trackers or session replay. Edits to the fictional pitch on this
        website stay in your browser. Where available, you can opt in to website stats in the footer. This counts
        visits, interactions with the example, views of the invitation page and taps on installation links. The setting
        lasts for the tab. Turn it off there to stop future counts. The counters contain no visitor or account ID, page
        address or message. Our host still receives technical information like your IP address to serve the site.
      </p>

      <h2 id="retention">How long things stay</h2>
      <ul>
        <li>
          Maya stops using private draft files and their watch notes after seven days. Edit guides expire after 30 days.
          The surrounding text conversation is separate.
        </li>
        <li>
          We schedule cleanup of messages after 365 days and calendar event records 90 days after the event starts.
          Cleanup runs in batches, so removal can take longer.
        </li>
        <li>
          Account preferences, projects and information learned from your posts can stay while you have an account.
          Public research can remain available independently.
        </li>
        <li>
          Optional website counts are grouped by week and scheduled for removal 35 days after the week begins. Since
          those totals aren’t linked to you, we can’t single out your past actions.
        </li>
      </ul>

      <h2>Your choices</h2>
      <p>
        Reply STOP to pause check-ins and reminders. Change quiet hours and connections in Settings. You can also turn
        off calendar access in your iPhone settings.
      </p>
      <p>
        Ask for a copy of your account data before deleting your account. In <strong>You</strong>, open Settings and
        choose <strong>Delete account</strong> to start deletion. That removes your account records, including saved
        work, stored messages and associated files, and requests disconnection of linked services. Some steps may need a
        retry. Copies on your device, messages or emails you’ve sent, public posts and records kept separately by
        providers may remain.
      </p>
      <p>
        See{" "}
        <Link prefetch={false} href="/support">
          support
        </Link>{" "}
        for help. <Contact />
      </p>
    </Article>
  );
}
