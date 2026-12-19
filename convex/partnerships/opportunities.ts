/**
 * S7d. The public mutation takes only a typed selection and a revision for the
 * signed-in creator. The chat route derives the selection from a live inbound.
 * Neither route accepts an address, a URL, a pitch body or a send instruction.
 */
import { v } from "convex/values";
import { observe, type Mark } from "../lib/usage";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import {
  internalAction,
  internalQuery,
  type ActionCtx,
  type MutationCtx,
} from "../_generated/server";
import { internalMutation, mutation } from "../lib/functions";
import { creatorForIdentity } from "../core/identity";
import { replySuperseded } from "../core/burst";
import { pausedByThem } from "../core/paused";
import {
  candidates,
  coodyPitch,
  DAY,
  Discovery,
  PROGRAMS,
  Studio,
  Topic,
  routeReason,
  type Progress,
} from "./programs";
import { digestKey } from "../reads/key";
import { topicSearch } from "./topicSearch";
import {
  meritsChoice,
  optionsFor,
  reserveChoice,
  selectOption,
  type Options,
} from "./choice";
import { checkedAt, verify } from "./verification";
import { requestedFollowers } from "./fitEvidence";
import {
  BUSY,
  commit,
  live,
  pilotEligible,
  proofCurrent,
  readiness,
  session,
  stop,
  view,
  type Session,
} from "./opportunityState";
import {
  eligibility,
  HELP,
  intent,
  Operation,
  reviewOffer,
  SEND,
  SPONSOR,
  suggestion,
  WHERE,
  type Change,
} from "./pilotChat";

const WEEK = 7 * DAY;
const workArgs = { creatorId: v.id("creators"), requestId: v.number() };
type Ticket = { creatorId: Id<"creators">; requestId: number };
type Reply = {
  ok: boolean;
  body: string;
  revision?: number;
  url?: string;
  draft?: { email: string; subject: string; body: string; tip: string };
};
type Step = { reply: Reply; ticket?: Ticket };
const problem = (body: string): Reply => ({ ok: false, body });
const stale = () =>
  problem("Deals changed. Check the latest version in the app.");
const ok = (body: string): Reply => ({ ok: true, body });
const unverified = () =>
  problem("Check for a current match in Deals before using that route.");

async function later(ctx: MutationCtx, s: Session): Promise<void> {
  s.d.dueAt = Date.now() + WEEK;
  await ctx.scheduler.runAt(
    s.d.dueAt,
    internal.partnerships.opportunities.weekly,
    {
      creatorId: s.c._id,
      dueAt: s.d.dueAt,
      epoch: s.c.contactEpoch ?? 0,
    },
  );
}

/** Reserve a single run transactionally. A check once leaves an existing
 * schedule alone. A duplicate timer can't mint a second run for that week. */
async function begin(
  ctx: MutationCtx,
  s: Session,
  a: Change,
  timer = false,
  expanded = s.d.inboxCatalog === 2,
): Promise<Step> {
  const now = Date.now();
  const d = s.d;
  if (s.data.paused || ((timer || a.op === "weekly") && !s.canSchedule))
    return {
      reply: problem("Weekly checks are paused. You can change this in Deals."),
    };
  const changing =
    expanded !== (d.inboxCatalog === 2) ||
    (a.topic && a.topic !== d.topic) ||
    (a.studio && a.studio !== d.studio) ||
    (a.feesOnly !== undefined && a.feesOnly !== d.feesOnly);
  if (a.op === "weekly" && d.cadence === "weekly" && !changing && !timer)
    return {
      reply: ok("Weekly checks are already on. Results stay in Deals."),
    };
  if (
    !timer &&
    d.requestId &&
    d.requestedAt &&
    d.requestedAt + BUSY > now &&
    !changing &&
    a.op !== "weekly"
  )
    return { reply: ok("I’m already checking. Results will be in Deals.") };
  if (a.topic) d.topic = a.topic;
  if (a.studio) d.studio = a.studio;
  if (a.feesOnly !== undefined) d.feesOnly = a.feesOnly;
  if (expanded) d.inboxCatalog = 2;
  else delete d.inboxCatalog;
  if (changing) {
    d.checked = [];
    d.available = [];
    delete d.completedAt;
  }
  d.enabledAt ??= now;
  d.epoch = s.c.contactEpoch ?? 0;
  if (a.op === "weekly") d.cadence = "weekly";
  if (timer || (d.cadence === "weekly" && !d.dueAt)) await later(ctx, s);
  d.requestedAt = now;
  d.requestId = d.revision + 1;
  await commit(ctx, s);
  if (!timer)
    await observe(ctx.db, s.c._id, [a.op === "weekly" ? "weekly" : "check"]);
  return {
    reply: {
      ...ok(
        a.op === "weekly"
          ? "Weekly checks are on. Results stay in Deals."
          : "Checking official pages.",
      ),
      revision: d.revision,
    },
    ticket: { creatorId: s.c._id, requestId: d.requestId },
  };
}

const resetLatest = (i: Progress) => {
  if (i.outcome) {
    delete i.outcome;
    delete i.outcomeAt;
  } else if (i.repliedAt) delete i.repliedAt;
  else delete i.sentAt;
};

/** A saved card and an external handoff are separate from a creator's report.
 * No external action, receipt, delivery claim, lead or fee can be written here. */
async function change(ctx: MutationCtx, s: Session, a: Change): Promise<Reply> {
  const d = s.d;
  if (a.op === "off" || a.op === "forget") {
    if (a.op === "forget") s.d = Discovery.parse({ revision: d.revision });
    else stop(d);
    s.d.revokedAt = Date.now();
    await commit(ctx, s);
    return {
      ...ok(
        a.op === "forget"
          ? "Deals preferences and history cleared."
          : "Checks are off. I won’t look for matches until you ask.",
      ),
      revision: s.d.revision,
    };
  }
  const p = PROGRAMS.find((p) => p.key === a.key);
  const i = d.items.find((i) => i.key === a.key);
  if (!p || !i) return problem("Which match? Open Deals or tell me the brand.");
  const now = Date.now();
  const current = async () => {
    if (i.sentAt || i.outcome || !(await live(ctx, s, i, p))) return false;
    const facts = await readiness(ctx, s);
    return proofCurrent(i, p, facts) && candidates(d, facts).includes(p) ? facts : false;
  };
  let result: Reply;
  switch (a.op) {
    case "hide":
      if (!i.hiddenAt) i.hiddenAt = now;
      result = ok("I’ll leave " + p.brand + " out of future checks.");
      break;
    case "pass":
      if (i.sentAt || i.outcome) return stale();
      i.passedAt ??= now;
      delete i.savedAt;
      result = ok("I’ll skip that opportunity.");
      break;
    case "restore":
      delete i.hiddenAt;
      delete i.passedAt;
      result = ok("I can include it on your next check.");
      break;
    case "unsave":
      delete i.savedAt;
      result = ok("Removed from saved.");
      break;
    case "save":
      if (!(await current())) return unverified();
      i.savedAt ??= now;
      result = ok("Saved " + p.brand + " in Deals.");
      break;
    case "open":
      if (!(await current())) return unverified();
      i.openedAt ??= now;
      result = { ...ok("Opening the official page."), url: p.url };
      break;
    case "draft":
    case "handoff": {
      const facts = await current();
      if (!facts) return unverified();
      if (p.route !== "inquiry" || !p.email || !p.subject || !p.draft || !p.tip)
        return problem(
          p.brand +
            " provides an application route. Use its official page in Deals. I don’t have a verified pitch address.",
        );
      const camping = p.key === "coody" ? facts.evidence?.subjects.camping : undefined;
      if (a.op === "handoff") {
        if (!i.draftedAt) return stale();
        i.handoffAt ??= now;
      } else {
        i.draftedAt ??= now;
        if (camping?.samples) i.proof = facts.evidence?.revision;
      }
      // Only the reviewed version can be handed off. A new sample arriving
      // between draft and handoff must not introduce a new claim.
      const body =
        camping?.samples && i.proof
          ? coodyPitch(camping.publicPosts ? "public" : "sample")
          : p.draft;
      result = {
        ...ok(
          a.op === "handoff"
            ? "You review and send it yourself."
            : "An editable draft for " +
                p.brand +
                " is in Deals. " +
                p.tip +
                "\n\n" +
                body,
        ),
        draft: {
          email: p.email,
          subject: p.subject,
          body,
          tip: p.tip,
        },
      };
      break;
    }
    case "sent":
      if (
        !(
          i.openedAt ||
          i.handoffAt ||
          i.draftedAt ||
          i.savedAt ||
          d.available.includes(i.key)
        ) ||
        i.hiddenAt ||
        i.passedAt
      )
        return stale();
      i.sentAt ??= now;
      result = ok(
        p.route === "application"
          ? "Marked as applied, based on what you told me."
          : "Marked as sent by you. I can’t verify delivery.",
      );
      break;
    case "replied":
      if (!i.sentAt || i.hiddenAt || i.passedAt)
        return problem(
          "Mark your outreach first so I can track the right reply.",
        );
      i.repliedAt ??= now;
      if (i.outcome === "noReply") {
        delete i.outcome;
        delete i.outcomeAt;
      }
      result = ok(
        "Marked as replied. If you want help, paste just the terms and leave out contact details.",
      );
      break;
    case "booked":
    case "declined":
    case "noReply":
      if (
        !i.sentAt ||
        i.hiddenAt ||
        i.passedAt ||
        (a.op === "noReply" && i.repliedAt)
      )
        return stale();
      if (i.outcome !== a.op) {
        i.outcome = a.op;
        i.outcomeAt = now;
      }
      result = ok("I updated the outcome for " + p.brand + ".");
      break;
    case "undo":
      resetLatest(i);
      result = ok("Undid the latest report.");
      break;
    default:
      return stale();
  }
  await commit(ctx, s);
  const event: Partial<Record<typeof a.op, Mark>> = {
    open: "open",
    save: "save",
    pass: "pass",
    draft: "draft",
    handoff: "handoff",
    sent: "sent",
    replied: "replied",
    booked: "outcome",
    declined: "outcome",
    noReply: "outcome",
  };
  const mark = event[a.op];
  if (mark) await observe(ctx.db, s.c._id, [mark], now);
  return { ...result, revision: d.revision };
}

export const update = mutation({
  args: {
    owner: v.string(),
    revision: v.number(),
    op: v.string(),
    key: v.optional(v.string()),
    topic: v.optional(v.string()),
    studio: v.optional(v.string()),
    feesOnly: v.optional(v.boolean()),
  },
  handler: async (ctx, a): Promise<Reply> => {
    const c = await creatorForIdentity(ctx);
    // Version the app's manual check without changing its public signature.
    // Only these two values can opt in. Switching back to an older client
    // invalidates its incompatible pending results on the next check.
    const expanded = a.op === "checkV2" || a.op === "weeklyV2";
    const op = Operation.safeParse(expanded ? a.op.slice(0, -2) : a.op);
    const topic = Topic.optional().safeParse(a.topic);
    const studio = Studio.optional().safeParse(a.studio);
    if (
      !pilotEligible(c) ||
      c._id !== a.owner ||
      !op.success ||
      !topic.success ||
      !studio.success
    )
      return stale();
    const s = await session(ctx, c);
    if (a.revision !== s.d.revision) return stale();
    if (op.data === "check" || op.data === "weekly") {
      const start = await begin(ctx, s, {
        op: op.data,
        topic: topic.data,
        studio: studio.data,
        feesOnly: a.feesOnly,
      }, false, expanded);
      if (start.ticket)
        await ctx.scheduler.runAfter(
          0,
          internal.partnerships.opportunities.refresh,
          start.ticket,
        );
      return start.reply;
    }
    return change(ctx, s, { op: op.data, key: a.key });
  },
});

export const weekly = internalMutation({
  args: { creatorId: v.id("creators"), dueAt: v.number(), epoch: v.number() },
  handler: async (ctx, a): Promise<boolean> => {
    const c = await ctx.db.get(a.creatorId);
    if (
      !pilotEligible(c) ||
      pausedByThem(c) ||
      a.epoch !== (c.contactEpoch ?? 0) ||
      a.dueAt > Date.now()
    )
      return false;
    const s = await session(ctx, c);
    if (!s.canSchedule || s.d.cadence !== "weekly" || s.d.dueAt !== a.dueAt)
      return false;
    const start = await begin(ctx, s, { op: "weekly" }, true);
    if (!start.ticket) return false;
    await ctx.scheduler.runAfter(
      0,
      internal.partnerships.opportunities.refresh,
      start.ticket,
    );
    return true;
  },
});

function active(s: Session, a: Ticket) {
  return (
    !!s.d.enabledAt &&
    !!s.d.requestedAt &&
    s.d.requestId === a.requestId &&
    s.d.requestedAt + BUSY > Date.now()
  );
}

type Wanted = { topic: Topic; keys: string[]; canResearch: boolean };
export const requested = internalQuery({
  args: workArgs,
  handler: async (ctx, a): Promise<Wanted | null> => {
    const c = await ctx.db.get(a.creatorId);
    if (!pilotEligible(c)) return null;
    const s = await session(ctx, c);
    if (!active(s, a)) return null;
    const facts = await readiness(ctx, s);
    const list = candidates(s.d, facts);
    return {
      topic: s.d.topic,
      keys: list.map((p) => p.key),
      canResearch: list.some((p) => routeReason(p, facts)),
    };
  },
});

type Check = { checked: string[]; hints: string[] };
type Choice = { key: string; pick?: string | null; options?: Options };
const checkArgs = {
  ...workArgs,
  checked: v.array(v.string()),
  hints: v.optional(v.array(v.string())),
};

/** Build in a fresh owner transaction both before ranking and after I/O.
 * A decision never escapes its original set of options, facts and receipts. */
async function shortlist(ctx: MutationCtx, s: Session, a: Check) {
  const facts = await readiness(ctx, s);
  const eligible = candidates(s.d, facts, a.hints).filter((p) =>
    a.checked.includes(p.key),
  );
  const available = [];
  for (const p of eligible) {
    const at = await checkedAt(ctx, p);
    if (at) available.push({ p, at });
  }
  const options = optionsFor(
    s.d,
    facts,
    available.map((x) => x.p),
  );
  const key = await digestKey(
    JSON.stringify([
      "fit-v1",
      facts.evidence?.revision,
      options,
      available.map((x) => x.at),
    ]),
  );
  return { eligible, available, facts, options, key };
}

export const prepareChoice = internalMutation({
  args: checkArgs,
  handler: async (ctx, a): Promise<Choice | null> => {
    const c = await ctx.db.get(a.creatorId);
    if (!pilotEligible(c)) return null;
    const s = await session(ctx, c);
    if (!active(s, a)) return null;
    const { options, key } = await shortlist(ctx, s, {
      checked: a.checked,
      hints: a.hints ?? [],
    });
    if (!meritsChoice(options)) return { key };
    const recent = s.d.lastChoice;
    if (
      recent &&
      recent.key === key &&
      recent.at <= Date.now() &&
      recent.at > Date.now() - DAY
    )
      return { key, pick: recent.pick };
    if (
      !process.env.OPENROUTER_API_KEY ||
      process.env.EVAL_FAKES === "1" ||
      process.env.MODEL_FAKE === "1"
    )
      return { key };
    if (!(await reserveChoice(ctx, c))) return { key };
    return { key, options };
  },
});

export const complete = internalMutation({
  args: {
    ...checkArgs,
    key: v.optional(v.string()),
    pick: v.optional(v.union(v.string(), v.null())),
  },
  handler: async (ctx, a): Promise<string | null> => {
    const c = await ctx.db.get(a.creatorId);
    if (!pilotEligible(c)) return null;
    const s = await session(ctx, c);
    if (!active(s, a)) return null;
    const d = s.d;
    const { eligible, available, facts, key } = await shortlist(ctx, s, {
      checked: a.checked,
      hints: a.hints ?? [],
    });
    const choice =
      a.key === key &&
      (a.pick === null || available.some((x) => x.p.key === a.pick))
        ? a.pick
        : undefined;
    const started = (id: string) =>
      d.items.some(
        (i) =>
          i.key === id &&
          (i.savedAt || i.draftedAt || i.handoffAt || i.openedAt),
      );
    const ranked = available
      .filter((x) => choice !== null || started(x.p.key))
      .sort((a, b) => Number(b.p.key === choice) - Number(a.p.key === choice));
    // Keep an already saved, eligible card actionable even if it wasn't in
    // the day's first three. No new card on an explicit abstention.
    const visible = ranked.filter((x, i) => i < 3 || started(x.p.key));
    const failed = eligible
      .filter((p) => !available.some((x) => x.p.key === p.key))
      .map((p) => p.key);
    d.available = visible.map((x) => x.p.key);
    d.checked = [...d.available, ...failed];
    for (const { p, at } of visible) {
      const i = d.items.find((i) => i.key === p.key);
      let proof = routeReason(p, facts)
        ? facts.evidence?.revision
        : undefined;
      // A fresh source check cannot renew a pitch based on withdrawn work.
      if (p.route === "inquiry" && i?.draftedAt && i.proof) {
        if (i.proof === facts.evidence?.revision) proof = i.proof;
        else delete i.draftedAt;
      }
      if (i) Object.assign(i, { checkedAt: at, proof });
      else
        d.items.push({
          key: p.key,
          checkedAt: at,
          presentedAt: Date.now(),
          proof,
        });
    }
    if (
      choice !== undefined &&
      (!d.lastChoice ||
        d.lastChoice.key !== key ||
        d.lastChoice.at <= Date.now() - DAY)
    )
      d.lastChoice = { key, pick: choice, at: Date.now() };
    d.completedAt = Date.now();
    delete d.requestId;
    await commit(ctx, s);
    if (d.available.length && choice !== null)
      await observe(ctx.db, c._id, ["match"], d.requestedAt);
    if (choice === null)
      return "I couldn’t find a strong new fit. Your saved work is still in Deals.";
    return suggestion(await view(ctx, s), Date.now());
  },
});

async function run(ctx: ActionCtx, a: Ticket): Promise<string | null> {
  const api = internal.partnerships.opportunities;
  const req: Wanted | null = await ctx.runQuery(api.requested, a);
  if (!req) return null;
  // Optional shared lookup by a fixed topic enum. Search results can only
  // break ties between routes independently verified on official domains.
  const [hints] = await Promise.all([
    req.canResearch
      ? topicSearch(ctx, req.topic).catch(() => [])
      : Promise.resolve([]),
    Promise.all(
      PROGRAMS.filter((p) => req.keys.includes(p.key)).map((p) =>
        verify(ctx, p).catch(() => undefined),
      ),
    ),
  ]);
  const checked = {
    ...a,
    checked: req.keys,
    hints: hints.filter((k) => req.keys.includes(k)),
  };
  const choice: Choice | null = await ctx.runMutation(
    api.prepareChoice,
    checked,
  );
  if (!choice) return null;
  const pick = choice.options
    ? await selectOption(ctx, a.creatorId, choice.options)
    : choice.pick;
  return ctx.runMutation(api.complete, { ...checked, key: choice.key, pick });
}
export const refresh = internalAction({
  args: workArgs,
  handler: async (ctx, a): Promise<void> => {
    await run(ctx, a);
  },
});

const chatArgs = { creatorId: v.id("creators"), messageId: v.id("messages") };
type ChatStep = Step & {
  privateOffer?: boolean;
  surface: Doc<"messages">["surface"];
};
const recent = (m: Doc<"messages">, c: Doc<"creators">) =>
  m.creatorId === c._id &&
  m.direction === "in" &&
  (m.kind ?? "inbound") === "inbound" &&
  !m.withdrawnAt &&
  !m.memoryExcludedAt &&
  !m.fileId &&
  !m.fileMime &&
  (m.contactEpoch ?? 0) === (c.contactEpoch ?? 0);

export const fromMessage = internalMutation({
  args: { ...chatArgs, burst: v.array(v.id("messages")) },
  handler: async (ctx, a): Promise<ChatStep | null> => {
    const c = await ctx.db.get(a.creatorId);
    if (
      !pilotEligible(c) ||
      !a.burst.length ||
      a.burst.length > 30 ||
      a.burst.at(-1) !== a.messageId
    )
      return null;
    const inbound = await Promise.all(a.burst.map((id) => ctx.db.get(id)));
    const m = inbound.at(-1);
    if (
      !m ||
      !inbound.every((item) => item && recent(item, c)) ||
      (await replySuperseded(ctx, m._id, Date.now()))
    )
      return null;
    const surface = m.surface;
    const respond = (reply: Reply) => ({ surface, reply });
    const rows = await ctx.db
      .query("messages")
      .withIndex("by_creator_and_ts", (q) =>
        q.eq("creatorId", c._id).lte("ts", m.ts),
      )
      .order("desc")
      .take(16);
    const prior = rows.find((r) => r.direction === "out" && !r.withdrawnAt);
    const inDeals =
      !!prior?.dedupeKey?.startsWith("pilot-deals:") &&
      (prior.contactEpoch ?? 0) === (c.contactEpoch ?? 0) &&
      m.ts - prior.ts < 60 * 60_000;
    const text = inbound.map((item) => item!.body).join("\n");
    const command = intent(text, inDeals);
    if (!command) return null;
    if (command.op === "review")
      return { ...respond(ok(reviewOffer(text))), privateOffer: true };
    if (command.op === "replyCopy") {
      // Only reuse the fixed copy from our own delivered, redacted review.
      // The original pasted offer stays excluded even on a follow-up.
      const copy = prior?.kind === "offer_review" && prior.deliveredAt && !prior.memoryExcludedAt
        ? prior.body.match(/\n“(Thanks for reaching out\.[^”\n]+)”$/)?.[1] : null;
      return respond(ok(copy ?? "I’d hold off on replying until you’ve verified the offer."));
    }
    if (command.op === "sponsor") return respond(ok(SPONSOR));
    if (command.op === "location") return respond(ok(WHERE));
    if (command.op === "eligibility") {
      const count = command.useMyCount ? await requestedFollowers(ctx, c) : undefined;
      return respond(ok(eligibility(command.useMyCount, count)));
    }
    if (command.op === "help") return respond(ok(HELP));
    if (command.op === "send") return respond(ok(SEND));
    if (inbound.length > 1) return null;
    const s = await session(ctx, c);
    const d = s.d;
    if (command.op === "status") {
      const v = await view(ctx, s);
      const reports = v.history.filter((h) => h.reported);
      return respond(
        ok(
          (reports.length
            ? reports.map((h) => h.brand + " · " + h.state).join("\n") + "\n"
            : "") + (v.cards.length ? suggestion(v, Date.now()) : HELP),
        ),
      );
    }
    if (
      d.lastMessageId === String(m._id) ||
      (d.lastMessageAt && d.lastMessageAt >= m.ts) ||
      m.ts < Date.now() - DAY ||
      m.ts > Date.now() + 60_000 ||
      (d.revokedAt && Math.min(m.ts, m._creationTime) <= d.revokedAt) ||
      (s.row && s.row.updatedAt > m._creationTime)
    )
      return null;
    d.lastMessageId = String(m._id);
    d.lastMessageAt = m.ts;
    if (command.op === "qualification") {
      const fact = command.fact;
      if (fact === "us" || fact === "other") d.market = fact;
      if (fact === "clearRegion") delete d.market;
      if (fact === "campsite") d.campsiteBookedAt = m.ts;
      if (fact === "clearBooking") delete d.campsiteBookedAt;
      // Cancel an in-flight recommendation. A declaration isn't a request
      // to look for work or permission to change the existing schedule.
      delete d.requestId;
      delete d.lastChoice;
      delete d.completedAt;
      d.available = [];
      d.checked = [];
      await commit(ctx, s);
      const what = {
        us: "I’ll use the US for Deals.",
        other: "I’ll leave out US-only opportunities.",
        clearRegion: "I cleared your Deals region.",
        campsite:
          "I’ll count your Campspot booking for Deals for up to 90 days.",
        clearBooking: "I cleared that booking from Deals.",
      };
      return respond(ok(what[fact] + " Your next check will use that change."));
    }
    if (command.op === "check" || command.op === "weekly")
      return { ...(await begin(ctx, s, command)), surface };
    if (command.op === "off") return respond(await change(ctx, s, command));
    if (!("key" in command)) return null;
    let key = command.key;
    if (!key && command.brand) {
      const choices = d.items.filter((i) =>
        PROGRAMS.some((p) => p.key === i.key && p.brand === command.brand),
      );
      if (choices.length === 1) key = choices[0].key;
    }
    if (!key && !command.brand && inDeals) {
      const choices = d.items.filter(
        (i) =>
          !i.hiddenAt &&
          !i.passedAt &&
          !i.outcome &&
          (command.op === "sent"
            ? !i.sentAt && (i.handoffAt || i.draftedAt || i.openedAt)
            : ["booked", "declined", "noReply", "replied"].includes(command.op)
              ? i.sentAt
              : d.available.includes(i.key) && !i.sentAt),
      );
      if (choices.length === 1) key = choices[0].key;
    }
    if (!key)
      return respond(
        problem(
          "Which brand do you mean? You can also pick the exact match in Deals.",
        ),
      );
    return respond(await change(ctx, s, { ...command, key }));
  },
});

/** Inbound messages stay in their owner's chat history. The usual recall,
 * preferences and memory extraction must never reuse a pasted offer. */
export const excludeOffer = internalMutation({
  args: { creatorId: v.id("creators"), messages: v.array(v.id("messages")) },
  handler: async (ctx, a): Promise<void> => {
    for (const id of a.messages.slice(0, 30)) {
      const m = await ctx.db.get(id);
      if (
        m?.creatorId === a.creatorId &&
        m.direction === "in" &&
        !m.memoryExcludedAt
      )
        await ctx.db.patch(m._id, { memoryExcludedAt: Date.now() });
    }
  },
});

export const chat = internalAction({
  args: chatArgs,
  handler: async (ctx, a): Promise<boolean> => {
    const burst = (
      await ctx.runQuery(internal.core.burst.burstFor, {
        messageId: a.messageId,
      })
    ).map((m) => m.id);
    const step: ChatStep | null = await ctx.runMutation(
      internal.partnerships.opportunities.fromMessage,
      {
        ...a,
        burst,
      },
    );
    if (!step) return false;
    try {
      const body = step.ticket ? await run(ctx, step.ticket) : step.reply.body;
      if (body)
        await ctx.runMutation(internal.core.messages.send, {
          creatorId: a.creatorId,
          surface: step.surface,
          body,
          dedupeKey: "pilot-deals:" + a.messageId,
          proactive: false,
          kind: step.privateOffer ? "offer_review" : "reply",
          answering: a.messageId,
        });
    } finally {
      if (step.privateOffer)
        await ctx.runMutation(
          internal.partnerships.opportunities.excludeOffer,
          {
            creatorId: a.creatorId,
            messages: burst,
          },
        );
    }
    return true;
  },
});
