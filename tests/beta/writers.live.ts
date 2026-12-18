/** Paid writer rehearsal. No operator prompts or accounts. The phone is a local test double.
 * MAYA_WRITER_TRIAL=current npx vitest run --config tests/beta/live.config.ts tests/beta/writers.live.ts
 */
import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { expect, it } from "vitest";
import { core } from "./conversation/cases";
import { rehearse, type Thread } from "./conversation/rehearse";
import { aggregate } from "./conversation/metrics";
import { allowance, writers } from "./conversation/supplier";

const selected = process.env.MAYA_WRITER_TRIAL;
it.skipIf(!selected)(
  "compares a single pinned writer on three fictional, multi-turn conversations",
  async () => {
    if (!selected || !Object.hasOwn(writers, selected))
      throw Error("Select current, glm, gptoss or deepseek");
    const key =
      process.env.MAYA_QA_TEST_KEY ||
      parseEnv(readFileSync(".env.local", "utf8")).OPENROUTER_API_KEY;
    if (!key) throw Error("Missing OpenRouter test key");
    const original = globalThis.fetch;
    const budget = allowance(
      1,
      key,
      original.bind(globalThis),
      selected as keyof typeof writers,
    );
    const second = process.env.MAYA_WRITER_SET === "second";
    const cases = second
      ? (await import("./conversation/holdout")).holdout.filter((c) =>
          ["reserved-b", "reserved-c", "reserved-e"].includes(c.id),
        )
      : core.filter((c) =>
          ["bad-day", "wrong-ingredient", "detail"].includes(c.id),
        );
    expect(cases).toHaveLength(3);
    const threads: Thread[] = [];
    globalThis.fetch = async () => {
      throw Error("Transport denied");
    };
    try {
      for (const story of cases) {
        const thread = await rehearse(story, async (model, messages) => ({
          ok: true,
          content: await budget.complete("writer", model, messages),
        }));
        threads.push(thread);
        console.log(
          "FICTION " +
            JSON.stringify({
              id: story.id,
              turns: thread.turns.map((frame) =>
                frame.requests.filter((r) => r.accepted).map((r) => r.text),
              ),
            }),
        );
      }
      expect(budget.ledger().attempts).toBeGreaterThan(0);
    } finally {
      globalThis.fetch = original;
      const counts = aggregate(cases.slice(0, threads.length), threads);
      console.log(
        "TRIAL " +
          JSON.stringify({
            selected,
            second,
            completed: threads.length,
            issues: counts.issues,
            ...budget.ledger(),
          }),
      );
    }
  },
  480_000,
);
