import Link from "next/link";
import type { ReactNode } from "react";
import { supportEmail } from "@/lib/appLink";
import { siteCounters } from "@/lib/siteConfig";
import { SiteConsent } from "../analytics";
import { MayaWordmark } from "./Identity";
import "./landing.css";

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
    <Link prefetch={false} href="/" className="site-brand" aria-label="Maya home">
      <MayaWordmark />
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
    <div className="maya-site" id="maya">
      <a className="skip" href="#main">
        Skip to content
      </a>
      <header className="site-width site-nav">
        <Brand />
        {!privateLink && (
          <nav aria-label="Main">
            <a href={home ? "#example" : "/#example"}>How it works</a>
            <a href={home ? "#opportunities" : "/#opportunities"}>Opportunities</a>
            <a href={home ? "#faq" : "/#faq"}>Questions</a>
          </nav>
        )}
        {/* A full navigation to a disclosure fragment lets the browser open its
            ancestor. The router only scrolls, leaving the answer closed. */}
        {privateLink ? (
          <a className="nav-action" href="/support#links">
            Get help <Arrow />
          </a>
        ) : page === "access" ? (
          <Link className="nav-action" href="/support" prefetch={false}>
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
          <Link prefetch={false} href="/support">
            Support
          </Link>
          <Link prefetch={false} href="/privacy">
            Privacy
          </Link>
          <Link prefetch={false} href="/terms">
            Terms
          </Link>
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
