import Link from "next/link";
import { Article, Contact } from "../landing/Site";
import { siteMetadata } from "../landing/siteMetadata";

export const metadata = siteMetadata(
  "/support",
  "Maya support",
  "Help with an invitation, pairing Messages, editing drafts, quiet hours and account controls on iPhone.",
);

export default function Support() {
  return (
    <Article label="Maya for iPhone" title="How can we help?">
      <p className="article-lede">
        Start with the step you’re on. If you’re still stuck, <a href="#contact">ask a person</a>.
      </p>
      <h2 id="invitation">I have a code but can’t get in</h2>
      <p>
        Follow the <Link href="/join">invitation steps</Link>. Enter the code in the iPhone app while signed in to the
        account you intend to keep. Codes are single-use. If yours has expired, access is paused or you’re asked for a
        card, contact the sender before trying again.
      </p>

      <h2 id="links">A text link opened in my browser</h2>
      <p>
        Open Maya on your iPhone and sign in with the account you paired with Messages. Go back to Messages and tap the
        original link again. If it still opens here, check <strong>Ideas</strong> for your video or{" "}
        <strong>Today</strong> for upcoming sessions and post numbers. For opportunities, open <strong>Deals</strong>.
      </p>
      <p>
        To set up a calendar, tap <strong>You</strong>, then the gear for <strong>Settings</strong>. Under{" "}
        <strong>Your calendar</strong>, choose an iPhone calendar or connect Google Calendar. Review the permissions
        before you decide. A text link alone can’t grant access.
      </p>
      <p>
        A return page after TikTok, calendar or billing setup can’t verify the result. Check the account, calendar or
        plan in Maya. If you need help, <a href="#contact">tell us which step failed</a> without forwarding the link.
      </p>

      <h2>Messages won’t pair</h2>
      <p>
        Use your own iPhone with texting enabled and a U.S. number. Tap <strong>Text Maya</strong> in the app and send
        the prefilled message without changing its code. Opening the composer alone won’t pair your phone. If it’s been
        a while, go back to Maya and try again with a fresh message.
      </p>

      <h2>My clip didn’t come through</h2>
      <p>
        Send a small group of up to four short video clips together in Messages. Keep screenshots separate. Add a
        specific request like “which one would you open with?” If a clip won’t play, try a smaller export. You can also
        share a public TikTok link instead.
      </p>

      <h2 id="texts">I want fewer texts</h2>
      <p>
        Open <strong>You</strong> in the app, then <strong>Messages &amp; quiet hours</strong> in Settings. Choose{" "}
        <strong>Only when I ask</strong> to turn off check-ins. You’ll still get replies and reminders you request.
      </p>
      <p>
        Reply <strong>STOP</strong> to stop check-ins and reminders. Only send <strong>RESUME</strong> from your paired
        number when you want them back. Signing out won’t stop texts. Message and data rates may apply.
      </p>

      <h2>My calendar or profile changed</h2>
      <p>
        Check your connected accounts in Settings. You can disconnect either calendar in Maya. Disconnecting your iPhone
        calendar clears shared busy times and leaves booked sessions in place. Calendar access is optional. You can keep
        a shot list without giving Maya access.
      </p>

      <h2 id="account">I need my data or want to leave</h2>
      <p>
        Request a copy of your data before deleting your account. To delete it, go to <strong>You</strong>, open
        Settings and choose <strong>Delete account</strong>. You’ll be asked to confirm. This can’t be undone. See{" "}
        <Link href="/privacy#retention">what gets removed</Link>.
      </p>
      <p>
        If you have an existing paid plan, use <strong>Your plan</strong> in Settings for billing. An invitation doesn’t
        change a subscription you already have.
      </p>

      <aside className="article-note" id="contact">
        <h2>Ask a person</h2>
        <p>
          Include the step that failed, your iOS version and the wording of any error, with personal details removed.{" "}
          <Contact />
        </p>
      </aside>
    </Article>
  );
}
