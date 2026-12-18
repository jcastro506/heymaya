import Link from "next/link";
import { Article, Contact } from "../landing/Site";
import { siteMetadata } from "../landing/siteMetadata";

export const metadata = siteMetadata(
  "/support",
  "Maya support",
  "Help with an invitation, pairing Messages, feedback on clips, quiet hours and account controls on iPhone.",
);

export default function Support() {
  // Keep link targets inside details so a browser can reveal the answer directly.
  return (
    <Article label="Maya for iPhone" title="How can we help?">
      <div className="answers">
        <details>
          <summary>My invitation won’t work</summary>
          <p id="invitation">
            <Link prefetch={false} href="/join">
              Install Maya
            </Link>{" "}
            and sign in to the account you want to keep. Enter your single-use code in the app. If it’s expired, access
            is paused or you see a payment screen, stop and contact the sender.
          </p>
        </details>
        <details>
          <summary>A text link opened in my browser</summary>
          <p id="links">
            Sign in to Maya with the account you paired with Messages. Tap the original link again. Still here? Open
            Ideas for videos, Today for sessions and results, or Deals for opportunities.
          </p>
          <p>
            After connecting an account or changing a plan, check the result in Settings. A link alone can’t verify a
            change. Keep the link private.
          </p>
        </details>
        <details>
          <summary>Messages won’t pair</summary>
          <p id="pairing">
            On your iPhone, open Messages from Maya. Send the draft from your U.S. number with the code intact. Opening
            the draft alone won’t pair your phone. If the code expired, try again from Maya.
          </p>
        </details>
        <details>
          <summary>Maya didn’t get my clip</summary>
          <p id="clips">
            For feedback, send up to four short clips together in Messages. Maya suggests cuts and leaves your files
            untouched. If a clip won’t play, try a smaller export or share a public TikTok link.
          </p>
        </details>
        <details>
          <summary>I want fewer texts</summary>
          <p id="texts">
            In You, open Messages and choose <strong>Only when I ask</strong>. You’ll still get replies and requested
            reminders.
          </p>
          <p>
            Reply <strong>STOP</strong> to pause check-ins and reminders. Send <strong>RESUME</strong> from your paired
            number to restart. Signing out won’t stop texts. Message and data rates may apply.
          </p>
        </details>
        <details>
          <summary>I want to change my calendar</summary>
          <p id="calendar">
            Tap the gear in You, then Your calendar. Connect or disconnect an iPhone or Google calendar there. Review
            the permissions before connecting. Disconnecting your iPhone calendar clears shared busy times. Booked
            sessions stay on your calendar.
          </p>
        </details>
        <details>
          <summary>I have a subscription</summary>
          <p id="billing">Check Your plan in Settings. An invitation doesn’t change an existing paid subscription.</p>
        </details>
        <details>
          <summary>Export my data or delete my account</summary>
          <p id="account">
            In You, open Settings. Request a copy of your data before choosing <strong>Delete account</strong>.
            Confirming deletion is permanent. See{" "}
            <Link prefetch={false} href="/privacy#retention">
              what gets removed
            </Link>
            .
          </p>
        </details>
      </div>
      <p className="reach-us">
        Still stuck? <a href="#contact">Ask a person</a>
      </p>
      <aside className="article-note" id="contact">
        <h2>Contact support</h2>
        <p>Include your iOS version, the step that failed and any error with personal details removed.</p>
        <p>
          <Contact />
        </p>
      </aside>
    </Article>
  );
}
