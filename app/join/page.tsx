import Link from "next/link";
import QRCode from "qrcode";
import { appLink, type AppLink } from "@/lib/appLink";
import { siteCounters } from "@/lib/siteConfig";
import { InstallLink } from "../cta";
import { Arrow, Contact, Site } from "../landing/Site";
import { siteMetadata } from "../landing/siteMetadata";
import { pilot } from "../landing/platformCopy";

export const metadata = siteMetadata(
  "/join",
  "Using a Maya invitation",
  "How to install Maya on your iPhone and use your creator beta code.",
);

async function Install({ link }: { link: Extract<AppLink, { url: string }> }) {
  const code = await QRCode.toString(link.url, {
    type: "svg",
    margin: 4,
    errorCorrectionLevel: "M",
    color: { dark: "#29233F", light: "#FFFFFF" },
  }).catch(() => null);
  const destination = link.kind === "store" ? "App Store" : "TestFlight";
  return (
    <div className="download">
      <div>
        <p>
          Use your iPhone to open Maya in the {link.kind === "store" ? "App Store" : "TestFlight app"}. You’ll still
          need your invitation code.
        </p>
        <InstallLink href={link.url} measured={!!siteCounters()}>
          Open {destination} <Arrow />
        </InstallLink>
      </div>
      {code && (
        <div className="install-qr">
          <div
            role="img"
            aria-label={"Scan to open " + destination + " on an iPhone"}
            dangerouslySetInnerHTML={{ __html: code }}
          />
          <small>Scan with your iPhone</small>
        </div>
      )}
    </div>
  );
}

/** Never accept, echo or forward a code from a URL. It belongs in the app. */
export default async function Join() {
  const link = appLink();
  const paused = link.kind === "paused";
  return (
    <Site page="access">
      <article className="site-width site-article join-page">
        <p className="site-label">iPhone · U.S. · 18+</p>
        <h1>{paused ? "New invitations are paused." : "Have an invitation?"}</h1>
        <p className="article-lede">
          {paused
            ? "If you’ve already joined, open Maya on your iPhone and sign in as usual."
            : "Maya’s creator beta is by invitation only. You’ll need iOS 18 or later and a U.S. phone number. " +
              pilot.terms}
        </p>
        {!paused && (
          <>
            <h2>1. Install Maya on your iPhone</h2>
            {link.kind === "store" || link.kind === "beta" ? (
              await Install({ link })
            ) : (
              <p>
                Open the private installation link in your invitation on your iPhone. There’s no public download here.
                If you didn’t get a link, ask the sender to resend it.
              </p>
            )}
            <h2>2. Enter your code in Maya</h2>
            <p>
              Sign in, enter your name and use the invitation code in the app. Confirm that you’re 18 or older. If you
              see a payment screen, stop and <Link href="/support#invitation">get help</Link>. The beta doesn’t need a
              card.
            </p>
            <h2>3. Choose a first shoot</h2>
            <p>
              You can start without a TikTok account. Pick something to film, how much time you have and whether you’d
              like to be on camera. Connecting TikTok is optional.
            </p>
            <h2>4. Meet Maya in Messages</h2>
            <p>{pilot.phone}</p>
            <p>
              Read the <Link href="/terms">terms</Link> and <Link href="/privacy">privacy notice</Link> before you join.
            </p>
          </>
        )}
        <aside className="article-note">
          <h2>Need a hand?</h2>
          <p>
            <Contact />
          </p>
          <p>
            Don’t have an invitation? <Link href="/#example">Try the example shoot</Link> without signing up.
          </p>
        </aside>
      </article>
    </Site>
  );
}
