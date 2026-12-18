import type { SiteEvent } from "./siteEvents";

/** Only the Next server and the counter mutation import this protocol.
 * Each deployment has its own random 32-byte key encoded as 64 hex characters.
 * Authentication is bound to that deployment, event, minute and random slot. */
export type SiteProof = { event: SiteEvent; minute: number; slot: number };
export function siteKey(key: string | undefined): key is string {
  return !!key && /^[a-f0-9]{64}$/i.test(key);
}

export async function signature(key: string, environment: string, request: SiteProof): Promise<string> {
  const bytes = new TextEncoder();
  const secret = await crypto.subtle.importKey("raw", bytes.encode(key), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
  ]);
  const body = bytes.encode(["site.v1", environment, request.event, request.minute, request.slot].join("."));
  const proof = new Uint8Array(await crypto.subtle.sign("HMAC", secret, body));
  return Array.from(proof, (b) => b.toString(16).padStart(2, "0")).join("");
}
