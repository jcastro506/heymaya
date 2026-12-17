/**
 * The runner seals each complete interaction before any comparison. No user-supplied
 * dialogue or historical run is ever read here. Each entry point selects the only
 * transport it permits. CI imports neither entry point.
 */
import { lstatSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { core } from "./cases";
import { editorial } from "./references";
import { aggregate } from "./metrics";
import { judgeMessages, parseVote, scorePair } from "./judge";
import { rehearse, type Thread, type Writer, type TransportTotals } from "./rehearse";
import { allowance, ceiling, models } from "./supplier";

export type Comparison = { key: string; send: typeof fetch };
type Mode = "offline" | "dry-live" | "paid";

function output() {
  const directory = resolve(process.env.MAYA_QA_DIRECTORY ?? ".");
  const info = lstatSync(directory);
  if (
    !info.isDirectory() ||
    (info.mode & 0o077) !== 0 ||
    info.uid !== process.getuid?.() ||
    dirname(directory) !== resolve(tmpdir()) ||
    !/^maya-conversation-[a-zA-Z0-9]{6}$/.test(basename(directory))
  )
    throw Error("expected a new, private temporary directory");
  return (file: string, record: unknown) =>
    writeFileSync(join(directory, file + ".json"), JSON.stringify(record, null, 2) + "\n", { mode: 0o600, flag: "wx" });
}

export async function run(mode: Mode, comparison?: Comparison) {
  const original = globalThis.fetch;
  globalThis.fetch = async () => {
    throw Error("request outside the isolated rehearsal");
  };
  try {
    await assess(mode, comparison);
  } finally {
    globalThis.fetch = original;
  }
}

async function assess(mode: Mode, comparison?: Comparison) {
  if (process.env.MAYA_QA_MODE !== mode || (mode !== "offline") !== Boolean(comparison)) throw Error("runner mismatch");
  const save = output();
  const reserved = process.env.MAYA_QA_BANK === "holdout";
  const hidden = reserved ? await import("./holdout") : null;
  const bank = hidden?.holdout ?? core;
  const references = hidden?.reservedReference ?? editorial;
  const ids = process.env.MAYA_QA_IDS?.split(",") ?? [];
  if (
    comparison &&
    (!ids.length ||
      ids.length > ceiling.threads ||
      ids.length !== new Set(ids).size ||
      ids.some(
        (id) =>
          !Object.hasOwn(references, id) || !bank.some((s) => s.id === id && s.turns.length === references[id].length),
      ))
  )
    throw Error("unreviewed case selection");
  if (!comparison && ids.length) throw Error("offline run requires the whole bank");
  const stories = comparison ? bank.filter((s) => ids.includes(s.id)) : bank;
  const limit = comparison && allowance(Number(process.env.MAYA_QA_CAP), comparison.key, comparison.send);
  const writer: Writer | undefined =
    limit && (async (model, messages) => ({ ok: true, content: await limit.complete("writer", model, messages) }));
  const threads: Thread[] = [];
  const observed: Record<string, TransportTotals> = {};
  const votes: Record<string, ReturnType<typeof scorePair>> = {};
  const report = () => ({
    mode,
    bank: reserved ? "holdout" : "core",
    ids: stories.map((s) => s.id),
    completed: threads.length,
    transportIncludingPartial: observed,
    counts: aggregate(stories.slice(0, threads.length), threads),
    ...(limit ? { suppliedBy: mode === "paid" ? "OpenRouter" : "simulation", spend: limit.ledger(), votes } : {}),
  });
  let phase: "conversation" | "judging" = "conversation";
  let current: string | null = null;
  try {
    for (const story of stories) {
      current = story.id;
      const thread = await rehearse(story, writer, hidden?.reservedReference[story.id], (totals) => {
        observed[story.id] = totals;
      });
      threads.push(thread);
      if (limit && !thread.turns.some((f) => f.modelCalls.some((x) => x.source === "writer")))
        throw Error("no observed writer calls");
    }
    // A failed judging request cannot retroactively remove a bubble, conversation or
    // spending record. Save the actual delivery capture first, then compare both orders.
    save("capture", { mode, bank: reserved ? "holdout" : "core", threads });
    phase = "judging";
    if (limit) {
      for (const [i, thread] of threads.entries()) {
        current = thread.id;
        const ask = async (candidateFirst: boolean) =>
          parseVote(
            await limit.complete(
              "judge",
              models.judge.id,
              judgeMessages(thread, candidateFirst, references[thread.id]),
            ),
          );
        const order = i % 2 === 0;
        const a = await ask(order);
        const b = await ask(!order);
        votes[thread.id] = order ? scorePair(a, b) : scorePair(b, a);
      }
    }
  } catch {
    // Never print provider payloads, conversation text, environment settings or errors.
    save("incomplete", { ...report(), failedAt: { phase, story: current } });
    throw Error("incomplete synthetic assessment");
  }
  save("summary", report());
}
