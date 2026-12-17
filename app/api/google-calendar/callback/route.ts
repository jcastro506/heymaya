import { type NextRequest } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { ConvexHttpClient } from "convex/browser";
import { api } from "@/convex/_generated/api";
import { cookieName, outcome } from "../redirect";

/** Browser completion requires both Clerk and an HTTP-only verifier cookie.
 * App completion only stages the short-lived code. The still-signed-in phone
 * supplies its private verifier directly to Convex after the sheet hands back. */
export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams;
  const state = q.get("state");
  const code = q.get("code");
  const origin = process.env.NEXT_PUBLIC_CONVEX_URL;
  if (!origin || !state || !/^[a-zA-Z0-9_-]{43}$/.test(state) || q.getAll("state").length !== 1) return outcome(req, false);
  try {
    const client = new ConvexHttpClient(origin);
    const verifier = req.cookies.get(cookieName)?.value;
    if (verifier) {
      const { userId, getToken } = await auth();
      const token = userId ? await getToken({ template: "convex" }) : null;
      if (!token) return outcome(req, false);
      client.setAuth(token);
    }
    if (q.has("error") || !code || code.length > 4096 || q.getAll("code").length !== 1) {
      const result = await client.action(api.calendar.oauth.decline, { state, verifier });
      return outcome(req, false, result.returnTo);
    }
    const result = await client.action(api.calendar.oauth.exchange, { code, state, verifier });
    return outcome(req, result.ok, result.returnTo);
  } catch {
    return outcome(req, false);
  }
}
