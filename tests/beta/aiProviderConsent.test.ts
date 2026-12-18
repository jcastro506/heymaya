import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api, internal } from "../../convex/_generated/api";
import type { ActionCtx } from "../../convex/_generated/server";
import { watchBytes } from "../../convex/agent/opinion";
import { callModel } from "../../convex/core/llm";
import schema from "../../convex/schema";
import { modules } from "../_modules";
import { seedCreator } from "../lib/creatorRow";

const provider = vi.fn<typeof fetch>();
const marker = "private-fixture-text";
const fileUri = "https://generativelanguage.googleapis.com/v1beta/files/qa";
const mimeType = "video/mp4";
const bytes = new Uint8Array([1, 2, 3, 4]).buffer;

beforeEach(() => {
  vi.stubEnv("MODEL_FAKE", "0");
  vi.stubEnv("GOOGLE_API_KEY", "synthetic-key");
  vi.stubEnv("GEMINI_API_KEY", "synthetic-key");
  vi.stubGlobal("fetch", provider.mockReset().mockRejectedValue(new Error("Unexpected provider call")));
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function pilot() {
  const t = convexTest(schema, modules);
  const creatorId = await t.run(ctx => seedCreator(ctx, "pilot-consent", {
    beta: { slot: 1, joinedAt: Date.now(), adultConfirmedAt: Date.now() },
    plan: { status: "comped", founding: false },
    aiSharing: { enabled: true, revision: 1, version: 1, updatedAt: Date.now() },
  }));
  const owner = t.withIdentity({ subject: "u_pilot-consent" });
  const withdraw = async () => {
    const r = await owner.mutation(api.core.aiConsent.set, { owner: creatorId, enabled: false, revision: 1 });
    expect(r.ok).toBe(true);
  };
  const storageId = await t.run(ctx => ctx.storage.store(new Blob([bytes], { type: mimeType })));
  const ctx = { runQuery: t.query, runMutation: t.mutation } as unknown as ActionCtx;
  return {
    withdraw,
    model: () => callModel(ctx, {
      creatorId, apiKey: "synthetic-key", purpose: "first_shot", model: "test",
      messages: [{ role: "user", content: marker }],
    }),
    watch: (media: ArrayBuffer | { fileUri: string } = bytes) =>
      watchBytes(ctx, creatorId, "watch_finish", media, mimeType, marker),
    embed: () => t.action(internal.core.embeddings.embedTexts, { creatorId, texts: [marker] }),
    upload: () => t.action(internal.core.bigMedia.uploadStoredForWatch, { storageId, creatorId, mimeType }),
    costs: () => t.run(ctx => ctx.db.query("costEvents").collect()),
  };
}

it("allows an approved message, then rechecks before the next writer request", async () => {
  const p = await pilot();
  provider.mockResolvedValueOnce(Response.json({
    choices: [{ message: { content: "One shot of your desk." } }],
    usage: { prompt_tokens: 8, completion_tokens: 6, cost: 0.00001 },
  }));
  expect(await p.model()).toMatchObject({ ok: true, content: "One shot of your desk." });
  await p.withdraw();
  expect(await p.model()).toMatchObject({ ok: false, reason: "AI sharing disabled" });
  expect(provider).toHaveBeenCalledTimes(1);
  expect(await p.costs()).toHaveLength(1);
});

it("stops queued text, inline media, stored uploads and memory before sending or metering anything", async () => {
  const p = await pilot();
  await p.withdraw();
  expect(await p.model()).toMatchObject({ ok: false });
  expect(await p.watch()).toMatchObject({ text: null });
  expect(await p.upload()).toMatchObject({ ok: false });
  expect(await p.embed()).toEqual({ vectors: [], failed: 1 });
  expect(provider).not.toHaveBeenCalled();
  expect(await p.costs()).toEqual([]);
});

it("withholds the file bytes when sharing changes during upload negotiation", async () => {
  const p = await pilot();
  provider.mockImplementationOnce(async () => {
    await p.withdraw();
    return new Response("", { headers: { "x-goog-upload-url": "https://generativelanguage.googleapis.com/upload/qa" } });
  });
  expect(await p.upload()).toMatchObject({ ok: false, reason: "AI sharing disabled" });
  expect(provider).toHaveBeenCalledTimes(1);
  expect(provider.mock.calls[0][1]?.body).toBe(JSON.stringify({ file: { display_name: "draft" } }));
  expect(await p.costs()).toEqual([]);
});

it("still removes an uploaded draft after withdrawal without sending it for analysis", async () => {
  const p = await pilot();
  await p.withdraw();
  provider.mockResolvedValueOnce(new Response(""));
  expect(await p.watch({ fileUri })).toMatchObject({ text: null });
  expect(provider).toHaveBeenCalledExactlyOnceWith(fileUri, expect.objectContaining({ method: "DELETE" }));
  expect(await p.costs()).toEqual([]);
});

it("does not retry private text as a single embedding after withdrawal during a batch", async () => {
  const p = await pilot();
  provider.mockImplementationOnce(async () => {
    await p.withdraw();
    return Response.json({ embeddings: [] });
  });
  expect(await p.embed()).toEqual({ vectors: [], failed: 1 });
  expect(provider).toHaveBeenCalledTimes(1);
  expect(await p.costs()).toHaveLength(1);
});

it("blocks the second model after a creator withdraws during the first watch", async () => {
  const p = await pilot();
  provider.mockImplementationOnce(async () => {
    await p.withdraw();
    return new Response("", { status: 503 });
  });
  expect(await p.watch()).toMatchObject({ text: null, reason: "AI sharing disabled" });
  expect(provider).toHaveBeenCalledTimes(1);
  expect(await p.costs()).toHaveLength(1);
});
