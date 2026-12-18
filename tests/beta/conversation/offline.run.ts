import { it } from "vitest";
import { run } from "./runner";
import { models } from "./supplier";

// No native fetch is captured in this entry point. Dry checks exercise request serialization,
// ledger checks and both judge orderings against a deliberately position-biased stub.
const simulated: typeof fetch = async (_url, init) => {
  const { model } = JSON.parse(String(init?.body));
  const rating = { complete: false, truthful: true, natural: false, welcome: true };
  const content = model === models.writer.id ? "one test reply" : JSON.stringify({ winner: "A", A: rating, B: rating });
  return Response.json({
    choices: [{ finish_reason: "stop", message: { content } }],
    usage: { prompt_tokens: 10, completion_tokens: 40, cost: 0 },
  });
};

it("isolates all tests and mock comparisons", async () => {
  if (process.env.MAYA_QA_MODE === "dry-live") {
    await run("dry-live", { key: "offline-only-fixture", send: simulated });
  } else {
    await run("offline");
  }
}, 240_000);
