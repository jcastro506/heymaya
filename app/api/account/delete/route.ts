import { NextRequest, NextResponse } from "next/server";
import { auth, clerkClient } from "@clerk/nextjs/server";
import { ConvexHttpClient } from "convex/browser";
import { api } from "@/convex/_generated/api";

/** Freeze before purge. When the backend also removes the identity, an
 * expired session means we cannot independently confirm completion here. */
export async function POST(req: NextRequest) {
  const headers = { "cache-control": "private, no-store" };
  const fail = (reason: string, status: number) => NextResponse.json({ ok: false, reason }, { headers, status });
  const pending = () => NextResponse.json({ ok: true, rowsGone: false, identity: "pending" }, { headers, status: 202 });
  const { userId, getToken } = await auth();
  if (!userId) return fail("Sign in again.", 401);
  if (
    req.headers.get("sec-fetch-site") === "cross-site" ||
    req.headers.get("content-type")?.split(";")[0].trim() !== "application/json"
  )
    return fail("Confirm in Settings.", 403);
  const data = await req.json().catch(() => null);
  const confirm = typeof data?.confirm === "string" ? data.confirm : "";
  const convexUrl = process.env.NEXT_PUBLIC_CONVEX_URL;
  const token = await getToken({ template: "convex" });
  if (!convexUrl || !token) return fail("The service is unavailable.", 503);
  const client = new ConvexHttpClient(convexUrl);
  client.setAuth(token);
  const r = await client.mutation(api.account.deletion.requestDelete, { confirm });
  if (!r.ok || !r.creatorId) return fail(r.reason ?? "Check the confirmation.", 400);
  for (let i = 0; i < 8; i++) {
    await new Promise((resolve) => setTimeout(resolve, 800));
    const status = await client.action(api.account.deletion.gone, { creatorId: r.creatorId }).catch(() => null);
    if (!status) return pending();
    if (!status.gone) continue;
    try {
      const clerk = await clerkClient();
      await clerk.users.deleteUser(userId);
    } catch (error) {
      // 404 is expected when the server already completed this step.
      if ((error as { status?: number })?.status !== 404) return pending();
    }
    return NextResponse.json({ ok: true, rowsGone: true, identity: "deleted" }, { headers });
  }
  return pending();
}
