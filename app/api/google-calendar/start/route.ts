import { type NextRequest } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { ConvexHttpClient } from "convex/browser";
import { api } from "@/convex/_generated/api";
import { callbackPath, outcome, proofCookie, redirect } from "../redirect";

export async function GET(req: NextRequest) {
  try {
    const { userId, getToken } = await auth();
    if (!userId) {
      const login = new URL("/sign-in", req.nextUrl.origin);
      login.searchParams.set("redirect_url", "/api/google-calendar/start");
      return redirect(login);
    }
    const origin = process.env.NEXT_PUBLIC_CONVEX_URL;
    const token = await getToken({ template: "convex" });
    if (!origin || !token) return outcome(req, false);
    const client = new ConvexHttpClient(origin);
    client.setAuth(token);
    const attempt = await client.mutation(api.calendar.oauth.issueState, {});
    const target = new URL(attempt.url);
    if (target.origin !== "https://accounts.google.com" || target.pathname !== "/o/oauth2/v2/auth"
        || target.username || target.password || target.hash
        || target.searchParams.get("redirect_uri") !== new URL(callbackPath, req.nextUrl.origin).href
        || target.searchParams.get("state") !== attempt.token || target.searchParams.get("code_challenge_method") !== "S256"
        || !/^[a-zA-Z0-9_-]{43}$/.test(attempt.verifier)) return outcome(req, false);
    const response = redirect(target);
    response.cookies.set(proofCookie(req, attempt.verifier));
    return response;
  } catch {
    return outcome(req, false);
  }
}
