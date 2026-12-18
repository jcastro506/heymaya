import Link from "next/link";
import { Article } from "../landing/Site";
import { siteMetadata } from "../landing/siteMetadata";
import { paymentLine, pilot } from "../landing/platformCopy";

export const metadata = siteMetadata(
  "/terms",
  "Maya terms",
  "Terms for the invitation-only creator beta on iPhone and existing subscription information.",
);

export default function Terms() {
  return (
    <Article label="December 16, 2026" title="Maya terms">
      <p className="article-lede">
        Maya helps you plan, film and review your TikToks. You choose what to make, what to publish and who to contact.
      </p>

      <h2>Joining the creator beta</h2>
      <p>
        This pilot is by invitation for adults aged 18 and over, starting with iPhone users in the U.S. Keep your
        invitation and sign-in private. Use one account per person and only connect accounts and phone numbers you’re
        authorized to use.
      </p>
      <p>
        <strong>{pilot.terms}</strong> An invitation includes one membership with all pilot features. Access may be
        limited or paused while we test. It won’t start a paid subscription. You’d need to choose one separately.
      </p>

      <h2>Messages and preferences</h2>
      <p>
        {pilot.phone} To restart check-ins after STOP, text RESUME from the same number. See{" "}
        <a href="/support#texts">message controls</a> for help.
      </p>

      <h2>Your work and decisions</h2>
      <p>
        Ideas, hooks and shot lists Maya writes for you are yours to use. You’re responsible for what you share and
        publish. Respect other people’s rights and privacy. Get the permissions you need for footage, music and brand
        work. A reference to a public post doesn’t grant permission to copy it.
      </p>
      <p>
        Maya is software and can miss details or make mistakes. Check facts, opportunities and terms for yourself. You
        make the edit, publish the post and send any pitch. We don’t promise reach, followers, income or a deal. Maya is
        independent of TikTok.
      </p>

      <h2>Fair use and availability</h2>
      <p>
        We limit daily research and media analysis so the service stays available. We may suspend access for harassment,
        impersonation, unauthorized scraping or sharing material you have no right to share. The service can be
        interrupted or delayed.
      </p>

      <h2>Existing paid subscriptions</h2>
      <p>
        These terms apply separately to people who already subscribed. An invitation won’t replace or cancel that
        subscription. Your original checkout and plan details govern your charges.
      </p>
      <details className="paid-details">
        <summary>Existing plan prices and cancellation</summary>
        <p>
          The standard paid options are {paymentLine()}. If you signed up for a seven-day paid-plan trial with a card,
          billing starts on day seven unless you cancel first. Manage your plan in Settings. After cancellation, access
          continues through the paid period. There are no prorated refunds except where required by law or approved
          individually.
        </p>
      </details>

      <h2>Liability and changes</h2>
      <p>
        To the extent allowed by law, we aren’t liable for what you publish, platform decisions or lost views. Our
        liability is limited to what you paid us in the last month. We can update these terms with notice here and in
        Messages.
      </p>
      <p>
        You can leave at any time. See{" "}
        <Link prefetch={false} href="/privacy">
          privacy
        </Link>{" "}
        for data use and deletion or{" "}
        <Link prefetch={false} href="/support">
          support
        </Link>{" "}
        to get help.
      </p>
    </Article>
  );
}
