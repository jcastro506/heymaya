import { KINDS, type ReadKind } from "./kinds";
import { digestKey, readKey } from "./key";
import type { Id } from "../_generated/dataModel";

export const MINUTE=60_000;
export const HOUR=60*MINUTE;
export const DAY=24*HOUR;

/** Hard expiry and each reader's acceptable age are deliberately separate.
 * A fresh direct lookup can feed the next background pass. The reverse is
 * allowed only when the background observation meets the stricter deadline. */
export function maxAge(kind:ReadKind,params:Record<string,unknown>) {
  const slot=String(params.slot??"");
  if(kind==="account.posts") {
    if(params.cursor) return DAY;
    if(slot==="investigate" || slot==="profile") return 15*MINUTE;
    if(slot==="onboarding" || slot.startsWith("readback-")) return HOUR;
    if(slot==="inactive") return DAY;
    return 6*HOUR;
  }
  if(kind==="post.info" && slot==="metrics") return 15*MINUTE;
  if(kind==="search.keyword" && params.window==="yesterday") return 6*HOUR;
  return KINDS[kind].ttlMs;
}

export function ttlFor(kind:ReadKind,value:unknown,now:number) {
  const ttl=KINDS[kind].ttlMs;
  if(kind==="post.info") {
    const raw=(value as {postedAt?:number}|null)?.postedAt;
    const published=raw && raw<1e12?raw*1000:raw;
    if(!published || now-published<2*DAY) return 15*MINUTE;
  }
  if(kind==="post.transcript" && !(value as {transcript?:string}|null)?.transcript?.trim()) return 15*MINUTE;
  if(value==null || (Array.isArray(value) && !value.length) ||
    (typeof value==="object" && "posts" in value && Array.isArray(value.posts) && !value.posts.length))
    return Math.min(ttl,30*MINUTE);
  return ttl;
}

export async function partition(kind:ReadKind,normalized:Record<string,unknown>,creatorId?:Id<"creators">) {
  const publicRead=KINDS[kind].shared;
  if(!publicRead && !creatorId) throw Error("A private read needs its creator");
  const plain=readKey(kind,normalized);
  if(plain.length>3000) throw Error("read parameters too long");
  if(!publicRead) return {key:"private:"+await digestKey(JSON.stringify([creatorId,plain])),owner:creatorId};
  return {key:plain,owner:undefined};
}

/** Keep fixtures out of live rows, even if the environment changes while data is warm. */
export function fixtureKey(key:string,mode?:string) {
  return mode==="spec" || mode==="recorded" ? "fixture:"+mode+":"+key : key;
}
