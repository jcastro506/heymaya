/**
 * Only the opt-in comparison runner supplies a native fetch and a test key.
 * One immutable destination, pinned models, no redirects, tools, automatic retries,
 * deployment variables, embeddings, audio or browser/network access from the simulation.
 * See https://openrouter.ai/docs/guides/routing/provider-selection for price filters.
 */
import { performance as wall } from "node:perf_hooks";
import type { OpenRouterMessage } from "../../../convex/integrations/openrouter/client";

const endpoint = "https://openrouter.ai/api/v1/chat/completions";
export const models = {
  writer: {
    id: "google/gemini-3.7-flash",
    input: 1.5,
    output: 7.5,
    limit: 3_700,
    bytes: 56_000,
  },
  judge: {
    id: "z-ai/glm-5.3-flash",
    input: 0.1,
    output: 0.4,
    limit: 6_000,
    bytes: 18_000,
  },
} as const;

// Fixed contenders. Only the separate writer comparison can select a substitute.
// Keep real creator routing, the judge and fixture generation unchanged.
export const writers = {
  current: models.writer,
  glm: { ...models.writer, id: "z-ai/glm-5.3-flash", input: 0.12, output: 0.5 },
  gptoss: {
    ...models.writer,
    id: "openai/gpt-oss-120b",
    input: 0.12,
    output: 0.5,
  },
  deepseek: {
    ...models.writer,
    id: "deepseek/deepseek-v4-flash",
    input: 0.12,
    output: 0.5,
  },
} as const;
type Role = keyof typeof models;
export type Receipt = {
  role: Role;
  model: string;
  reservedMicros: number;
  billedUsd: number | null;
  ms: number;
  promptTokens?: number;
  completionTokens?: number;
  ok: boolean;
};
export const ceiling = {
  requests: 18,
  usd: 1,
  timeoutMs: 20_000,
  threads: 3,
} as const;

export function allowance(
  cap: number,
  key: string,
  submit: typeof fetch,
  candidate?: keyof typeof writers,
) {
  if (
    !Number.isFinite(cap) ||
    cap < 0.01 ||
    cap > ceiling.usd ||
    !key ||
    /\s/.test(key)
  )
    throw Error("invalid model test authorization");
  const receipts: Receipt[] = [];
  let stopped: string | undefined;
  let reserved = 0;
  let busy = false;

  function reject(reason: string): never {
    stopped ??= reason;
    throw Error(stopped);
  }

  async function complete(
    role: Role,
    model: string,
    messages: OpenRouterMessage[],
  ): Promise<string> {
    if (stopped) throw Error(stopped);
    const rule =
      candidate && role === "writer" && Object.hasOwn(writers, candidate)
        ? writers[candidate]
        : models[role];
    if (
      busy ||
      !rule ||
      (candidate &&
        (role !== "writer" || !Object.hasOwn(writers, candidate))) ||
      models[role].id !== model ||
      receipts.length >= ceiling.requests
    )
      return reject("unexpected model or request limit");
    if (
      messages.length !== 2 ||
      messages[0].role !== "system" ||
      messages[1].role !== "user" ||
      messages.some(
        (m) =>
          typeof m.content !== "string" ||
          !m.content ||
          m.tool_calls ||
          m.tool_call_id,
      )
    )
      return reject("unreviewed prompt shape");
    // Copy only plain messages. Metadata in an SDK request is never forwarded.
    const clean = messages.map((m) => ({ role: m.role, content: m.content }));
    const serialized = JSON.stringify(clean);
    const bytes = new TextEncoder().encode(serialized).length;
    if (
      bytes > rule.bytes ||
      serialized.includes(key) ||
      /(?:\bBearer\s+[A-Za-z0-9_-]{8,}|sk-(?:or-)?v1-[a-z0-9_-]{10,}|\+12025550\d{3}|@example\.invalid|\b(?:password|api[_ -]?key)\s*[:=]\s*\S{8,})/i.test(
        serialized,
      )
    )
      return reject("unreviewed payload");
    // Reserve a worst-case text-token estimate including framing and the full
    // output ceiling. Never recycle a reservation after a cache hit or a failure.
    const charge = Math.ceil(
      (bytes + 2048) * rule.input + rule.limit * rule.output,
    );
    if (reserved + charge > Math.floor(cap * 1_000_000))
      return reject("model test budget exhausted");
    reserved += charge;
    busy = true;
    const receipt: Receipt = {
      role,
      model: rule.id,
      reservedMicros: charge,
      billedUsd: null,
      ok: false,
      ms: 0,
    };
    receipts.push(receipt);
    const start = wall.now();
    try {
      const response = await submit(endpoint, {
        method: "POST",
        redirect: "error",
        credentials: "omit",
        cache: "no-store",
        headers: {
          "content-type": "application/json",
          Authorization: "Bearer " + key,
        },
        signal: AbortSignal.timeout(
          role === "judge" ? 45_000 : ceiling.timeoutMs,
        ),
        body: JSON.stringify({
          model: rule.id,
          messages: clean,
          max_tokens: rule.limit,
          temperature: role === "writer" ? 0.7 : 0,
          usage: { include: true },
          ...(role === "judge" || (candidate && candidate !== "current")
            ? { reasoning: { effort: "low" } }
            : {}),
          provider: {
            allow_fallbacks: false,
            data_collection: "deny",
            ...(candidate ? { zdr: true } : {}),
            max_price: {
              prompt: rule.input,
              completion: rule.output,
              request: 0,
            },
          },
        }),
      });
      if (!response.ok || response.redirected)
        return reject("model request rejected");
      const value = (await response.json()) as {
        usage?: {
          cost?: number;
          prompt_tokens?: number;
          completion_tokens?: number;
        };
        choices?: Array<{
          finish_reason?: string;
          message?: { content?: string; tool_calls?: unknown };
        }>;
      };
      const cost = value.usage?.cost;
      if (typeof cost !== "number" || !Number.isFinite(cost) || cost < 0)
        return reject("missing supplier charge");
      receipt.billedUsd = cost;
      if (cost * 1_000_000 > charge + 1)
        return reject("unexpected supplier charge");
      const prompt = value.usage?.prompt_tokens,
        output = value.usage?.completion_tokens;
      if (
        !Number.isSafeInteger(prompt) ||
        !Number.isSafeInteger(output) ||
        prompt! <= 0 ||
        output! <= 0 ||
        output! > rule.limit
      )
        return reject("invalid supplier usage");
      receipt.promptTokens = prompt;
      receipt.completionTokens = output;
      const choice = value.choices?.[0],
        text = choice?.message?.content;
      if (
        !text?.trim() ||
        text.length > 10_000 ||
        choice?.message?.tool_calls ||
        choice?.finish_reason !== "stop" ||
        text.includes(key)
      )
        return reject("incomplete or unexpected response");
      receipt.ok = true;
      return text.trim();
    } catch {
      return reject("model comparison stopped");
    } finally {
      receipt.ms = Math.round(wall.now() - start);
      busy = false;
    }
  }
  function ledger() {
    const known = receipts.every((x) => x.billedUsd !== null);
    return {
      maxUsd: cap,
      reservedUsd: reserved / 1_000_000,
      attempts: receipts.length,
      reportedUsd: known
        ? receipts.reduce((a, x) => a + x.billedUsd!, 0)
        : null,
      stopped: stopped ?? null,
      receipts: receipts.map((r) => ({ ...r })),
    };
  }
  return { complete, ledger };
}
