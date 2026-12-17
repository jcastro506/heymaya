/** Public website measurement has no account, visitor ID, URL, user text or custom properties. */
export const SITE_EVENTS = ["visit", "try_edit", "access", "install"] as const;
export type SiteEvent = (typeof SITE_EVENTS)[number];
export function siteEvent(value: string): value is SiteEvent {
  return SITE_EVENTS.some((name) => name === value);
}
