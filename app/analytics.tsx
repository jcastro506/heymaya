"use client";

import { useEffect, useState } from "react";
import type { SiteEvent } from "@/lib/siteEvents";

const key = "maya-site-opt-in-v1";
function allowed() {
  return (
    navigator.doNotTrack !== "1" &&
    (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl !== true
  );
}

/** Only a fixed event name leaves the page. No link, cookie or visitor ID.
 * A browser that blocks storage or asks to avoid tracking always wins. */
export function countOnce(name: SiteEvent) {
  try {
    if (!allowed() || sessionStorage.getItem(key) !== "yes" || sessionStorage.getItem(key + "-" + name)) return;
    sessionStorage.setItem(key + "-" + name, "1");
    // WebKit sends an opaque Origin on same-origin mode POSTs with no-referrer.
    // Pin the endpoint to this origin and reject redirects. CORS mode retains
    // the Origin for the server's exact comparison without disclosing a URL.
    void fetch(new URL("/api/site-usage", window.location.origin), {
      method: "POST",
      credentials: "omit",
      referrerPolicy: "no-referrer",
      mode: "cors",
      redirect: "error",
      headers: { "Content-Type": "text/plain", "X-Maya-Opt-In": "yes" },
      body: name,
      keepalive: true,
    }).catch(() => {});
  } catch {
    /* All controls keep working even if storage is locked. */
  }
}

export function SiteConsent({ page }: { page?: "visit" | "access" }) {
  const [value, setValue] = useState<"loading" | "yes" | "no" | "blocked">("loading");
  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      try {
        if (!allowed()) return setValue("blocked");
        const enabled = sessionStorage.getItem(key) === "yes";
        setValue(enabled ? "yes" : "no");
        if (enabled && page) countOnce(page);
      } catch {
        setValue("blocked");
      }
    });
    return () => {
      active = false;
    };
  }, [page]);
  function change() {
    try {
      if (value === "yes" || !allowed()) {
        sessionStorage.removeItem(key);
        setValue("no");
      } else {
        sessionStorage.setItem(key, "yes");
        setValue("yes");
        if (page) countOnce(page);
      }
    } catch {
      setValue("blocked");
    }
  }
  return (
    <details className="site-consent">
      <summary>Website stats</summary>
      <p>
        Help us count visits, interactions with the example, invite page views and taps on install links. We keep group
        totals for up to 35 days. Your choice lasts for this tab.
      </p>
      {value === "blocked" ? (
        <p>Your browser keeps this off.</p>
      ) : (
        <label>
          <input type="checkbox" disabled={value === "loading"} checked={value === "yes"} onChange={change} />
          Share anonymous counts
        </label>
      )}
    </details>
  );
}
