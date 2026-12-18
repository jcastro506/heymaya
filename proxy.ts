import { clerkMiddleware, createRouteMatcher } from "@clerk/nextjs/server";
import { NextResponse, type NextRequest, type NextFetchEvent } from "next/server";
import { guideName, messageGuide, returnQuery } from "./lib/appHandoff";

// Public reading and opt-in website metrics never invoke an account provider.
// The metrics handler performs its own strict origin, consent and event checks.
const isWebsite = createRouteMatcher([
  "/",
  "/join",
  "/support",
  "/privacy",
  "/terms",
  "/api/site-usage",
  "/api/health",
  "/opengraph-image",
  "/icon",
  "/apple-icon",
]);

// Operational routes require a session. One-time links have their own gates.
const isPublic = createRouteMatcher([
  "/sign-in(.*)",
  "/onboarding-preview",
  "/mission-control-preview",
  "/k/(.*)",
  "/m/(.*)",
  "/go/(.*)",
  "/g/(.*)",
  "/api/google-calendar/callback",
]);
const isRetired = createRouteMatcher(["/sign-up(.*)", "/start(.*)"]);

function privateHandoff(req: NextRequest, destination?: string) {
  // Next proxy responses require absolute URLs. Only fixed same-origin paths
  // are allowed here. Neither a query nor a forwarded host selects the target.
  // A fixed fragment replaces any private fragment the browser inherited.
  const response = destination
    ? NextResponse.redirect(new URL(destination + "#maya", req.url), 303)
    : NextResponse.next();
  response.headers.set("Cache-Control", "private, no-store");
  response.headers.set("Referrer-Policy", "no-referrer");
  response.headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("X-Robots-Tag", "noindex, nofollow");
  return response;
}

const account = clerkMiddleware(async (auth, req) => {
  if (!isPublic(req)) await auth.protect();
});

export function proxy(req: NextRequest, event: NextFetchEvent) {
  // Old bookmarks sometimes contained a shared secret. Do not put it in
  // a sign-in redirect URL or pass it to authenticated client code.
  if (
    (req.nextUrl.pathname === "/ops" || req.nextUrl.pathname.startsWith("/ops/")) &&
    req.nextUrl.searchParams.has("token")
  ) {
    const clean = req.nextUrl.clone();
    clean.search = "";
    const response = NextResponse.redirect(clean, 303);
    response.headers.set("Referrer-Policy", "no-referrer");
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  }
  const { pathname, search, searchParams } = req.nextUrl;
  const guide = messageGuide(pathname, searchParams);
  if (guide) return privateHandoff(req, "/open/" + guide);
  if (pathname === "/g/done") return privateHandoff(req, search ? "/g/done" : undefined);
  if (pathname === "/o/billing") {
    const query = returnQuery(searchParams);
    return privateHandoff(req, search === query ? undefined : "/o/billing" + query);
  }
  if (pathname === "/open" || pathname.startsWith("/open/")) {
    const clean = "/open/" + guideName(pathname.slice(6));
    return privateHandoff(req, pathname === clean && !search ? undefined : clean);
  }
  if (isWebsite(req)) {
    const response = NextResponse.next();
    response.headers.set("Referrer-Policy", "no-referrer");
    response.headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    response.headers.set("X-Content-Type-Options", "nosniff");
    if (process.env.VERCEL_ENV !== "production") response.headers.set("X-Robots-Tag", "noindex, nofollow");
    return response;
  }
  if (isRetired(req)) return privateHandoff(req, "/join?where=web");
  return account(req, event);
}

export const config = {
  matcher: ["/((?!_next|.*\\..*).*)", "/(api|trpc)(.*)", "/app/:path*", "/o/:path*", "/open/:path*"],
};
