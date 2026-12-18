import { expect, it, vi } from "vitest";
import type { OpenRouterMessage } from "../../../convex/integrations/openrouter/client";
import { allowance, ceiling, models } from "./supplier";
import { budgetFor } from "../../../convex/core/llm";
import { REGISTRY } from "../../../convex/agent/registry";

const messages: OpenRouterMessage[] = [
  { role: "system", content: "ordinary fictional test" },
  { role: "user", content: "hello" },
];
const key = "isolated-fake-key";
const { writer, judge } = models;
const receipt = {
  usage: { cost: 0.0002, prompt_tokens: 33, completion_tokens: 15 },
  choices: [{ finish_reason: "stop", message: { content: "a test reply" } }],
};
const good = async () => Response.json(receipt);

it("locks the demo models to the current writer and a different family without arbitrary network options", async () => {
  expect(writer.id).toBe(REGISTRY.writer.primary);
  expect(writer.limit).toBe(budgetFor(writer.id, REGISTRY.writer.maxTokens));
  expect(judge.id).toBe(REGISTRY.critic.primary);
  expect(judge.id.split("/")[0]).not.toBe(writer.id.split("/")[0]);
  const requests: { url: string; init: RequestInit }[] = [];
  const local: typeof fetch = async (url, init) => {
    requests.push({ url: String(url), init: init! });
    return good();
  };
  const cap = allowance(1, key, local);
  await expect(cap.complete("writer", writer.id, messages)).resolves.toBe(
    "a test reply",
  );
  await expect(cap.complete("judge", judge.id, messages)).resolves.toBe(
    "a test reply",
  );
  expect(requests).toHaveLength(2);
  for (const [index, req] of requests.entries()) {
    const chosen = index === 0 ? writer : judge;
    expect(req.url).toBe("https://openrouter.ai/api/v1/chat/completions");
    expect(req.init).toMatchObject({
      method: "POST",
      redirect: "error",
      credentials: "omit",
      cache: "no-store",
    });
    const body = JSON.parse(String(req.init.body));
    expect(body).toMatchObject({
      model: chosen.id,
      max_tokens: chosen.limit,
      messages,
      provider: {
        allow_fallbacks: false,
        data_collection: "deny",
        max_price: {
          prompt: chosen.input,
          completion: chosen.output,
          request: 0,
        },
      },
    });
    expect(body.tools).toBeUndefined();
    expect(String(req.init.body)).not.toContain(key);
  }
  const ledger = cap.ledger();
  expect(ledger).toMatchObject({
    attempts: 2,
    reportedUsd: 0.0004,
    stopped: null,
  });
  expect(ledger.reservedUsd).toBeGreaterThan(ledger.reportedUsd!);
  expect(JSON.stringify(ledger)).not.toContain(key);
  expect(JSON.stringify(ledger)).not.toContain("reply");
});

it("rejects oversized, unapproved, tool or credential-bearing requests before transport", async () => {
  const local = vi.fn(good);
  for (const extra of [
    { content: "X".repeat(writer.bytes) },
    { content: key },
    { content: "+12025550101" },
    { content: "fake@example.invalid" },
    { content: "secret", tool_call_id: "blocked" },
    { content: "unused", tool_calls: [] },
  ]) {
    const cap = allowance(1, key, local);
    await expect(
      cap.complete("writer", writer.id, [
        messages[0],
        { role: "user", ...extra },
      ]),
    ).rejects.toThrow(/unreviewed/);
    await expect(cap.complete("writer", writer.id, messages)).rejects.toThrow();
  }
  await expect(
    allowance(1, key, local).complete("writer", judge.id, messages),
  ).rejects.toThrow(/model/);
  await expect(
    allowance(1, key, local).complete("writer", writer.id, [messages[0]]),
  ).rejects.toThrow(/prompt/);
  expect(local).not.toHaveBeenCalled();
});
it("reserves full output and byte-based prompt charges without recycling or silent retries", async () => {
  const local = vi.fn(good);
  for (const budget of [0, 0.009, NaN, Infinity, -1, 1.01])
    expect(() => allowance(budget, key, local)).toThrow();
  const cap = allowance(0.04, key, local);
  await cap.complete("writer", writer.id, messages);
  await expect(cap.complete("writer", writer.id, messages)).rejects.toThrow(
    /budget/,
  );
  expect(cap.ledger()).toMatchObject({ attempts: 1, reportedUsd: 0.0002 });
  expect(cap.ledger().reservedUsd).toBeLessThanOrEqual(0.04);
  const many = allowance(1, key, local);
  for (let i = 0; i < ceiling.requests; i++)
    await many.complete("judge", judge.id, messages);
  await expect(many.complete("judge", judge.id, messages)).rejects.toThrow(
    /limit/,
  );
  expect(local).toHaveBeenCalledTimes(ceiling.requests + 1);
});
it("rejects overlapping network requests and keeps uncertain charges unknown", async () => {
  const local = vi.fn(good);
  const cap = allowance(1, key, local);
  const pending = cap.complete("writer", writer.id, messages);
  await expect(cap.complete("writer", writer.id, messages)).rejects.toThrow(
    /limit/,
  );
  await pending;
  expect(local).toHaveBeenCalledTimes(1);
  for (const send of [
    async () => Response.json({ choices: receipt.choices }),
    async () => new Response("private response", { status: 403 }),
    async () => {
      throw Error(key + " exception");
    },
  ]) {
    const fail = allowance(1, key, send);
    await expect(fail.complete("judge", judge.id, messages)).rejects.toThrow();
    await expect(fail.complete("judge", judge.id, messages)).rejects.toThrow();
    expect(fail.ledger()).toMatchObject({ attempts: 1, reportedUsd: null });
    expect(JSON.stringify(fail.ledger())).not.toContain(key);
  }
});
it("records real overage claims and rejects partial, tool-bearing or unaccountable answers", async () => {
  const invalid = [
    { ...receipt, usage: { ...receipt.usage, cost: 3 } },
    {
      ...receipt,
      usage: { ...receipt.usage, completion_tokens: writer.limit + 1 },
    },
    {
      ...receipt,
      choices: [{ ...receipt.choices[0], finish_reason: "length" }],
    },
    {
      ...receipt,
      choices: [
        { finish_reason: "stop", message: { content: "ok", tool_calls: [] } },
      ],
    },
    {
      ...receipt,
      choices: [{ finish_reason: "stop", message: { content: key } }],
    },
  ];
  for (const reply of invalid) {
    const cap = allowance(1, key, async () => Response.json(reply));
    await expect(cap.complete("writer", writer.id, messages)).rejects.toThrow();
    await expect(cap.complete("writer", writer.id, messages)).rejects.toThrow();
    expect(cap.ledger()).toMatchObject({
      attempts: 1,
      reportedUsd: reply.usage.cost,
      receipts: [{ ok: false }],
    });
  }
});

it("isolates each lower-cost trial and enforces privacy, price, and model constraints", async () => {
  for (const [route, id] of [
    ["glm", "z-ai/glm-5.3-flash"],
    ["deepseek", "deepseek/deepseek-v4-flash"],
    ["gptoss", "openai/gpt-oss-120b"],
  ] as const) {
    const transport = vi.fn<typeof fetch>(good);
    const trial = allowance(1, key, transport, route);
    await expect(trial.complete("writer", writer.id, messages)).resolves.toBe(
      "a test reply",
    );
    const body = JSON.parse(String(transport.mock.calls[0][1]?.body));
    expect(body).toMatchObject({
      model: id,
      reasoning: { effort: "low" },
      provider: {
        allow_fallbacks: false,
        data_collection: "deny",
        zdr: true,
        max_price: { prompt: 0.12, completion: 0.5, request: 0 },
      },
    });
    expect(trial.ledger().receipts[0].model).toBe(id);
    await expect(trial.complete("judge", judge.id, messages)).rejects.toThrow();
    expect(transport).toHaveBeenCalledTimes(1);
  }
});
