import { clerkMiddleware, createRouteMatcher } from "@clerk/nextjs/server";
import { NextResponse, type NextRequest, type NextFetchEvent } from "next/server";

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
  "/o/(.*)",
  "/k/(.*)",
  "/m/(.*)",
  "/go/(.*)",
  "/g/(.*)",
  "/api/google-calendar/callback",
]);
const isRetired = createRouteMatcher(["/sign-up(.*)", "/start(.*)", "/app(.*)"]);

const account = clerkMiddleware(async (auth, req) => {
  if (!isPublic(req)) await auth.protect();
});

export function proxy(req: NextRequest, event: NextFetchEvent) {
  // Old bookmarks sometimes contained a shared secret. Do not put it in
  // a sign-in redirect URL or pass it to authenticated client code.
  if ((req.nextUrl.pathname === "/ops" || req.nextUrl.pathname.startsWith("/ops/")) &&
    req.nextUrl.searchParams.has("token")) {
    const clean = req.nextUrl.clone();
    clean.search = "";
    const response = NextResponse.redirect(clean, 303);
    response.headers.set("Referrer-Policy", "no-referrer");
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  }
  if (isWebsite(req)) {
    const response = NextResponse.next();
    response.headers.set("Referrer-Policy", "no-referrer");
    response.headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    response.headers.set("X-Content-Type-Options", "nosniff");
    if (process.env.VERCEL_ENV !== "production") response.headers.set("X-Robots-Tag", "noindex, nofollow");
    return response;
  }
  if (isRetired(req)) return NextResponse.redirect(new URL("/join?where=web", req.url));
  return account(req, event);
}

export const config = {
  matcher: ["/((?!_next|.*\\..*).*)", "/(api|trpc)(.*)"],
};
