import { NextResponse, type NextRequest } from "next/server";

export const callbackPath = "/api/google-calendar/callback";
export const cookieName = "maya-calendar-verifier-v2";
export const pendingReturn = "/o/billing?state=calendar_pending&auto=1";

export function redirect(to: URL) {
  const response = NextResponse.redirect(to, 302);
  response.headers.set("Cache-Control", "private, no-store");
  response.headers.set("Referrer-Policy", "no-referrer");
  response.headers.set("X-Robots-Tag", "noindex, nofollow");
  return response;
}

export function proofCookie(req: NextRequest, value: string) {
  return {
    name: cookieName, value, path: callbackPath, secure: req.nextUrl.protocol === "https:",
    sameSite: "lax" as const, httpOnly: true, maxAge: value ? 900 : 0,
  };
}

/** Only these two same-origin destinations exist. No provider errors, state,
 * arbitrary "return" parameters or exception messages are copied to a URL. */
export function outcome(req: NextRequest, ok: boolean, returnTo?: string | null) {
  const target = new URL(returnTo === pendingReturn ? pendingReturn : "/o/billing?state=calendar", req.nextUrl.origin);
  if (!ok) target.searchParams.set("calendar_error", "failed");
  const response = redirect(target);
  if (req.cookies.has(cookieName)) response.cookies.set(proofCookie(req, ""));
  return response;
}
