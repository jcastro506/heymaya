import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { ConvexHttpClient } from "convex/browser";
import { api } from "@/convex/_generated/api";

const privacy = { "cache-control": "private, no-store", "x-content-type-options": "nosniff" };
function fail(status: number) {
  return NextResponse.json({ ok: false, reason: "A complete copy is unavailable." }, { status, headers: privacy });
}

/** Same paged format as Save a copy in iPhone Settings. The backend
 * authenticates every page. Do not buffer the whole history at the edge. */
export async function GET() {
  const { userId, getToken } = await auth();
  if (!userId) return fail(401);
  const convexUrl = process.env.NEXT_PUBLIC_CONVEX_URL;
  const token = await getToken({ template: "convex" });
  if (!convexUrl || !token) return fail(503);
  const client = new ConvexHttpClient(convexUrl);
  client.setAuth(token);
  const first = await client.query(api.account.deletion.exportPage, {}).catch(() => undefined);
  if (!first) return fail(first === null ? 404 : 503);
  const account = first.account;
  const encoder = new TextEncoder();
  let next = first.next;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode('{"format":"maya-1","pages":[' + first.json));
    },
    async pull(controller) {
      if (next === null) {
        controller.enqueue(encoder.encode("]}"));
        controller.close();
        return;
      }
      try {
        const part = await client.query(api.account.deletion.exportPage, { after: next });
        if (!part || part.account !== account || part.next === next) throw Error("Interrupted");
        controller.enqueue(encoder.encode("," + part.json));
        next = part.next;
      } catch {
        // A truncated document must not appear complete.
        controller.error(Error("Export interrupted. Sign in and download again."));
      }
    },
  });
  return new NextResponse(stream, {
    headers: {
      ...privacy,
      "content-type": "application/json; charset=utf-8",
      "content-disposition": 'attachment; filename="maya-export-' + new Date().toISOString().slice(0, 10) + '.json"',
    },
  });
}
