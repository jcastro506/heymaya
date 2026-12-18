/** One independent cohort. The script chooses the external events.
 * Authenticated client APIs and server decisions decide what changes. */
import { vi } from "vitest";
import { api, internal } from "../../../convex/_generated/api";
import type { Doc, Id } from "../../../convex/_generated/dataModel";
import { DAY, FALL, HOUR, SPRING, check, newWorld, roll, type Account, type World } from "./world";

const timezones = [
  "America/New_York",
  "America/Chicago",
  "America/Denver",
  "America/Phoenix",
  "America/Los_Angeles",
  "Pacific/Honolulu",
] as const;
const paces = ["asked", "daily", "few", "best"] as const;
const profiles = [
  "dropoff",
  "app",
  "quiet",
  "returner",
  "pause",
  "stop",
  "steady",
  "weekend",
  "frequent",
  "booked",
] as const;
const subjects = [
  "my brushes",
  "my notebook",
  "the bread bake",
  "the bookshelf",
  "packing lunch",
  "my coffee grinder",
  "my desk",
  "the morning walk",
];
const openingSubjects = [
  "my chipped mug",
  "a messy desk",
  "my iced coffee",
  "my new sneakers",
  "a cat",
  "my breakfast",
  "my workout mat",
  "this lipstick",
  "my sketchbook",
  "a morning routine",
  "my cold brew",
  "this bag",
  "my bookshelf",
  "my guitar",
  "a snack",
  "my sleepy dog",
];
const candidate = ["scout", "comment", "review", "trend", "post_read", "for_you", "plan", "checkin"] as const;
const formats = ["change", "routine", "pick"] as const;
const cameras = ["face", "hands", "voice"] as const;
const minutes = [10, 30, 60] as const;
const questions = [
  "Which shot should I open with?",
  "I can only film for ten minutes today.",
  "What should I cut from this idea?",
  "I’m stuck on the ending.",
  "Can I make this without talking?",
];
export const BASE_SEED = 170127;
export const COHORTS = 20;
export const SEATS = 50;
export const DAYS = 28;
export function seedFor(cohort: number) {
  return BASE_SEED + 1009 * cohort;
}
function zoneFor(seed: number, seat: number) {
  // Rotate profiles through both odd and even zone positions.
  return timezones[(seat + seed + Math.floor((seat - 1) / profiles.length)) % timezones.length];
}
function attendance(c: Account, seed: number) {
  const random = roll(seed * 53 + c.seat);
  const pick = <T>(items: readonly T[]) => items[Math.floor(random() * items.length)];
  const profile = profiles[(c.seat - 1 + seed) % profiles.length];
  const pace = pick(paces);
  const connected = profile !== "dropoff" && profile !== "app";
  const camera = pick(cameras);
  const brief = { subject: pick(subjects), camera, format: pick(formats), minutes: pick(minutes) };
  const start = 1 + Math.floor(random() * 4);
  const film =
    profile === "dropoff" || profile === "quiet"
      ? Infinity
      : profile === "returner"
        ? 12 + start
        : profile === "weekend"
          ? 5
          : start;
  const optOut = profile === "stop" ? 3 + Math.floor(random() * 6) : Infinity;
  const resume = profile === "stop" && Math.floor((c.seat - 1) / profiles.length) % 2 === 1 ? optOut + 6 : Infinity;
  const post = profile === "booked" || profile === "stop" ? Infinity : film + 2 + Math.floor(random() * 3);
  const repeat = profile === "steady" || profile === "weekend" || profile === "frequent" ? 14 + start : Infinity;
  const timezone = zoneFor(seed, c.seat);
  const quietHours = random() > 0.5 ? { start: "21:00", end: "08:00" } : { start: "22:00", end: "07:00" };
  const diary = Array.from({ length: DAYS }, (_, day) => ({
    speak:
      profile === "frequent"
        ? day % 2 === 0
        : profile === "steady"
          ? day % 6 === 0
          : profile === "weekend"
            ? day % 7 === 5
            : profile === "returner"
              ? day === film
              : false,
    candidate: pick(candidate),
    quietProbe: random() < 0.2,
    question: pick(questions),
    replay: random() < 0.18,
  }));
  return {
    ...c,
    seed,
    profile,
    pace,
    timezone,
    quietHours,
    connected,
    textFirst: connected && profile !== "quiet" && (seed + c.seat * 11) % 7 !== 0,
    brief,
    film,
    post,
    optOut,
    resume,
    repeat,
    diary,
    idea: undefined as Id<"ideas"> | undefined,
    second: undefined as Id<"ideas"> | undefined,
  };
}
type Person = ReturnType<typeof attendance>;
function report() {
  return {
    cohorts: 0,
    creators: 0,
    creatorDays: 0,
    admissionsDenied: 0,
    adultRequired: 0,
    closedChecks: 0,
    signedOutChecks: 0,
    capacityChecks: 0,
    accessRetries: 0,
    unpaired: 0,
    paired: 0,
    firstShoots: 0,
    plannedByText: 0,
    plannedInApp: 0,
    briefRetries: 0,
    foreignRequestsBlocked: 0,
    staleChangesBlocked: 0,
    parked: 0,
    filmed: 0,
    edited: 0,
    publishedReports: 0,
    publishedByDay7: 0,
    secondReports: 0,
    postRetries: 0,
    manualDeclines: 0,
    requestedReminders: 0,
    paused: 0,
    stopped: 0,
    resumed: 0,
    contactAttempts: 0,
    competingStarts: 0,
    duplicateStartsBlocked: 0,
    heldAtAdmission: 0,
    queuedFinds: 0,
    heldAtDispatch: 0,
    reviewsHeld: 0,
    deliveredFinds: 0,
    answeredMessages: 0,
    setupMessages: 0,
    signedEvents: 0,
    duplicateEvents: 0,
    inboundRows: 0,
    acceptedParts: 0,
    transportAttempts: 0,
    stopReceipts: 0,
    settledJobs: 0,
    scheduledTasks: 0,
    failedJobs: 0,
    chargedEvents: 0,
    unknownCostEvents: 0,
    knownMicroUsd: 0,
    maxJobAgeMs: 0,
    exports: 0,
    exportPages: 0,
    purged: 0,
    unexpectedNetwork: 0,
    holds: {} as Record<string, number>,
    pace: {} as Record<string, number>,
    zones: {} as Record<string, number>,
    profile: {} as Record<string, number>,
  };
}
export type Counts = ReturnType<typeof report>;
function count(group: Record<string, number>, value: string) {
  group[value] = (group[value] ?? 0) + 1;
}
function heldGroup(reason: string) {
  // Fixed output classes only. Never persist free text from a model, job, account or error.
  const classes = [
    [/unpaired|not paired/, "unpaired"],
    [/quiet/, "quietHours"],
    [/opted out/, "optOut"],
    [/stop texting/, "paused"],
    [/pilot outreach/, "outreachOff"],
    [/app/, "inAppOnly"],
    [/two unanswered/, "twoUnanswered"],
    [/unanswered/, "unanswered"],
    [/conversation/, "activeConversation"],
    [/current video/, "finishFirst"],
    [/get started/, "firstDay"],
    [/only when/, "onRequest"],
    [/in seven days|per local day|two days/, "pace"],
    [/phone rail/, "phoneProtection"],
    [/no request|booking/, "noPermission"],
    [/stale/, "stale"],
  ] as const;
  return classes.find(([r]) => r.test(reason))?.[1] ?? "other";
}
function move(to: number) {
  check(to > Date.now(), "non-monotonic event time");
  vi.setSystemTime(to);
}
function failAt(c: Person, day: number, issue: string) {
  return "seed " + c.seed + ", seat " + c.seat + " (" + c.profile + "), day " + (day + 1) + ": " + issue;
}
async function enroll(w: World, seed: number, seats: number, counts: Counts) {
  await w.t.mutation(internal.onboarding.beta.configure, { mode: "open" });
  const people: Person[] = [];
  let spent: Awaited<ReturnType<World["admit"]>> | undefined;
  for (let seat = 1; seat <= seats; seat++) {
    const timezone = zoneFor(seed, seat);
    const person = attendance(await w.create(seat, timezone), seed);
    const { app, connected, brief, profile } = person;
    const retry = await app.mutation(api.onboarding.start.ensureCreator, { timezone });
    check(retry.creatorId === person.creatorId, failAt(person, 0, "duplicate sign-up"));
    if (spent) {
      check(!(await app.mutation(api.onboarding.beta.redeem, spent)).ok, failAt(person, 0, "reused seat"));
      counts.admissionsDenied++;
    }
    if (seat === 1) {
      const denied = await app.mutation(api.onboarding.starter.create, brief);
      check(!denied.ok, "first shoot before admission");
      counts.admissionsDenied++;
    }
    spent = await w.admit(person, true);
    counts.adultRequired++;
    check((await app.mutation(api.onboarding.beta.redeem, spent)).ok, failAt(person, 0, "admission replay"));
    counts.accessRetries++;
    const plan = await app.query(api.ui.plans, {});
    check(plan?.current.beta && !plan.current.subscribed && !plan.tiers.length, "payment in pilot");
    check(
      (await app.mutation(api.ui.updateSettings, { pace: person.pace, quietHours: person.quietHours })).ok,
      "settings failed",
    );
    if (profile !== "dropoff" && !person.textFirst) {
      counts.plannedInApp++;
      const first = await app.mutation(api.onboarding.starter.create, brief);
      check(first.ok && first.ideaId, "missing first shoot");
      person.idea = first.ideaId;
      const again = await app.mutation(api.onboarding.starter.create, brief);
      check(again.ideaId === first.ideaId, "starter retry created another idea");
      const opened = await app.query(api.ui.idea, { id: first.ideaId });
      check(opened?.project?.stage === "planned" && opened.shotList?.split("\n").length === 4, "incomplete starter");
      counts.firstShoots++;
      counts.briefRetries++;
    }
    if (connected) {
      await w.pairByText(person);
      counts.paired++;
    } else counts.unpaired++;
    count(counts.profile, profile);
    count(counts.pace, person.pace);
    count(counts.zones, timezone);
    counts.creators++;
    people.push(person);
    // Interleave the app and phone setup of several people. Parameterize the
    // schedule, never the pairing code, invitation digest or provider key.
    if (seat % 5 === 0) await w.settle();
  }
  await w.settle();
  // New invitees can go straight to Messages. Alternate between actual
  // subjects, one-off camera preferences and replayed carrier envelopes.
  // Keep a smaller cohort using the optional native planner for comparison.
  const direct = people.filter((c) => c.textFirst);
  for (let batch = 0; batch < direct.length; batch += 5) {
    const group = direct.slice(batch, batch + 5);
    vi.setSystemTime(Date.now() + 5_000);
    for (const c of group) {
      const opening = (await w.history(c)).at(-1);
      check(opening?.kind === "hello" && opening.deliveredAt && !opening.body.includes("---"), "missing opening");
      const subject = openingSubjects[(c.seat * 11 + seed) % openingSubjects.length];
      const text = subject + ", " + { hands: "hands only", face: "on camera", voice: "voiceover" }[c.brief.camera];
      const id = "subject-" + c.seat;
      check((await w.incoming(c, id, text)) === 200, "subject rejected");
      if (c.seat % 3 === 0) {
        check((await w.incoming(c, id, text, { eventId: "retry-" + id })) === 200, "subject replay rejected");
        counts.duplicateEvents++;
      }
    }
    await w.settle();
    for (const c of group) {
      const projects = await c.app.query(api.ui.ideas, {});
      check(projects?.length === 1, failAt(c, 0, "one text should produce one plan"));
      c.idea = projects[0].id;
      const opened = await c.app.query(api.ui.idea, { id: c.idea });
      const reply = (await w.history(c)).at(-1);
      check(opened?.project?.stage === "planned" && opened.shotList?.split("\n").length === 4, "incomplete phone plan");
      check(
        reply?.kind === "reply" && reply.deliveredAt && reply.body.startsWith(opened.shotList.split("\n")[0]),
        "phone/app mismatch",
      );
      const retry = await c.app.mutation(api.onboarding.starter.create, c.brief);
      check(retry.ideaId === c.idea, "the native planner overwrote the phone plan");
      counts.plannedByText++;
      counts.firstShoots++;
      counts.briefRetries++;
    }
  }
  if (seats === SEATS) {
    check((await w.t.action(internal.onboarding.beta.issue, {})) === null, "51st seat opened");
    counts.capacityChecks++;
  }
  const roster = await w.t.run((ctx) => ctx.db.query("creators").collect());
  check(roster.length === seats && new Set(roster.map((c) => c.beta?.slot)).size === seats, "seat collision");
  await w.t.mutation(internal.onboarding.beta.configure, { mode: "closed" });
  check((await w.t.action(internal.onboarding.beta.issue, {})) === null, "invitations open during closure");
  counts.closedChecks++;
  check((await w.t.query(api.ui.settings, {})) === null, "settings remained after logout");
  const idea = people.find((c) => c.idea)?.idea;
  check(idea && (await w.t.query(api.ui.idea, { id: idea })) === null, "signed-out viewer saw a project");
  counts.signedOutChecks += 2;
  for (const [index, c] of people.entries()) {
    const other = people[(index + 1) % people.length];
    const progress = await c.app.query(api.onboarding.start.progress, {});
    check(progress?.paired === c.connected && progress.beta === true, failAt(c, 0, "phone or membership mismatch"));
    if (c.idea) {
      check((await other.app.query(api.ui.idea, { id: c.idea })) === null, "another account read a shoot");
      check(
        !(await other.app.mutation(api.ui.project, { ideaId: c.idea, stage: "ready" })).ok,
        "another account changed a shoot",
      );
      counts.foreignRequestsBlocked += 2;
    }
  }
  return people;
}
async function work(c: Person, day: number, counts: Counts) {
  if (!c.idea) return;
  const stage = async (ideaId: Id<"ideas">, next: string, blocker?: string) => {
    const action = await c.app.mutation(api.ui.project, { ideaId, stage: next, blocker });
    check(action.ok && action.changed, failAt(c, day, "stage " + next));
    const view = await c.app.query(api.ui.idea, { id: ideaId });
    check(view?.project?.stage === next && view.project.blocker === blocker, failAt(c, day, "stale app work"));
  };
  const post = async (ideaId: Id<"ideas">) => {
    const mark = async () => c.app.mutation(api.taste.events.markPosted, { ideaId });
    check((await mark()).ok && (await mark()).ok, failAt(c, day, "post replay failed"));
    const view = await c.app.query(api.ui.idea, { id: ideaId });
    check(!!view?.postedAt && !view.project && !view.matchedPostId, failAt(c, day, "user report mislabelled"));
    check(
      !(await c.app.mutation(api.ui.project, { ideaId, stage: "planned" })).ok,
      failAt(c, day, "posted work reopened"),
    );
    counts.postRetries++;
  };
  if (c.profile === "returner" && day === 1) {
    await stage(c.idea, "parked");
    counts.parked++;
  }
  if (day === c.film) {
    const previous = await c.app.query(api.ui.idea, { id: c.idea });
    await stage(c.idea, "filmed");
    const stale = await c.app.mutation(api.ui.project, {
      ideaId: c.idea,
      stage: "planned",
      revision: previous?.project?.changedAt,
    });
    check(!stale.ok, failAt(c, day, "stale edit overwrote filming"));
    counts.staleChangesBlocked++;
    counts.filmed++;
  }
  if (day === c.film + 1) {
    await stage(c.idea, "editing", c.profile === "booked" ? "time" : "clips");
    counts.edited++;
  }
  if (day === c.post - 1) await stage(c.idea, "ready");
  if (day === c.post) {
    await post(c.idea);
    counts.publishedReports++;
    if (day < 7) counts.publishedByDay7++;
  }
  if (day === c.repeat) {
    const own = await c.app.mutation(api.ui.project, { title: "Weekend take " + c.seat, stage: "filmed" });
    check(own.ok && own.ideaId, failAt(c, day, "second project missing"));
    c.second = own.ideaId;
  }
  if (day === c.repeat + 1 && c.second) await stage(c.second, "editing");
  if (day === c.repeat + 2 && c.second) {
    await post(c.second);
    counts.secondReports++;
  }
}

async function controls(w: World, people: Person[], day: number, counts: Counts) {
  const changing: Person[] = [];
  const conversations: Array<{ person: Person; inbound: string }> = [];
  let events = 0;
  for (const c of people) {
    if (c.profile === "pause" && (day === 3 || day === 9)) {
      check((await c.app.mutation(api.ui.updateSettings, { paused: day === 3 })).ok, failAt(c, day, "app pause"));
      if (day === 3) counts.paused++;
      changing.push(c);
    }
    const stop = day === c.optOut,
      resume = day === c.resume;
    if (!stop && !resume && !c.diary[day].speak) continue;
    const id = day + "-signed-" + c.seat;
    const say = stop ? "STOP" : resume ? "RESUME" : c.diary[day].question;
    check((await w.incoming(c, id, say)) === 200, failAt(c, day, "input refused"));
    if (stop || c.diary[day].replay) {
      check(
        (await w.incoming(c, id, say, { eventId: "redelivery-" + id })) === 200,
        failAt(c, day, "redelivery refused"),
      );
      counts.duplicateEvents++;
    }
    events++;
    if (stop || resume) {
      changing.push(c);
      if (stop) counts.stopped++;
      else counts.resumed++;
    } else conversations.push({ person: c, inbound: id });
    if (events % 4 === 0) await w.settle();
  }
  await w.settle();
  for (const c of changing) {
    const settings = await c.app.query(api.ui.settings, {});
    const stopped = day === c.optOut;
    check(
      settings &&
        settings.optedOut === stopped &&
        settings.paused === (stopped || (c.profile === "pause" && day === 3)),
      failAt(c, day, "pause state did not reach the app"),
    );
    if (stopped) {
      const bypass = await c.app.mutation(api.ui.updateSettings, { paused: false });
      check(!bypass.ok, failAt(c, day, "app undid provider STOP"));
    }
  }
  for (const { person: c, inbound } of conversations) {
    const history = await w.history(c);
    const seen = history.filter((m) => m.channelMessageId === inbound && m.direction === "in");
    check(seen.length === 1, failAt(c, day, "duplicate or missing inbound"));
    const replies = history.filter((m) => m.direction === "out" && !m.proactive && m.ts >= seen[0].ts && m.deliveredAt);
    check(replies.length === 1, failAt(c, day, "expected one response to a single inbound, saw " + replies.length));
  }
}
async function rehearsalBooking(w: World, c: Person, day: number, counts: Counts) {
  const { creatorId } = c;
  const start = Date.now() + HOUR;
  const blockId = await w.t.mutation(internal.calendar.blocks.propose, {
    creatorId,
    kind: "film",
    start,
    end: start + HOUR,
    title: "Folding a paper crane",
  });
  const permit = Math.floor((c.seat - 1) / profiles.length) % 2 === 1;
  if (permit) await w.t.mutation(internal.calendar.blocks.consent, { blockId });
  else {
    await w.t.mutation(internal.calendar.blocks.decline, { blockId });
    counts.manualDeclines++;
  }
  const test = await w.t.mutation(internal.core.messages.send, {
    creatorId,
    surface: "imessage",
    proactive: true,
    dedupeKey: "folding-" + day,
    kind: "reminder",
    request: { blockId, start },
    body: "You asked for a reminder to film the crane in an hour.",
  });
  check(test.sent === permit, failAt(c, day, "booking ignored permission"));
  if (test.sent) counts.requestedReminders++;
}
async function offer(w: World, c: Person, day: number, counts: Counts, night = false) {
  const kind = night ? "comment" : c.diary[day].candidate;
  const args = {
    creatorId: c.creatorId,
    surface: "imessage" as const,
    kind,
    body: "A viewer asked to see the first step again.",
    dedupeKey: (night ? "night-" : "day-") + day,
    proactive: true,
  };
  const contend = !night && (day + c.seat) % 11 === 0;
  const send = (next: typeof args) => w.t.mutation(internal.core.messages.send, next);
  const choices = await Promise.all(
    contend ? [send(args), send({ ...args, kind: "review", dedupeKey: "same-time-" + day })] : [send(args)],
  );
  if (contend) counts.competingStarts++;
  check(choices.filter((x) => x.sent).length <= 1, failAt(c, day, "two simultaneous interruptions"));
  for (const [index, out] of choices.entries()) {
    counts.contactAttempts++;
    if (out.sent) {
      const retry = await send(index ? { ...args, kind: "review", dedupeKey: "same-time-" + day } : args);
      check(!retry.sent && retry.messageId === out.messageId, failAt(c, day, "duplicate send on retry"));
      counts.duplicateStartsBlocked++;
      counts.queuedFinds++;
    } else {
      check(out.held && !out.messageId, failAt(c, day, "unnamed rejection"));
      counts.heldAtAdmission++;
      count(counts.holds, heldGroup(out.held));
    }
    const finding = index === 0 && ["scout", "for_you", "trend", "plan"].includes(kind);
    const parked = c.profile === "returner" && day >= 1 && day < c.film;
    const activeProject = (!!c.idea && !parked && day < c.post) || (day >= c.repeat && day < c.repeat + 2);
    if (
      !c.connected ||
      night ||
      day === 0 ||
      c.pace === "asked" ||
      day === 18 ||
      (activeProject && finding) ||
      (day >= c.optOut && day < c.resume) ||
      (c.profile === "pause" && day >= 3 && day < 9)
    )
      check(!out.sent, failAt(c, day, "interrupted during protected window"));
  }
}
async function drain(w: World, day: number) {
  const r = await w.t.action(internal.core.scheduler.drainJobs, { max: 70, kinds: ["deliver_message"] });
  check(!r.failed, "failed delivery in day " + (day + 1));
  await w.settle();
}
function verifyContacts(c: Person, rows: Doc<"messages">[], counts: Counts) {
  const out = rows.filter((m) => m.direction === "out" && m.deliveredAt !== undefined);
  const start = rows.find((m) => m.kind === "pairing")?.ts;
  check(c.connected ? start !== undefined : rows.length === 0, "contact without pairing");
  const greetings = out.filter((m) => m.kind === "hello");
  check(greetings.length === Number(c.connected), failAt(c, 0, "missing or duplicate greeting"));
  counts.setupMessages += greetings.length;
  counts.answeredMessages += out.filter((m) => !m.proactive && m.kind !== "hello").length;
  counts.inboundRows += rows.filter((m) => m.direction === "in").length;
  const finds = rows.filter((m) => m.direction === "out" && m.proactive && !m.request && m.kind !== "hello");
  const delivered = finds.filter((m) => m.deliveredAt !== undefined).sort((a, b) => a.deliveredAt! - b.deliveredAt!);
  counts.deliveredFinds += delivered.length;
  const suppressed = finds.filter((m) => m.withdrawnAt);
  counts.heldAtDispatch += suppressed.length;
  // This daily contention test submits generic candidates, including deliberately
  // ungrounded review rows. Only the real weekly worker has supporting evidence.
  const reviews = finds.filter((m) => m.kind === "review");
  check(
    reviews.every((m) => m.withdrawnAt && !m.deliveredAt && m.heldReason === "weekly evidence changed"),
    "delivered a weekly review without evidence",
  );
  counts.reviewsHeld += reviews.length;
  check(
    suppressed.every(
      (m) =>
        (m.kind === "review"
          ? m.heldReason === "weekly evidence changed"
          : m.heldReason === "pilot outreach disabled") && m.deliveredAt === undefined,
    ),
    "unexpected dispatch hold",
  );
  check(finds.length === delivered.length + suppressed.length, "missing or both withdrawn and sent");
  // Independent envelope over actual delivery times and local dates. This
  // intentionally does not call the production quiet-hour or pace helpers.
  const clock = new Intl.DateTimeFormat("en-GB", {
    timeZone: c.timezone,
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
  });
  const hours = [Number(c.quietHours.start.slice(0, 2)), Number(c.quietHours.end.slice(0, 2))];
  const seenDays = new Set<string>();
  const starts: number[] = [];
  for (const m of delivered) {
    const now = m.deliveredAt!;
    check(start !== undefined && now - start >= DAY, "contact on first day");
    const fmt = clock.formatToParts(now);
    const hour = Number(fmt.find((p) => p.type === "hour")?.value);
    const localDay = fmt
      .filter((p) => p.type === "day" || p.type === "month")
      .map((p) => p.value)
      .join("/");
    check(hour >= hours[1] && hour < hours[0] && !seenDays.has(localDay), "quiet or repeated local day");
    seenDays.add(localDay);
    const previous = starts.at(-1);
    const genuine = rows.filter((m) => m.ts <= now && m.direction === "in" && m.kind === "inbound").at(-1)?.ts ?? 0;
    const unanswered = starts.filter((t) => t >= genuine).length;
    check(unanswered < 2, "third unsolicited message without a reply");
    check(now - genuine >= HOUR / 2, "interrupted a conversation");
    if (previous) check(now - previous >= HOUR * (unanswered ? 72 : 20), "too soon after previous contact");
    const week = starts.filter((t) => now - t < 7 * DAY);
    check(c.pace !== "asked", "asked-only received discovery");
    if (c.pace === "few") check(week.length < 3 && (!previous || now - previous >= 48 * HOUR), "few cap breached");
    if (c.pace === "best") check(week.length === 0, "weekly cap breached");
    starts.push(now);
  }
}
async function inspect(w: World, people: Person[], days: number, counts: Counts) {
  const { all, queue, scheduled } = await w.audit();
  for (const c of people) {
    const rows = all.filter((m) => m.creatorId === c.creatorId).sort((a, b) => a.ts - b.ts);
    verifyContacts(c, rows, counts);
    check(rows.filter((m) => m.kind === "optout").length === Number(c.optOut < days), "STOP replay");
    if (c.profile === "booked" && days > 2)
      check(
        rows.filter((m) => m.kind === "reminder" && m.deliveredAt !== undefined).length ===
          Number(Math.floor((c.seat - 1) / profiles.length) % 2 === 1),
        "booking mismatch",
      );
  }
  const stats = w.counters();
  counts.signedEvents = stats.signed;
  counts.transportAttempts = stats.attempts;
  counts.acceptedParts = stats.acceptedParts;
  counts.stopReceipts = w.attempts.filter((a) => a.override).length;
  counts.unexpectedNetwork = w.blocked.length;
  check(counts.stopReceipts === counts.stopped, "wrong STOP receipts");
  check(counts.transportAttempts === counts.acceptedParts, "unexpected provider replays");
  check(counts.contactAttempts === counts.heldAtAdmission + counts.queuedFinds, "unaccounted contacts");
  check(counts.queuedFinds === counts.heldAtDispatch + counts.deliveredFinds, "contacts did not reconcile");
  counts.settledJobs = queue.filter((j) => j.status === "succeeded").length;
  counts.failedJobs = queue.filter((j) => j.status === "dead").length;
  counts.scheduledTasks = scheduled.length;
  check(queue.length === counts.settledJobs, "dead or stuck queue");
  for (const job of queue) {
    check(job.attempts === 1, "unintended job retry");
    counts.maxJobAgeMs = Math.max(counts.maxJobAgeMs, job.updatedAt - job.createdAt);
  }
  const { events, ledger } = await w.t.run(async (ctx) => ({
    events: await ctx.db.query("tasteEvents").collect(),
    ledger: await ctx.db.query("costEvents").collect(),
  }));
  check(
    events.filter((e) => e.kind === "posted").length === counts.publishedReports + counts.secondReports,
    "duplicate or missing posting event",
  );
  counts.chargedEvents = ledger.length;
  for (const e of ledger) {
    if (e.costSource === "unknown") counts.unknownCostEvents++;
    else counts.knownMicroUsd += Math.round(e.costUsd * 1e6);
  }
  const sample = people.find((c) => c.profile === "steady")!;
  const dump = await sample.app.query(api.account.deletion.exportMine, {});
  check(
    dump &&
      Array.isArray(dump.ideas) &&
      Array.isArray(dump.messages) &&
      dump.ideas.length === 1 + Number(sample.repeat < days),
    "export coverage",
  );
  const expected = new Set([sample.idea, sample.second].filter(Boolean));
  check(dump.ideas.every((i) => expected.has(i._id)) && !dump.truncated, "foreign or truncated preview records");
  const snippets = all
    .filter((m) => m.creatorId === sample.creatorId && !m.withdrawnAt && !m.memoryExcludedAt)
    .map((m) => [m.direction, m.ts, m.body]);
  const ownMessages = new Set(snippets.map((row) => JSON.stringify(row)));
  let after: string | undefined;
  let exportedMessages = 0,
    exportedIdeas = 0;
  do {
    const page = await sample.app.query(api.account.deletion.exportPage, { after });
    check(page && page.account === sample.creatorId, "wrong export owner");
    const data = JSON.parse(page.json) as { section: string; records: Record<string, unknown>[] };
    check(
      !/"(?:creatorId|clerkUserId|pairingToken|channelMessageId|fileId|shareToken|paymentMethod)":/.test(page.json),
      "internal field in export",
    );
    if (data.section === "ideas") {
      check(
        data.records.every((i) => expected.has(i._id as Id<"ideas">)),
        "foreign idea in export",
      );
      exportedIdeas += data.records.length;
    }
    if (data.section === "messages") {
      check(
        data.records.every((m) => ownMessages.has(JSON.stringify([m.direction, m.ts, m.body]))),
        "foreign message in export",
      );
      exportedMessages += data.records.length;
    }
    after = page.next ?? undefined;
    counts.exportPages++;
    check(counts.exportPages < 150, "pagination loop");
  } while (after);
  check(
    exportedMessages === dump.messages.length && exportedIdeas === expected.size,
    "export pagination omitted records",
  );
  counts.exports++;
  const purge = people.find((c) => c.profile === "stop")!;
  const attempts = w.attempts.length;
  check((await purge.app.mutation(api.account.deletion.requestDelete, { confirm: "DELETE" })).ok, "delete rejected");
  await w.settle();
  check(w.attempts.length === attempts, "contact after deletion");
  check(
    !(await w.t.run((ctx) => ctx.db.get(purge.creatorId))) && !(await w.history(purge)).length,
    "incomplete deletion",
  );
  check(!(await purge.app.query(api.ui.idea, { id: purge.idea! })), "deleted data visible");
  check(!!(await sample.app.query(api.ui.idea, { id: sample.idea! })), "neighbor harmed by deletion");
  counts.purged++;
  if (people.length === SEATS) {
    await w.t.mutation(internal.onboarding.beta.configure, { mode: "open" });
    check((await w.t.action(internal.onboarding.beta.issue, {})) === null, "deletion reopened an already-used seat");
    counts.capacityChecks++;
  }
}
export async function runCohort(cohort: number, seats = SEATS, days = DAYS) {
  const seed = seedFor(cohort);
  const base = cohort % 2 === 0 ? FALL : SPRING;
  const w = newWorld(base, seed);
  const counts = report();
  counts.cohorts = 1;
  const people = await enroll(w, seed, seats, counts);
  for (let day = 0; day < days; day++) {
    const morning = base + day * DAY;
    move(morning + 2 * HOUR);
    for (const c of people) await work(c, day, counts);
    move(morning + 3 * HOUR);
    await controls(w, people, day, counts);
    move(morning + 6 * HOUR);
    if (day === 18) await w.t.mutation(internal.core.attention.setPilotOutreach, { enabled: false });
    for (const c of people) {
      if (day === 2 && c.profile === "booked") await rehearsalBooking(w, c, day, counts);
      await offer(w, c, day, counts);
      counts.creatorDays++;
    }
    // An operator interruption after admission must still beat the send.
    if (day === 8) await w.t.mutation(internal.core.attention.setPilotOutreach, { enabled: false });
    await drain(w, day);
    if (day === 8 || day === 18) await w.t.mutation(internal.core.attention.setPilotOutreach, { enabled: true });
    move(morning + 18 * HOUR);
    for (const c of people) if (c.diary[day].quietProbe) await offer(w, c, day, counts, true);
  }
  move(base + days * DAY);
  await inspect(w, people, days, counts);
  return counts;
}
