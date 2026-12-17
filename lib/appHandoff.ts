/**
 * Keep the association file, proxy and browser help in sync with iOS Route.parse.
 * Only the app resolves object IDs. The browser gets a fixed destination name.
 */
export const appTabs = [
  "today",
  "ideas",
  "lane",
  "results",
  "plan",
  "settings",
  "you",
  "billing",
  "calendar",
  "deals",
] as const;
export const itemKinds = ["idea", "post"] as const;
const guides = [...appTabs, ...itemKinds, "tiktok", "gmail", "help"] as const;
export type Guide = (typeof guides)[number];

export const guideName = (name: string): Guide => guides.find((value) => name === value) ?? "help";

function single(params: URLSearchParams, key: string) {
  const values = params.getAll(key);
  return values.length === 1 ? values[0] : undefined;
}

/** Returns from the old web onboarding and settings flows are still in circulation. */
export function messageGuide(path: string, params: URLSearchParams): Guide | null {
  if (path === "/start" || path === "/app/settings") {
    if (single(params, "connect") === "back") return "tiktok";
    if (["started", "canceled"].includes(single(params, "billing") ?? "")) return "billing";
  }
  if (path === "/app" || path.startsWith("/app/")) {
    return appTabs.find((name) => path === "/app/" + name) ?? "help";
  }
  if (path === "/o" || (path.startsWith("/o/") && path !== "/o/billing")) {
    const item = /^\/o\/([^/]+)\/[a-zA-Z0-9_-]{1,128}$/.exec(path);
    return itemKinds.find((kind) => item?.[1] === kind) ?? "help";
  }
  return null;
}

export type AppCallback =
  | "maya://app/you"
  | "maya://calendar/declined"
  | "maya://calendar/google"
  | "maya://onboarding/connected"
  | "maya://onboarding/paid"
  | "maya://onboarding/canceled";

export type ReturnFields = {
  state?: string | string[];
  auto?: string | string[];
  calendar_error?: string | string[];
};

/** Browser hints never establish a payment or connection. The app rechecks
 * the signed-in account. The Google sheet also requires its original verifier. */
export function providerReturn({ state, auto, calendar_error }: ReturnFields) {
  let guide: Guide = "help";
  let callback: AppCallback | undefined;
  const query = new URLSearchParams();
  switch (state) {
    case "calendar_pending":
    case "calendar":
      guide = "calendar";
      callback = calendar_error !== undefined ? "maya://calendar/declined" : "maya://calendar/google";
      break;
    case "connected":
      guide = "tiktok";
      callback = "maya://onboarding/connected";
      break;
    case "started":
    case "canceled":
      callback = state === "started" ? "maya://onboarding/paid" : "maya://onboarding/canceled";
      guide = "billing";
      break;
    case "changed":
    case "done":
      guide = "billing";
      break;
    default:
      return { guide, query: "", callback: undefined };
  }
  query.set("state", state);
  if (auto === "1" && callback) query.set("auto", "1");
  if (guide === "calendar" && calendar_error !== undefined) query.set("calendar_error", "failed");
  return { guide, query: "?" + query.toString(), callback: auto === "1" ? callback : undefined };
}

/** Discard extra provider data before React serializes any search parameters.
 * Duplicate state/auto parameters never open an authentication sheet callback. */
export function returnQuery(params: URLSearchParams) {
  return providerReturn({
    state: single(params, "state"),
    auto: single(params, "auto"),
    calendar_error: params.has("calendar_error") || params.has("error") ? "failed" : undefined,
  }).query;
}
