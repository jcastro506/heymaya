"use client";

import type { ReactNode } from "react";
import { countOnce } from "./analytics";

export function InstallLink({ href, children, measured }: { href: string; children: ReactNode; measured: boolean }) {
  return (
    <a
      className="primary-action"
      href={href}
      referrerPolicy="no-referrer"
      onClick={() => {
        if (measured) countOnce("install");
      }}
    >
      {children}
    </a>
  );
}
