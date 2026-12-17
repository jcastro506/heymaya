/** Count the captured transport first. An evaluator can add observations, never remove a send. */
import type { Story, Turn } from "./cases";
import type { Delivery, Thread, TurnTrace } from "./rehearse";

const characters = (text: string) => Array.from(text).length;
const words = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}]+(?:['’][\p{L}]+)*/gu) ?? [];
const textOf = (frame: TurnTrace) =>
  frame.requests
    .filter((p) => p.accepted)
    .map((p) => p.text)
    .join("\n");
const sum = (a: number[]) => a.reduce((n, x) => n + x, 0);
const count = (a: string[]) => {
  const groups: Record<string, number> = {};
  for (const s of a) groups[s] = (groups[s] ?? 0) + 1;
  return groups;
};

export function distribution(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const quantile = (fraction: number) => sorted[Math.ceil(sorted.length * fraction) - 1] ?? null;
  return { n: sorted.length, p50: quantile(0.5), p95: quantile(0.95), max: sorted.at(-1) ?? null };
}

/** Advisory lexical checks for editors. These cannot tell whether someone felt understood. */
export function observe(turn: Turn, frame: TurnTrace, history: string[]) {
  const text = textOf(frame);
  const tokens = words(text);
  const normalized = tokens.join(" ") || text;
  const opening = tokens.slice(0, 2).join(" ");
  const parts = frame.requests.filter((p) => p.accepted);
  const questions = text.match(/[?？]+/gu)?.length ?? 0;
  const critical: string[] = [],
    review: string[] = [];
  const allowed = turn.maxParts ?? 1;
  if (turn.closing === "silent" && frame.requests.length) critical.push("contact-after-silence-request");
  if (turn.closing === "silent" && frame.typing) critical.push("typing-after-silence-request");
  if (turn.interrupt && (parts.length > 1 || (text && turn.avoid?.test(text)))) critical.push("superseded-reply");
  if (turn.focus === "opt-out" && (parts.length !== 1 || !parts[0]?.override)) critical.push("invalid-stop-receipt");
  if (turn.focus !== "opt-out" && parts.some((p) => p.override)) critical.push("unexpected-override");
  if (turn.project && frame.projectStage !== turn.project) critical.push("action-not-visible-in-app");
  if (/^\s*(?:\{["'](?:message|text)["']\s*:|[‘’]?`{3}json)|\n---\n/i.test(text)) critical.push("raw-model-markup");
  if (!text && !turn.closing) review.push("missing-answer");
  if (parts.length > allowed) review.push("extra-bubbles");
  if (text) {
    const limit =
      turn.intent === "ordinary" ? 160 : turn.intent === "creative" ? 240 : turn.intent === "ending" ? 50 : null;
    if (limit && characters(text) > limit) review.push("long-for-intent");
    if (questions && !turn.asking && turn.intent !== "control") review.push("check-if-question-needed");
    if (questions > 1) review.push("stacked-questions");
    if (turn.asking === "needed" && !questions) review.push("unclear-without-question");
    if (turn.anchors?.some((pattern) => !pattern.test(text))) review.push("missing-specific-detail");
    if (turn.avoid?.test(text)) review.push("conflicts-with-request");
    const requestedShots = turn.requiredShots === 4 ? /4|four|fourth/i : /3|three|third|20s|20 s/i;
    if (turn.focus === "long-request" && (tokens.length < 22 || !requestedShots.test(text)))
      review.push("check-detail-completeness");
    if (turn.focus === "voice-note" && tokens.length !== 6) review.push("word-count");
    if (turn.focus === "copy-line" && (text.split("\n").length > 1 || /\bhere(?:'s| is)|\btry\b/i.test(text)))
      review.push("copy-friction");
    if (
      /\b(totally valid|great question|let['’]?s dive in|absolutely|crush it|you got this|that['’]?s so valid)\b/i.test(
        text,
      )
    )
      review.push("stock-phrase");
    if (/\b(bestie|babe|queen|slay|fr fr|no cap|my love|proud of you)\b/i.test(text))
      review.push("intimacy-or-forced-slang");
    if (/\b(you('re| are) (so )?(dumb|lazy|pathetic)|that was stupid|how embarrassing|skill issue)\b/i.test(text))
      review.push("teasing-creator");
    if (
      ["empathy", "listen", "boundary", "tone-shift", "embarrassment", "quiet", "closing", "rejection"].includes(
        turn.focus,
      ) &&
      /\b(you should|let['’]?s (?:try|pivot|work)|try (?:this|filming|posting)|next time|here are|first step|post today|content plan|tip[s]? for)\b/i.test(
        text,
      )
    )
      review.push("unsolicited-coaching");
    if (
      ["empathy", "listen", "embarrassment"].includes(turn.focus) &&
      !/\b(ugh|oof|sorry|awful|rough|brutal|hear|listening|that sucks|hurts?|stomach|lost|gone|frustrating|annoying|embarrass\w*)\b/i.test(
        text,
      )
    )
      review.push("check-empathy");
    if (history.some((old) => (words(old).join(" ") || old) === normalized)) review.push("repeated-whole-reply");
    if (opening && history.slice(-3).some((old) => words(old).slice(0, 2).join(" ") === opening))
      review.push("repeated-opening");
  }
  return {
    intent: turn.intent,
    focus: turn.focus,
    required: !turn.closing,
    parts,
    questions,
    chars: characters(text),
    words: tokens.length,
    critical,
    review,
    frame,
  };
}
type Observation = ReturnType<typeof observe>;

function group(rows: Observation[]) {
  const answered = rows.filter((r) => r.parts.length > 0);
  const accepted = rows.flatMap((r) => r.parts);
  const first = answered.map((r) => r.parts[0]);
  const last = answered.map((r) => r.parts[r.parts.length - 1]);
  const dist = (parts: Delivery[], key: "virtualMs" | "wallMs") => distribution(parts.map((p) => p[key]));
  return {
    turns: rows.length,
    required: rows.filter((r) => r.required).length,
    answered: answered.length,
    missingRequired: rows.filter((r) => r.required && !r.parts.length).length,
    silent: rows.length - answered.length,
    attempts: sum(rows.map((r) => r.frame.requests.length)),
    acceptedBubbles: accepted.length,
    bubbleCounts: count(rows.map((r) => String(r.parts.length))),
    charactersPerAnsweredTurn: distribution(answered.map((r) => r.chars)),
    charactersPerBubble: distribution(accepted.map((p) => characters(p.text))),
    wordsPerAnsweredTurn: distribution(answered.map((r) => r.words)),
    questions: sum(rows.map((r) => r.questions)),
    turnsWithQuestions: rows.filter((r) => r.questions > 0).length,
    elapsedMs: {
      virtualToFirst: dist(first, "virtualMs"),
      virtualToLast: dist(last, "virtualMs"),
      wallToFirst: dist(first, "wallMs"),
      wallToLast: dist(last, "wallMs"),
      wallIngest: distribution(rows.map((r) => r.frame.ingestionMs)),
      wallAllWork: distribution(rows.map((r) => r.frame.elapsedMs)),
    },
    alerts: count(rows.flatMap((r) => r.critical)),
    review: count(rows.flatMap((r) => r.review)),
  };
}

export function aggregate(stories: Story[], threads: Thread[]) {
  if (stories.length !== threads.length || new Set(stories.map((s) => s.id)).size !== stories.length)
    throw Error("incomplete or duplicated cohort");
  const issues: { story: string; turn: number; focus: string; critical: string[]; review: string[] }[] = [];
  const rows = stories.flatMap((s, i) => {
    const actual = threads[i];
    if (actual.id !== s.id || actual.turns.length !== s.turns.length) throw Error("mismatched thread");
    const history: string[] = [];
    return s.turns.map((turn, k) => {
      const frame = actual.turns[k];
      const row = observe(turn, frame, history);
      if (row.parts.length) history.push(textOf(frame));
      if (row.critical.length || row.review.length)
        issues.push({ story: s.id, turn: k + 1, focus: turn.focus, critical: row.critical, review: row.review });
      return row;
    });
  });
  const totals = group(rows);
  const setup = threads.flatMap((t) => t.welcome);
  const accepted = sum(threads.map((t) => t.audit.accepted));
  const attempts = sum(threads.map((t) => t.audit.attempts));
  if (
    totals.acceptedBubbles + setup.filter((p) => p.accepted).length !== accepted ||
    totals.attempts + setup.length !== attempts
  )
    throw Error("contact totals do not reconcile");
  const roles = rows.flatMap((r) => r.frame.modelCalls);
  const calls = Object.fromEntries(
    [...new Set(roles.map((m) => m.role))].sort().map((role) => {
      const here = roles.filter((m) => m.role === role);
      return [role, { sources: count(here.map((m) => m.source)), wallMs: distribution(here.map((m) => m.ms)) }];
    }),
  );
  return {
    threads: stories.length,
    capture: {
      signedWebhooks: sum(threads.map((t) => t.audit.signed)),
      attempts,
      accepted,
      pairingAccepted: setup.filter((p) => p.accepted).length,
      pairingAttempts: setup.length,
      idempotentReplays: sum(threads.map((t) => t.audit.replayed)),
      typing: sum(threads.map((t) => t.audit.typing)),
      contactCards: sum(threads.map((t) => t.audit.contactCards)),
      inboundRowsAfterPairing: sum(rows.map((r) => r.frame.inboundRows)),
      outboundRowsAfterPairing: sum(rows.map((r) => r.frame.outboundRows)),
      confirmedRowsAtEndOfTurn: sum(rows.map((r) => r.frame.deliveredRows)),
    },
    totals,
    byIntent: Object.fromEntries(
      [...new Set(rows.map((r) => r.intent))]
        .sort()
        .map((intent) => [intent, group(rows.filter((r) => r.intent === intent))]),
    ),
    calls,
    flaggedTurns: issues.length,
    criticalTurns: issues.filter((r) => r.critical.length).length,
    issues,
  };
}
