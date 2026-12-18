import { ConvexHttpClient } from "convex/browser";
import { api } from "@/convex/_generated/api";
import { siteCounters } from "@/lib/siteConfig";
import { siteEvent, type SiteEvent } from "@/lib/siteEvents";
import { signature } from "@/lib/siteProof";

// A size limit also applies if an intermediary strips Content-Length.
async function readName(request: Request): Promise<SiteEvent | null> {
  const reader = request.body?.getReader();
  if (!reader) return null;
  let name = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (name.length + value.byteLength > 16) {
      await reader.cancel();
      return null;
    }
    name += String.fromCharCode(...value);
  }
  return siteEvent(name) ? name : null;
}

export async function POST(request: Request) {
  const headers = request.headers;
  const site = siteCounters();
  const empty = (status: number) => new Response(null, { status, headers: { "Cache-Control": "no-store" } });
  if (!site) return empty(404);
  if (
    headers.get("origin") !== site.origin ||
    headers.get("host") !== new URL(site.origin).host ||
    new URL(request.url).search ||
    (headers.has("sec-fetch-site") && headers.get("sec-fetch-site") !== "same-origin") ||
    headers.get("x-maya-opt-in") !== "yes" ||
    headers.get("sec-gpc") === "1" ||
    headers.get("dnt") === "1"
  )
    return empty(403);
  if (headers.get("content-type")?.split(";")[0] !== "text/plain" || Number(headers.get("content-length")) > 16)
    return empty(400);
  try {
    const event = await readName(request);
    if (!event) return empty(400);
    const data = {
      event,
      minute: Math.floor(Date.now() / 60000),
      slot: crypto.getRandomValues(new Uint16Array(1))[0] % 8192,
    };
    const proof = await signature(process.env.MAYA_SITE_METRICS_KEY!, site.environment, data);
    const client = new ConvexHttpClient(site.db, {
      logger: false,
      fetch: (url, init) => fetch(url, { ...init, redirect: "error", signal: AbortSignal.timeout(2500) }),
    });
    const counted = await client.mutation(api.siteUsage.count, { ...data, proof });
    return empty(counted ? 204 : 503);
  } catch {
    // Reporting cannot block a real action. No retry, request log or user identifier.
    return empty(503);
  }
}
