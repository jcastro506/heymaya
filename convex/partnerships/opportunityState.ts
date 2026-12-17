import type { Doc } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { pausedByThem } from "../core/paused";
import { normalizeHandle, permalink } from "../reads/key";
import { partnershipsOpen, profile } from "./store";
import { checkedAt } from "./verification";
import {
  candidates,
  DAY,
  Discovery,
  fit,
  PROGRAMS,
  PROGRAM_TTL,
  TOPICS,
  topicFrom,
  type Program,
  type Progress,
  type Readiness,
} from "./programs";

type Creator = Doc<"creators">;
type Reader = QueryCtx | MutationCtx;
export const BUSY = 2 * 60_000;

export function pilotEligible(c: Creator | null): c is Creator {
  return !!c?.beta && c.beta.adultConfirmedAt > 0 && partnershipsOpen(c);
}

export async function session(ctx: Reader, c: Creator) {
  const { row, data } = await profile(ctx, c._id);
  const d = data.discovery ?? Discovery.parse({ topic: c.laneConfirmedAt ? topicFrom(c.niche) : undefined });
  const canSchedule = !pausedByThem(c) && !data.paused;
  if (d.epoch !== (c.contactEpoch ?? 0) || data.paused || (d.cadence === "weekly" && !canSchedule)) stop(d);
  return { c, row, data, d, canSchedule };
}
export type Session = Awaited<ReturnType<typeof session>>;

export function stop(d: Discovery) {
  d.cadence = "off";
  delete d.enabledAt;
  delete d.dueAt;
  delete d.requestId;
  delete d.epoch;
  d.available = [];
  d.checked = [];
}

export async function commit(ctx: MutationCtx, s: Session) {
  s.d.revision++;
  const data = { ...s.data, discovery: Discovery.parse(s.d) };
  const patch = { data, updatedAt: Date.now() };
  if (s.row) await ctx.db.patch(s.row._id, patch);
  else await ctx.db.insert("partnershipProfiles", { creatorId: s.c._id, ...patch });
}

/** An audience threshold needs a recent observation for the very same
 * connected account. Views, follower guesses and old handles never qualify. */
async function tiktokFollowers(ctx: Reader, c: Creator) {
  if (!c.handles.tiktok) return;
  const conn = await ctx.db
    .query("connections")
    .withIndex("by_creator", (q) => q.eq("creatorId", c._id).eq("provider", "zernio"))
    .first();
  if (conn?.status !== "connected") return;
  const acc = conn.zernioAccounts?.find(
    (a) =>
      a.platform === "tiktok" &&
      !a.needsReconnect &&
      a.canFetchAnalytics &&
      a.username &&
      normalizeHandle(a.username) === normalizeHandle(c.handles.tiktok!),
  );
  if (!acc) return;
  const now = Date.now();
  const rows = await ctx.db
    .query("followerSnapshots")
    .withIndex("by_creator_day", (q) => q.eq("creatorId", c._id))
    .order("desc")
    .take(16);
  const snap = rows
    .filter((r) => r.platform === "tiktok" && r.accountId === acc.accountId && r.at <= now && r.at > now - 7 * DAY)
    .sort((a, b) => b.at - a.at)[0];
  return snap && Number.isSafeInteger(snap.followers) && snap.followers >= 0 ? snap.followers : undefined;
}

export async function readiness(ctx: Reader, s: Session): Promise<Readiness> {
  const { paidOnly, dealTypes, excludedBrands } = s.data;
  return {
    paidOnly,
    dealTypes,
    excludedBrands,
    followers: s.d.topic === "fashion" && !paidOnly && !s.d.feesOnly ? await tiktokFollowers(ctx, s.c) : undefined,
  };
}

/** Existing public observations for this owner's active watchlist only.
 * A mention is a research lead. It cannot be converted to a pitch or brief. */
async function sightings(ctx: Reader, s: Session) {
  const out: Array<{ handle: string; author: string; url: string; sampledAt: number }> = [];
  const d = s.d;
  if (!d.enabledAt || !d.completedAt || s.data.paidOnly || d.feesOnly || d.completedAt <= Date.now() - 7 * DAY) return out;
  const skip = new Set(s.data.excludedBrands.map(normalizeHandle));
  for (const i of d.items)
    if (i.hiddenAt || i.passedAt) {
      skip.add(i.key);
      const p = PROGRAMS.find((p) => p.key === i.key);
      if (p) skip.add(normalizeHandle(p.brand.replace(/\s/g, "")));
    }
  const tracked = await ctx.db
    .query("trackedAccounts")
    .withIndex("by_owner_status", (q) => q.eq("creatorId", s.c._id).eq("status", "active"))
    .take(8);
  for (const account of tracked) {
    if (account.platform !== "tiktok" || account.unavailableSince || !/^[a-z0-9._]{2,24}$/i.test(account.handle)) continue;
    const rows = await ctx.db
      .query("observations")
      .withIndex("by_author", (q) =>
        q
          .eq("platform", "tiktok")
          .eq("authorHandle", account.handle)
          .gte("sampledAt", Date.now() - 7 * DAY),
      )
      .order("desc")
      .take(6);
    for (const row of rows) {
      if (!row.paidPromotion || !row.mentions?.length || row.sampledAt > Date.now() || row.sampledAt < account.createdAt)
        continue;
      const url = permalink(row.url);
      if (url !== "https://www.tiktok.com/@" + account.handle.toLowerCase() + "/video/" + row.postId) continue;
      const handle = row.mentions
        .map(normalizeHandle)
        .find(
          (h) =>
            /^[a-z0-9._]{2,24}$/.test(h) &&
            !skip.has(h) &&
            h !== account.handle &&
            h !== normalizeHandle(s.c.handles.tiktok ?? ""),
        );
      if (!handle) continue;
      out.push({ handle, author: account.handle, url, sampledAt: row.sampledAt });
      return out;
    }
  }
  return out;
}

export async function live(ctx: Reader, s: Session, i: Progress, p: Program) {
  return (
    !!s.d.enabledAt &&
    s.d.available.includes(p.key) &&
    !!i.checkedAt &&
    i.checkedAt + PROGRAM_TTL > Date.now() &&
    (await checkedAt(ctx, p)) === i.checkedAt
  );
}

function status(i: Progress) {
  if (i.hiddenAt) return "hidden";
  if (i.passedAt) return "passed";
  if (i.outcome) return i.outcome;
  if (i.repliedAt) return "replied";
  if (i.sentAt) return "sent";
  if (i.handoffAt) return "handoff";
  if (i.draftedAt) return "draft";
  if (i.openedAt) return "opened";
  return i.savedAt ? "saved" : "new";
}

async function cardsFor(ctx: Reader, s: Session, eligible: Program[]) {
  const out = [];
  for (const p of eligible) {
    const i = s.d.items.find((i) => i.key === p.key);
    if (!i?.checkedAt || !s.d.available.includes(p.key) || i.outcome || i.sentAt) continue;
    const valid = await live(ctx, s, i, p);
    out.push({
      key: p.key,
      brand: p.brand,
      route: p.route,
      kind: p.kind,
      state: status(i),
      saved: !!i.savedAt,
      fit: fit(p, s.d),
      verified: p.verified,
      missing: p.missing,
      next: p.next,
      source: new URL(p.url).hostname.replace(/^www\./, ""),
      checkedAt: i.checkedAt,
      expiresAt: i.checkedAt + PROGRAM_TTL,
      valid,
    });
  }
  return out;
}

export async function view(ctx: Reader, s: Session) {
  const { c, d } = s;
  const facts = await readiness(ctx, s);
  const cards = await cardsFor(ctx, s, candidates(d, facts));
  const history = d.items.flatMap((i) => {
    const p = PROGRAMS.find((p) => p.key === i.key);
    if (
      !p ||
      cards.some((card) => card.key === i.key) ||
      !(
        i.hiddenAt ||
        i.passedAt ||
        i.sentAt ||
        i.repliedAt ||
        i.outcome ||
        i.savedAt ||
        i.handoffAt ||
        i.draftedAt ||
        i.openedAt
      )
    )
      return [];
    return [
      {
        key: i.key,
        brand: p.brand,
        kind: p.kind,
        route: p.route,
        saved: !!i.savedAt,
        state: status(i),
        reported: !!i.sentAt,
        sentAt: i.sentAt ?? null,
        repliedAt: i.repliedAt ?? null,
      },
    ];
  });
  const pendingUntil = d.requestId && d.requestedAt ? d.requestedAt + BUSY : null;
  const footer =
    d.topic === "fashion" &&
    !(facts.paidOnly || d.feesOnly) &&
    !d.items.some((i) => i.key === "tribe" && (i.hiddenAt || i.passedAt)) &&
    (facts.followers ?? -1) < 3000
      ? "I left out any audience requirements I couldn’t confirm from a current connected account."
      : null;
  return {
    owner: String(c._id),
    revision: d.revision,
    cadence: d.cadence,
    topic: d.topic,
    studio: d.studio,
    topics: Object.entries(TOPICS).map(([key, title]) => ({ key, title })),
    feesOnly: d.feesOnly || facts.paidOnly,
    feesLocked: facts.paidOnly,
    canSchedule: s.canSchedule,
    enabled: !!d.enabledAt,
    dueAt: d.dueAt ?? null,
    pendingUntil,
    completedAt: d.completedAt ?? null,
    paused: s.data.paused,
    unavailable: d.checked.length - d.available.length,
    footer,
    cards,
    history,
    sightings: await sightings(ctx, s),
  };
}

export type DealsView = Awaited<ReturnType<typeof view>>;

export async function pilotDeals(ctx: Reader, c: Creator) {
  return pilotEligible(c) ? view(ctx, await session(ctx, c)) : null;
}
