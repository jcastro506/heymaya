/** Stable cache keys: same params in any order → same key (plan §3.2). */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(stableStringify).join(",") + "]";
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  return "{" + keys.map((k) => JSON.stringify(k) + ":" + stableStringify(obj[k])).join(",") + "}";
}

export function normalizeHandle(handle: string): string {
  return handle.trim().replace(/^@/, "").toLowerCase();
}

/** Strip referral and tracking data from recognized TikTok permalinks.
 * Keep the handle as well as the ID. A mismatched author is not the same request. */
export function permalink(input:string):string {
  try {
    const url=new URL(input.trim());
    const m=url.pathname.match(/^\/@([\w.-]+)\/video\/(\d+)\/?$/i);
    if(url.protocol==="https:" && !url.username && !url.password && !url.port &&
      /^(?:(?:www|m)\.)?tiktok\.com$/.test(url.hostname) && m)
      return "https://www.tiktok.com/@"+normalizeHandle(m[1])+"/video/"+m[2];
  } catch { /* the wrapper will reject a non-permalink */ }
  return "";
}

export function phrase(value:string) {
  return value.normalize("NFC").trim().replace(/\s+/gu," ").toLowerCase();
}

export async function digestKey(value:string) {
  const bytes=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,"0")).join("");
}

export function readKey(kind: string, params: Record<string, unknown>): string {
  return `${kind}:${stableStringify(params)}`;
}
