import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { PROGRAMS } from "../programs";

it("keeps every iOS Deals handoff pinned to its reviewed public page", () => {
  const file = "apps/ios/Maya/Features/Opportunities/PilotDeals.swift";
  const swift = readFileSync(file, "utf8");
  const list = /let reviewedPages: \[String: String\] = \[([\s\S]+?)\n\s*\]/;
  const block = list.exec(swift)?.[1] ?? "";
  const entry = /^\s*"([a-z0-9_-]+)":\s*"([^"]+)",?\s*$/gm;
  const entries = [...block.matchAll(entry)];
  const catalog = Object.fromEntries(entries.map(([, key, url]) => [key, url]));
  const contactBlock = /let reviewedContacts: \[String: String\] = \[([\s\S]+?)\n\s*\]/.exec(swift)?.[1] ?? "";
  const contacts = [...contactBlock.matchAll(entry)].map(([,key, email]) => [key, email]).sort();
  expect(contacts).toEqual(PROGRAMS.filter(p => p.route === "inquiry").map(p => [p.key, p.email]).sort());
  const inboxes = Object.fromEntries(contacts);
  expect(entries).toHaveLength(PROGRAMS.length);
  expect(Object.keys(catalog)).toHaveLength(PROGRAMS.length);
  for (const p of PROGRAMS) {
    const url = new URL(p.url);
    expect(catalog[p.key]).toBe(p.url);
    expect(p.url).toBe("https://" + url.hostname + url.pathname);
    expect(url.pathname).toMatch(/^\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]*$/);
    expect(p.route).toBe(inboxes[p.key] ? "inquiry" : "application");
    if (p.email) expect(p.email.split("@")[1]).toBe(url.hostname.replace(/^www\./, ""));
  }
});
