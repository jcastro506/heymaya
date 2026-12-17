#!/usr/bin/env node
/**
 * A local human read of two complete builds. Never imports the online path or a
 * model client. The review sheet contains the exact bubbles and a blank scorecard.
 */
import { randomInt } from "node:crypto";
import { chmodSync, lstatSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";

const dimensions = ["complete", "truthful", "natural", "welcome"];
function requireMatch(condition) {
  if (!condition) throw Error("Incompatible or incomplete comparison");
}

function shuffle(array, pick) {
  for (let i = array.length - 1; i > 0; i--) {
    const j = pick(i + 1);
    [array[i], array[j]] = [array[j], array[i]];
  }
  return array;
}
function blank() {
  return Object.fromEntries(dimensions.map((d) => [d, null]));
}
function accepted(requests) {
  requireMatch(requests.every((p) => typeof p.accepted === "boolean" && typeof p.text === "string"));
  return requests.filter((p) => p.accepted).map((p) => p.text);
}

export function blind(earlier, candidate, pick = randomInt) {
  requireMatch(["offline", "paid", "dry-live"].includes(earlier.mode) && earlier.mode === candidate.mode);
  requireMatch(["core", "holdout"].includes(earlier.bank) && earlier.bank === candidate.bank);
  const n = earlier.threads.length;
  const available = new Map(candidate.threads.map((t) => [t.id, t]));
  requireMatch(n > 0 && n <= 100 && candidate.threads.length === n && available.size === n);
  const firsts = Math.floor(n / 2) + (n % 2 ? pick(2) : 0);
  const showFirst = shuffle(
    Array.from({ length: n }, (_, i) => i < firsts),
    pick,
  );
  const key = [];
  const cards = shuffle([...earlier.threads], pick).map((old, i) => {
    const fresh = available.get(old.id);
    requireMatch(
      fresh &&
        old.seed === fresh.seed &&
        old.subject === fresh.subject &&
        old.turns.length > 0 &&
        old.turns.length === fresh.turns.length,
    );
    available.delete(old.id);
    const slot = i + 1;
    const pair = (a, b) => (showFirst[i] ? { A: accepted(b), B: accepted(a) } : { A: accepted(a), B: accepted(b) });
    key.push({ slot, id: old.id, candidate: showFirst[i] ? "A" : "B" });
    const turns = old.turns.map((turn, k) => {
      const current = fresh.turns[k];
      requireMatch(isDeepStrictEqual(turn.inputs, current.inputs) && turn.voice === current.voice);
      return { creator: turn.inputs, voiceTranscript: turn.voice, ...pair(turn.requests, current.requests) };
    });
    return { slot, subject: old.subject, pairing: pair(old.welcome, fresh.welcome), turns };
  });
  const ratings = key.map(({ slot }) => ({ slot, A: blank(), B: blank(), preference: null }));
  return { cards, ratings, key };
}

function tally(sides) {
  return {
    reviewed: sides.length,
    passedEveryDimension: sides.filter((side) => dimensions.every((k) => side[k])).length,
    ...Object.fromEntries(dimensions.map((k) => [k, sides.filter((side) => side[k]).length])),
  };
}

export function score(key, ratings) {
  requireMatch(Array.isArray(key) && key.length > 0 && key.length === ratings.length);
  const candidates = [],
    priors = [];
  const preferences = { candidate: 0, earlier: 0, tie: 0 };
  for (const [i, entry] of key.entries()) {
    const row = ratings[i];
    requireMatch(row.slot === entry.slot && row.slot === i + 1 && ["A", "B"].includes(entry.candidate));
    const values = [...dimensions.map((k) => row.A[k]), ...dimensions.map((k) => row.B[k])];
    if (row.preference === null && values.every((v) => v === null)) continue;
    requireMatch(["A", "B", "tie"].includes(row.preference) && values.every((v) => typeof v === "boolean"));
    candidates.push(row[entry.candidate]);
    priors.push(row[entry.candidate === "A" ? "B" : "A"]);
    preferences[row.preference === "tie" ? "tie" : row.preference === entry.candidate ? "candidate" : "earlier"]++;
  }
  return {
    source: "human review of synthetic pairs",
    total: key.length,
    notReviewed: key.length - candidates.length,
    candidate: tally(candidates),
    earlier: tally(priors),
    preferences,
  };
}

/** Script-free, offline HTML. Even hostile-looking model output is plain text. */
export function readingCopy(cards) {
  function escape(text) {
    return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  }
  function bubbles(texts) {
    return texts.length ? texts.map((t) => "<p>" + escape(t) + "</p>").join("") : "<small>No accepted text</small>";
  }
  function replies(turn) {
    return (
      '<div class="replies"><div><b>A</b>' + bubbles(turn.A) + "</div><div><b>B</b>" + bubbles(turn.B) + "</div></div>"
    );
  }
  return (
    '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
    "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'\">" +
    "<title>Maya · Conversation review</title><style>" +
    "body{max-width:55rem;margin:2rem auto;padding:0 1rem;background:#faf8f3;color:#302520;font:1rem/1.45 -apple-system,BlinkMacSystemFont,sans-serif}" +
    "h1,h2{font-family:Georgia,serif;font-weight:normal}h2{margin:0 0 1rem}article{margin:3rem 0;border-top:2px solid #302520;padding:1rem 0;break-before:page}" +
    ".replies{display:grid;grid-template-columns:1fr 1fr;gap:1rem;margin:.5rem 0 1.4rem;break-inside:avoid}.replies>div{min-width:0}" +
    "p{background:#ebe7df;border-radius:1.2rem;padding:.65rem .9rem;margin:.3rem 0;white-space:pre-wrap;overflow-wrap:anywhere}" +
    ".in{text-align:center;margin:1.5rem auto .5rem;max-width:27rem}.in p{background:#d4eae1}small,b{display:block;font-size:.85rem;color:#5e514b}" +
    "small{font-style:italic}b{margin-left:.3rem}footer{font-size:.85rem;border-top:1px solid #cabdae;padding:1rem 0}</style>" +
    "<main><h1>Maya · Conversation review</h1>Read each fictional thread in order. A and B stay on the same sides within a pair. Each bubble is one accepted text. The labels shuffle between pairs. Each creator has ten minutes, a hands-only project and no connected TikTok account." +
    cards
      .map(
        (card) =>
          "<article><h2>" +
          card.slot +
          " · " +
          escape(card.subject) +
          "</h2><small>Pairing</small>" +
          replies(card.pairing) +
          card.turns
            .map(
              (t) =>
                '<div class="in"><b>' +
                (t.voiceTranscript ? "Creator · voice transcript" : "Creator") +
                "</b>" +
                bubbles(t.creator) +
                "</div>" +
                replies(t),
            )
            .join("") +
          "<footer>In ratings.json, mark each side for completeness, factual support, natural tone and whether another message would feel welcome. Then pick A, B or tie.</footer></article>",
      )
      .join("") +
    "</main></html>"
  );
}

function local(folder, filename, review = false) {
  const path = resolve(folder);
  requireMatch(
    dirname(path) === resolve(tmpdir()) &&
      (review ? /^maya-blind-[a-zA-Z0-9]{6}$/ : /^maya-conversation-[a-zA-Z0-9]{6}$/).test(basename(path)),
  );
  const directory = lstatSync(path);
  const file = join(path, filename + ".json");
  requireMatch(directory.isDirectory() && directory.uid === process.getuid?.() && !(directory.mode & 0o077));
  const info = lstatSync(file);
  requireMatch(
    info.isFile() && info.nlink === 1 && info.uid === directory.uid && !(info.mode & 0o077) && info.size <= 2 ** 22,
  );
  return JSON.parse(readFileSync(file, "utf8"));
}

function main([a, b, ...extra]) {
  requireMatch(a && b && !extra.length);
  if (a === "--score") {
    const result = score(local(b, "key", true), local(b, "ratings", true));
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  requireMatch(resolve(a) !== resolve(b));
  const paired = blind(local(a, "capture"), local(b, "capture"));
  const directory = mkdtempSync(join(tmpdir(), "maya-blind-"));
  chmodSync(directory, 0o700);
  for (const [name, items] of Object.entries(paired))
    writeFileSync(join(directory, name + ".json"), JSON.stringify(items, null, 2) + "\n", { mode: 0o600, flag: "wx" });
  writeFileSync(join(directory, "review.html"), readingCopy(paired.cards), { mode: 0o600, flag: "wx" });
  console.log(
    JSON.stringify({
      directory,
      pairs: paired.cards.length,
      source: "private fictional dialogues",
      review: "review.html",
      edit: "ratings.json",
    }),
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2));
  } catch {
    console.error(
      "Use two distinct complete private runs with matching fictional inputs, or --score and a private comparison directory. Each reviewed pair needs both sets of booleans and a preference.",
    );
    process.exitCode = 1;
  }
}
