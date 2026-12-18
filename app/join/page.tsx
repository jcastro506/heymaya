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
        <p>Keep your invitation code handy. You’ll enter it in Maya.</p>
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
        <p className="site-label">iPhone · iOS 18+ · U.S. number · 18+</p>
        <h1>{paused ? "New invitations are paused." : "Use your invite."}</h1>
        {paused ? (
          <p className="article-lede">Already joined? Sign in to Maya on your iPhone as usual.</p>
        ) : (
          <>
            <p className="article-lede">{pilot.terms}</p>
            {link.kind === "store" || link.kind === "beta" ? (
              await Install({ link })
            ) : (
              <div className="install-private">
                <h2>Install Maya</h2>
                <p>Open the private installation link in your invitation on your iPhone.</p>
              </div>
            )}
            <ol className="join-steps">
              <li>Sign in. Enter your code in the app and confirm you’re 18 or older.</li>
              <li>
                Review the{" "}
                <Link prefetch={false} href="/terms">
                  terms
                </Link>{" "}
                and{" "}
                <Link prefetch={false} href="/privacy">
                  privacy notice
                </Link>{" "}
                before you continue.
              </li>
              <li>Open Messages and press Send. No TikTok account needed.</li>
            </ol>
            <p className="fine">{pilot.phone}</p>
          </>
        )}
        <details className="join-help">
          <summary>Missing a link or seeing a payment screen?</summary>
          <p>
            Ask the sender for a fresh link. If asked for payment, stop and <a href="/support#invitation">get help</a>.
          </p>
          <p>
            <Contact />
          </p>
        </details>
        <p className="join-example">
          No invite?{" "}
          <Link prefetch={false} href="/#example">
            Try the example shoot
          </Link>
        </p>
      </article>
    </Site>
  );
}
