/** A tap can validate a draft and record an attempted handoff. Only a
 * reported send or a provider receipt can change its relationship. */
import { ConvexHttpClient } from "convex/browser";
import { api } from "@/convex/_generated/api";

export async function recordPitchOpened(code: string): Promise<boolean> {
  const url = process.env.NEXT_PUBLIC_CONVEX_URL;
  if (!url || !/^[a-f0-9]{24}$/.test(code)) return false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      new ConvexHttpClient(url).mutation(api.partnerships.pipeline.opened, { code }).then((r) => r.available === true),
      new Promise<boolean>((resolve) => {
        timer = setTimeout(() => resolve(false), 5000);
      }),
    ]);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}
