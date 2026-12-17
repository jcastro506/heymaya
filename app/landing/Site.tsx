import Link from "next/link";
import type { ReactNode } from "react";
import { supportEmail } from "@/lib/appLink";
import { siteCounters } from "@/lib/siteConfig";
import { SiteConsent } from "../analytics";
import "./landing.css";

export function Flower() {
  return (
    <svg className="flower" viewBox="0 0 80 80" fill="none" aria-hidden="true">
      <path
        d="M40 9C49-9 62 4 58 20C77 13 88 29 70 40C88 49 77 66 59 59C65 77 49 89 40 71C30 89 14 77 21 59C2 66-9 49 9 40C-9 30 3 14 21 21C14 3 30-9 40 9Z"
        fill="currentColor"
      />
      <circle cx="31" cy="36" r="3" fill="#29233F" />
      <circle cx="49" cy="36" r="3" fill="#29233F" />
      <path d="M31 47Q40 56 49 47" stroke="#29233F" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

export function Arrow({ direction = "next" }: { direction?: "next" | "down" | "back" }) {
  return (
    <svg className={"site-arrow arrow-" + direction} width="22" height="22" viewBox="0 0 24 24" aria-hidden="true">
      <path
        d="M4 12h16m-7-7 7 7-7 7"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function Brand() {
  return (
    <Link href="/" className="site-brand" aria-label="Maya home">
      <Flower />
      maya
    </Link>
  );
}

export function Site({
  children,
  page,
  privateLink,
}: {
  children: ReactNode;
  page?: "visit" | "access";
  privateLink?: boolean;
}) {
  const home = page === "visit";
  return (
    <div className="maya-site">
      <a className="skip" href="#main">
        Skip to content
      </a>
      <header className="site-width site-nav">
        <Brand />
        <nav aria-label="Main">
          <a href={home ? "#example" : "/#example"}>How it works</a>
          <a href={home ? "#opportunities" : "/#opportunities"}>Opportunities</a>
          <a href={home ? "#beta" : "/#beta"}>The beta</a>
          <a href={home ? "#faq" : "/#faq"}>Questions</a>
        </nav>
        {page === "access" ? (
          <Link className="nav-action" href="/support">
            Get help <Arrow />
          </Link>
        ) : (
          <Link className="nav-action" prefetch={false} href="/join">
            I have an invite <Arrow />
          </Link>
        )}
      </header>
      <main id="main">{children}</main>
      <footer className="site-width site-footer">
        <Brand />
        <nav aria-label="Footer">
          <Link href="/support">Support</Link>
          <Link href="/privacy">Privacy</Link>
          <Link href="/terms">Terms</Link>
        </nav>
        <small>© {new Date().getFullYear()} Maya</small>
        {!privateLink && siteCounters() ? <SiteConsent page={page} /> : null}
      </footer>
    </div>
  );
}

export function Contact() {
  const email = supportEmail();
  return (
    <>
      {email ? (
        <>
          Email Maya support at <a href={"mailto:" + email}>{email}</a>.
        </>
      ) : (
        <>Reply privately to the person who sent your invitation in the same conversation.</>
      )}{" "}
      Please leave out invitation codes, sign-in codes, private clips and payment details.
    </>
  );
}

export function Article({
  children,
  title,
  label,
  privateLink,
}: {
  children: ReactNode;
  title: string;
  label: string;
  privateLink?: boolean;
}) {
  return (
    <Site privateLink={privateLink}>
      <article className="site-article site-width">
        <p className="site-label">{label}</p>
        <h1>{title}</h1>
        {children}
      </article>
    </Site>
  );
}
