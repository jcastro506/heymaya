import { siteKey } from "./siteProof";

/** Use only in server pages and handlers. Pass a boolean to the browser,
 * never an environment object or signing materials. */
export function siteCounters(env: Record<string, string | undefined> = process.env) {
  if (!siteKey(env.MAYA_SITE_METRICS_KEY)) return null;
  const origin = env.MAYA_SITE_METRICS_ORIGIN;
  const db = env.NEXT_PUBLIC_CONVEX_URL?.replace(/\/$/, "");
  if (!origin || !db) return null;
  if (
    env.VERCEL_ENV === "production" &&
    origin === "https://hey-maya.ai" &&
    db === "https://resilient-mandrill-621.convex.cloud"
  ) {
    return { origin, db, environment: "production" };
  }
  if (
    env.VERCEL_ENV === "preview" &&
    origin === "https://staging.hey-maya.ai" &&
    db === "https://precise-canary-781.convex.cloud"
  ) {
    return { origin, db, environment: "staging" };
  }
  // Local rehearsals cannot send a count to either deployment.
  const loopback = (value: string) =>
    /^http:\/\/127\.0\.0\.1:[1-9]\d{1,4}$/.test(value) && Number(value.split(":").pop()) <= 65535;
  if (!env.VERCEL_ENV && loopback(origin) && loopback(db) && origin !== db) {
    return { origin, db, environment: "local" };
  }
  return null;
}
