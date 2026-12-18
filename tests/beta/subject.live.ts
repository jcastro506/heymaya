// Explicitly paid only. Keep the live writer sample separate from signed simulated and offline turns.
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { budgetFor } from "../../convex/core/llm";
import { REGISTRY } from "../../convex/agent/registry";
import { callOpenRouter } from "../../convex/integrations/openrouter/client";
import { firstAnswer } from "../../convex/onboarding/firstText";
import { offeredSubject, readProposal, shotRequest } from "../../convex/onboarding/subjectPlan";

const original = [
  "my grandma’s old recipe cards",
  "I'm learning a kickflip but don't want my face in it",
  "a tote bag I crocheted, just five minutes",
  "restoring my skateboard",
  "my thrifted denim vest, voiceover",
  "making focaccia, no talking",
] as const;

const more = [
  "a pottery wheel, no face, three minutes",
  "my old vinyl collection",
  "a model airplane",
  "my favorite running shoes",
  "folding paper cranes",
  "a cactus I grew",
] as const;
const cases = process.env.MAYA_QA_SUBJECTS === "more" ? more : original;

const enabled = process.env.MAYA_QA_PAID === "approved-for-fictional-threads";
const model = REGISTRY.writer.primary;
const apiKey = process.env.MAYA_QA_TEST_KEY;
let count = 0;
beforeAll(() => {
  if (!enabled) return;
  if (!apiKey || !["google/gemini-3.7-flash", "google/gemini-3.6-flash"].includes(model))
    throw Error("Missing or unsupported QA configuration.");
  const network = globalThis.fetch;
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body));
    if (
      String(input) !== "https://openrouter.ai/api/v1/chat/completions" ||
      init?.method !== "POST" ||
      !body.max_tokens ||
      body.max_tokens > 3460 ||
      body.model !== model ||
      ++count > cases.length
    )
      throw Error("Unapproved QA request");
    return network(input, { ...init, redirect: "error" });
  });
});
afterAll(() => vi.unstubAllGlobals());

it.skipIf(!enabled).each(cases)("first subject %s", async (line) => {
  const known = firstAnswer(line);
  if (known && "scene" in known) {
    // A familiar subject should cost no additional model call.
    expect(offeredSubject(line)).toBeNull();
    console.log("OFFLINE", JSON.stringify({ line, subject: known.subject }));
    return;
  }
  const prompt = offeredSubject(line);
  if (!prompt) throw Error("Didn't recognize the synthetic invitation reply.");
  const q = shotRequest(prompt);
  const start = Date.now();
  const result = await callOpenRouter({ ...q, model, apiKey: apiKey!, maxTokens: budgetFor(model, q.maxTokens) });
  const proposal = result.ok && readProposal(result.content, prompt.subject);
  console.log(
    "SAMPLE",
    JSON.stringify({
      line,
      usd: result.usage?.costUsd ?? null,
      ms: Date.now() - start,
      proposal,
      held: !proposal && result.ok ? result.content.slice(0, 800) : undefined,
    }),
  );
  expect(!!proposal).toBe(true);
});
