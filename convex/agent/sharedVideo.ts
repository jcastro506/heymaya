import { handleOf } from "../connections/access";
import { parseLink, type ParsedLink } from "./inbound";

const HOSTS = new Set(["www.tiktok.com", "tiktok.com", "m.tiktok.com", "vm.tiktok.com", "vt.tiktok.com"]);

/** A resolved author outranks the initial short link or a coincidentally
 * matching video id. A positive here still needs the live grant check. */
export function ownsResolvedVideo(link: ParsedLink, owner?: string): boolean {
  if (link.platform !== "tiktok" || !link.handle || !link.postId) return false;
  const handle = handleOf(owner);
  const url = link.url.match(/^https:\/\/(?:www\.|m\.)?tiktok\.com\/@([a-z0-9._]{1,40})\/video\/(\d+)\/?(?:[?#]\S*)?$/i);
  return !!handle && !!url && handleOf(link.handle) === handle && handleOf(url[1]) === handle && url[2] === link.postId;
}

/** A phone share often points to /t/… or vm.tiktok.com. Only use the redirect to learn the canonical post id. */
export async function sharedVideo(link: ParsedLink, request: typeof fetch = fetch): Promise<ParsedLink | null> {
  if (link.platform !== "tiktok" || link.postId) return link;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5_000);
  try {
    let url = new URL(link.url);
    const seen = new Set<string>();
    for (let hop = 0; hop <= 3; hop++) {
      if (url.protocol !== "https:" || !HOSTS.has(url.hostname) || url.username || url.password || url.port) return null;
      // Strip referral and tracking data before both lookup and storage.
      const path = url.origin + url.pathname;
      const canonical = parseLink(path);
      if (canonical?.handle && canonical.postId && /^\/@[\w.-]+\/video\/\d+\/?$/i.test(url.pathname))
        return { ...canonical, url: "https://www.tiktok.com/@" + canonical.handle + "/video/" + canonical.postId };
      if (hop === 3 || !/^\/(?:t\/)?[\w-]{4,100}\/?$/.test(url.pathname) || seen.has(path)) return null;
      seen.add(path);
      const response = await request(path, { redirect: "manual", method: "GET", signal: controller.signal, credentials: "omit" });
      const redirect = response.headers.get("location");
      await response.body?.cancel().catch(() => undefined);
      if (!redirect || ![301,302,303,307,308].includes(response.status)) return null;
      url = new URL(redirect, path);
    }
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
  return null;
}

export function asksToAdapt(text: string): boolean {
  const request = text.replace(/https?:\/\/\S+/gi,"").trim();
  return /\b(?:i (?:want to|wanna|could|should|might|need to) (?:try|do|make|film)|(?:how (?:would|can|do|could) (?:i|we)|help me) (?:make|try|do|adapt|film|shoot)|my (?:own )?(?:version|take|spin)|adapt (?:it|this)|(?:can|should|could) i (?:try|do|make|film)|turn this into|give me (?:an idea|a version))\b/i.test(request);
}
