import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

/**
 * Fleet clocks (plan §6 Sprint 2, §16.2). Per-creator cadence is computed in the
 * creator's timezone inside the jobs these fire; nothing here knows a timezone.
 */
const crons = cronJobs();

// The queue backstop. Anything a creator is waiting on is drained inline by `deliverNow`.
crons.interval("drain jobs", { minutes: 1 }, internal.core.scheduler.drainJobs, {});

// The tracked-account sampler: one read per distinct admired account per 6 h, fleet-wide (§13.2).
crons.interval("sample tracked accounts", { hours: 6 }, internal.scout.sampler.run, {});

// The niche sweep: one search per distinct lane keyword per day, shared across creators (§3.2).
// After the sweep, so the lane is fresh: offer one recurring account to watch (§13.9).
crons.daily("grow the roster", { hourUTC: 15, minuteUTC: 30 }, internal.scout.roster.run, {});
crons.daily("sweep lane keywords", { hourUTC: 11, minuteUTC: 30 }, internal.scout.sweep.run, {});

// The daily readback: their own posts and numbers, and a `win` signal when one crosses 3× (§21.5).
// B1: every 6 h (was daily): a post that pops is noticed the same morning, not the next day. ~4 feed reads a creator a day.
crons.interval("readback own posts", { hours: 6 }, internal.scout.readback.run, {});

// The scout: rails then judgment, per creator, in their daytime; the gate holds the cap and quiet hours (§13.8).
crons.hourly("scout", { minuteUTC: 5 }, internal.core.timedJobs.run, { job: "scout" });

// The calendar sync: every connected calendar, every 30 minutes; push channels are post-pilot (§12.5).
crons.interval("sync calendars", { minutes: 30 }, internal.calendar.sync.runAll, {});

// Taste (§13.10): silence on an idea becomes an event after 72 h; the taste note is rewritten weekly.
crons.daily("expire ignored ideas", { hourUTC: 2, minuteUTC: 0 }, internal.taste.events.expireIgnored, {});
// Sprint 4c: what actually happened, folded back into taste. Needs no tap from the creator.
crons.daily("learn from outcomes", { hourUTC: 3, minuteUTC: 20 }, internal.taste.outcomes.runAll, {});
// An unanswered question stops being askable when their day ends; without this the
// open-question rail mutes the scout forever (the function existed with no caller).
/**
 * ⚠️ HOURLY, not daily. The per-creator logic expires a question only once THEIR day has
 * ended, so running it once at a fixed UTC hour meant the sweep landed at 10pm for an
 * Eastern creator: a question asked on Monday evening blocked the scout for the whole of
 * Tuesday. Hourly makes it land just after each creator's own midnight, wherever they are.
 */
crons.hourly("expire stale questions", { minuteUTC: 10 }, internal.core.timedJobs.run, { job: "expire stale questions" });
crons.daily("taste profiles", { hourUTC: 9, minuteUTC: 0 }, internal.taste.profile.runAll, {});

// The weekly review: Sunday morning on each creator's clock; the hourly check finds who is due (§11.2 #14).
crons.hourly("weekly review", { minuteUTC: 35 }, internal.core.timedJobs.run, { job: "weekly review" });
// Sprint 4b: the week plan, Sunday evening on each creator's clock, after the review.
crons.hourly("week plan", { minuteUTC: 40 }, internal.core.timedJobs.run, { job: "week plan" });

// Nightly consolidation (§15.7 layer 3, code half): expired notes tombstoned, the reply hour learned.
crons.daily("consolidate", { hourUTC: 3, minuteUTC: 0 }, internal.agent.consolidate.nightly, {});
crons.daily("reconcile schedule rows", { hourUTC: 2, minuteUTC: 40 }, internal.core.timedJobs.run, { job: "reconcile schedule rows" });

// The first week's day-4 invitation (§1): hers to initiate, enforced as a schedule row.
crons.hourly("first week", { minuteUTC: 50 }, internal.core.timedJobs.run, { job: "first week" });

// Sprint 3c: last night's real outbound through the checks and the judge, every night.
crons.daily("eval recent outbound", { hourUTC: 4, minuteUTC: 0 }, internal.eval.run.recent, {});

// Trends (scout/trends, 2026-10-13): after the lane sweep and the sound signals, so today's lane sounds are in.
// Replaced the format watch, which read TikTok's trending feed: tested live, a random For You batch weeks old.
crons.daily("trends", { hourUTC: 13, minuteUTC: 0 }, internal.scout.trends.run, {});

// Sound signals (§13.8): a sound two or more lane accounts used this week, once a day, after the sweep.
crons.daily("sound signals", { hourUTC: 12, minuteUTC: 30 }, internal.scout.sounds.run, {});

// Nothing fails silently (§16): one operator message an hour when something new went wrong.
crons.hourly("operator alerts", { minuteUTC: 20 }, internal.core.timedJobs.run, { job: "operator alerts" });

// Retention (§16.5): messages 12 months, calendar fields 90 days rolling, expired oauth states; nightly, bounded.
crons.interval("expire public observations", {minutes:2}, internal.scout.discovery.trim, {});
crons.interval("expire vendor cache", {minutes:5}, internal.reads.cache.trim, {});
crons.daily("retention", { hourUTC: 3, minuteUTC: 30 }, internal.core.retention.nightly, {});

// Creator-facing status (§7 S3): "behind today" / "couldn't see TikTok today", once a day each, only when true.
crons.hourly("creator status", { minuteUTC: 25 }, internal.core.timedJobs.run, { job: "creator status" });

// Cost reconciliation (§16.4): the vendor's count of credits used today against our ledger, within ten percent.
// Sprint 4e: connected numbers. The delta feed hourly (only what changed, fleet-wide), followers daily.
crons.hourly("zernio delta", { minuteUTC: 25 }, internal.connections.sync.delta, {});
crons.daily("zernio followers", { hourUTC: 4, minuteUTC: 40 }, internal.connections.sync.followers, {});
// A1: account-level reads (TikTok follower history with gained/lost). Hourly
// pass over the stalest creators not read in 20 h, bounded, so each connected account is read ~daily.
crons.hourly("account insights", { minuteUTC: 45 }, internal.core.timedJobs.run, { job: "account insights" });
// §24 the human cadence: the morning line and the quiet line on their clock, the evening question in its window. Every hour.
// What they asked for on a schedule (core/routines, 2026-10-09): never over her budget, still inside quiet hours and pause.
// The editor (core/editor, 2026-10-12): her one pick a day, at the hour each person actually replies, or a quiet day.
crons.hourly("editor", { minuteUTC: 15 }, internal.core.editor.runAll, {});
crons.hourly("routines", { minuteUTC: 2 }, internal.core.routines.runAll, {});
crons.hourly("human cadence", { minuteUTC: 55 }, internal.core.timedJobs.run, { job: "human cadence" });

crons.daily("cost reconcile", { hourUTC: 23, minuteUTC: 30 }, internal.core.reconcile.run, {});
crons.daily("openrouter reconcile", { hourUTC: 23, minuteUTC: 40 }, internal.core.reconcile.openRouter, {});

crons.interval("partnership reply sync", { minutes: 30 }, internal.partnerships.delivery.poll, {});
// B6: the weekly opportunities offer (partner tier): brands paying their lane that aren't in their record yet. Once a week each, within the rails.
crons.daily("partnership weekly offer", { hourUTC: 17, minuteUTC: 15 }, internal.partnerships.kit.offerAll, {});
// B7: what they posted after a "finish this one" teaches her one caption habit.
crons.daily("finish lessons", { hourUTC: 15, minuteUTC: 20 }, internal.agent.finish.learnAll, {});
// A1: each creator's account type from their public profiles, weekly (reads are cached a week).
crons.daily("account setup check", { hourUTC: 14, minuteUTC: 5 }, internal.account.setup.checkAll, {});
// The deals pipeline (partnerships/pipeline), weekly for those who turned it on: new brands, follow-ups, drafts only.
crons.weekly("deals pipeline", { dayOfWeek: "monday", hourUTC: 15, minuteUTC: 15 }, internal.partnerships.pipeline.runAll, {});
// The idea stock (scout/stock), daily and on its own: a full stock costs nothing; a low one gets a few fresh ideas.
crons.daily("idea stock", { hourUTC: 14, minuteUTC: 45 }, internal.scout.stock.runAll, {});
// What's on near them (scout/local): weekly, Monday, before the day's stock top-up reads it.
crons.weekly("local events", { dayOfWeek: "monday", hourUTC: 13, minuteUTC: 30 }, internal.scout.local.runAll, {});
export default crons;
