/** Optional learning for the first cohort. An account can contribute one bit
 * per event per day. No text, object IDs, visit sequences or model traces. */
import {v} from "convex/values";
import type {Doc, Id} from "../_generated/dataModel";
import type {DatabaseWriter} from "../_generated/server";
import {isRealCreator} from "../config/costs";
import {CAPACITY} from "../onboarding/access";

export const DAY_MS = 86_400_000;
export const STUDY_DAYS = 35;
export const VERSION = 1;
export const marks = [
  "paired", "briefOpened", "parked", "messageIn", "messageDelivered", "suggestion", "paused", "stopped", "recovered",
  "started", "projectCreated", "filmed", "markedFilmed", "editing", "ready", "sharedDraft", "editGuide", "posted",
  "linkedPost", "inferredPost", "check", "weekly", "match", "open", "save", "pass",
  "draft", "handoff", "sent", "replied", "outcome",
] as const;
export type Mark = typeof marks[number];
export const usageMark = v.union(...marks.map(m => v.literal(m)));
export const usefulness = v.union(v.literal("helpful"), v.literal("off"));
export const pride = v.union(v.literal("proud"), v.literal("unsure"), v.literal("no"));
export const permission = v.object({revision:v.number(), changedAt:v.number(), enabled:v.boolean(), version:v.number()});
type Creator = Doc<"creators">;
type Usage = Doc<"pilotUsage">;
type Db = Pick<DatabaseWriter, "patch" | "query" | "get" | "delete">;

export function pilot(c: Creator | null, now = Date.now()): c is Creator {
  return !!c?.beta && isRealCreator(c) && c.plan.status === "comped" &&
    Number.isInteger(c.beta.slot) && c.beta.slot > 0 && c.beta.slot <= CAPACITY &&
    c.beta.joinedAt > 0 && c.beta.joinedAt <= now &&
    c.beta.adultConfirmedAt > 0 && c.beta.adultConfirmedAt <= now;
}
export function active(c: Creator | null, now: number) {
  const choice = c?.usageConsent;
  return !!(pilot(c,now) && choice?.enabled && choice.version === VERSION &&
    choice.changedAt <= now && choice.changedAt + STUDY_DAYS * DAY_MS > now);
}
export function usageFor(db: Pick<DatabaseWriter,"query">, id: Id<"creators">) {
  return db.query("pilotUsage").withIndex("by_creator", q => q.eq("creatorId",id)).unique();
}

/** Bind the row to the exact grant even if a withdrawal or expiry cleanup
 * was delayed. A second grant must never pick up the first one's activity. */
export function currentStudy(c: Creator | null, row: Usage | null, now: number): row is Usage {
  return !!row && measured(row, now) && active(c, now) && c?._id === row.creatorId &&
    !!c.beta && c.beta.joinedAt <= row.since && c.beta.adultConfirmedAt <= row.since &&
    c.usageConsent?.revision === row.revision && c.usageConsent.changedAt === row.since;
}

/** Called only on meaningful transitions. An old delivery or a queued callback
 * cannot be counted under a newer grant. Day 0 starts at opt-in, even for someone using only the app. */
export async function observe(db: Db, id: Id<"creators">, flags: Mark[], occurredAt = Date.now()): Promise<boolean> {
  if (!flags.length) return false;
  const row = await usageFor(db, id);
  const now = Date.now();
  if (!row || row.expiresAt <= now || !Number.isFinite(occurredAt) || occurredAt < row.since || occurredAt > now) return false;
  const c = await db.get(id);
  if (!currentStudy(c,row,now)) return false;
  const day = Math.floor((occurredAt - row.since)/DAY_MS);
  if (day >= STUDY_DAYS) return false;
  const days = row.days;
  const item = days.find(d => d.day === day);
  const before = item?.flags ?? [];
  if (flags.every(m => before.includes(m))) return true;
  const values = marks.filter(m => before.includes(m) || flags.includes(m));
  if (item) item.flags = values;
  else days.push({day,flags:values});
  await db.patch(row._id,{days});
  return true;
}

export async function creatorChange(db: Db, before: Creator | null, after: Creator | null) {
  // Never allocate a study record from a background event. The opt-in
  // mutation is the only place that can create one.
  if (!before?.usageConsent?.enabled) return;
  const now = Date.now();
  // The phone claim writes all three facts in one server transaction.
  // A token, a delivery, Telegram or a stale status repair is insufficient.
  const paired = !before.channel.paired && after?.channel.paired && after.channel.kind === "imessage" &&
    after.channel.pairedAt === now && after.phoneVerifiedAt === now && after.messageConsentAt === now;
  const flags: Mark[] = [];
  if (after?.messagingPausedAt && !before.messagingPausedAt) flags.push("paused");
  if (after?.channel.optedOutAt && !before.channel.optedOutAt) flags.push("stopped");
  if (active(after, now) && !paired && !flags.length) return;
  const row = await usageFor(db, before._id);
  if (!row) return;
  // An unrelated creator write at the deadline must not take the row
  // from the scheduled deletion that also closes this grant. No observer
  // or report can read expired answers during the interval.
  if (row.expiresAt <= now && pilot(after) && after.usageConsent?.enabled &&
      after.usageConsent.revision === row.revision) return;
  if (!after || !active(after,now) || after.usageConsent?.revision !== row.revision) {
    await db.delete(row._id);
    return;
  }
  if (paired) flags.push("paired");
  await observe(db,before._id,flags,now);
}

export function messageMarks(before: Doc<"messages"> | null, after: Doc<"messages">): Mark[] {
  if (after.direction === "in") return !before && (after.kind ?? "inbound") === "inbound" ?
    (after.draftIncomingUntil || after.fileMime?.startsWith("video/") ? ["messageIn","sharedDraft"] : ["messageIn"]) : [];
  if (!after.deliveredAt || before?.deliveredAt || after.heldReason) return [];
  const flags: Mark[] = ["messageDelivered"];
  if (after.proactive && !after.request && !["hello","first_read","reminder","status"].includes(after.kind ?? "")) flags.push("suggestion");
  if (before?.deliveryError) flags.push("recovered");
  return flags;
}

export function projectMarks(before: Doc<"ideas"> | null, after: Doc<"ideas">, now = Date.now()): Mark[] {
  const a = after.project, previous = before?.project;
  if (!a || (before && before.creatorId !== after.creatorId) || previous?.stage === a.stage) return [];
  // Match the fresh write in core/projects or onboarding/starter. A copy
  // of an old state must not count as an action under a new grant.
  if (a.startedAt > now || a.startedAt !== (previous?.startedAt ?? now) ||
      a.changedAt !== Math.max(now, (previous?.changedAt ?? 0) + 1)) return [];
  if (a.stage === "parked") return ["parked"];
  const out: Mark[] = ["started"];
  if (!previous) out.push("projectCreated");
  if (a.stage === "filmed" || a.stage === "editing" || a.stage === "ready") out.push("filmed");
  if (a.stage === "filmed" && a.filmedAt === now && previous?.filmedAt === undefined &&
      previous?.readyAt === undefined && previous?.stage !== "editing" && previous?.stage !== "ready") out.push("markedFilmed");
  if (a.stage === "editing" || a.stage === "ready") out.push(a.stage);
  return out;
}

export function measured(row: Usage, now: number) {
  return row.version === VERSION && Number.isSafeInteger(row.revision) && row.revision > 0 &&
    Number.isFinite(row.since) && row.since <= now && row.expiresAt > now &&
    row.expiresAt === row.since + STUDY_DAYS * DAY_MS;
}
