/**
 * The onboarding shell (2026-09-08): the landing page's room, carried through sign-up,
 * the five steps and the pairing screen. One brand mark, one eyebrow for where you are,
 * one column. The dashboard has its own shell.
 */

import Link from "next/link";
import type { ReactNode } from "react";
import { MayaWordmark } from "../landing/Identity";
import "./onboarding.css";

export function OnboardShell({ where, children }: { where?: string; children: ReactNode }) {
  return (
    <main className="maya-onboard">
      <div className="onboard-frame">
        <div className="onboard-top">
          <Link href="/" className="maya-brand" aria-label="Maya home"><MayaWordmark /></Link>
          {where && <span className="maya-eyebrow"><span className="status-dot" aria-hidden="true" />{where}</span>}
        </div>
        {children}
      </div>
    </main>
  );
}
