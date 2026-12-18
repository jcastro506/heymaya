import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { modules } from "../../../../tests/_modules";
import { seedCreator } from "../../../../tests/lib/creatorRow";
import type { ActionCtx } from "../../../_generated/server";
import schema from "../../../schema";
import { watchBytes } from "../../../agent/opinion";
import { priceUsd, releaseFile, uploadFile, watchMedia } from "../client";

const api = "https://generativelanguage.googleapis.com";
const uri = api + "/v1beta/files/private-qa-5";
const file = { apiKey: "test-key", bytes: new Uint8Array(4).buffer, mimeType: "video/mp4" };
const ok = (modelVersion: string) =>
  Response.json({
    modelVersion,
    usageMetadata: {
      promptTokenCount: 500,
      candidatesTokenCount: 10,
      thoughtsTokenCount: 30,
      promptTokensDetails: [{ modality: "AUDIO", tokenCount: 100 }],
    },
    candidates: [{ content: { parts: [{ text: '{"about":"fixture"}' }] } }],
  });
const begin = () => new Response("", { headers: { "x-goog-upload-url": api + "/upload/v1beta/files?upload_id=qa" } });
const upload = (state: string) => Response.json({ file: { name: "files/private-qa-5", uri, state } });

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("meter direct media analysis without private identifiers", () => {
  it("uses a dated table, rejects invalid observations and includes the audio premium", () => {
    const before = Date.UTC(2026, 11, 31, 23, 59, 59),
      after = before + 1000;
    for (const name of ["gemini-3.6-flash", "gemini-3.7-flash", "gemini-3.8-flash"]) {
      expect(priceUsd(name, 1e6, 1e6, 0, before)).toBe(4.5);
      expect(priceUsd(name, 1e6, 1e6, 0, after)).toBe(9);
    }
    expect(priceUsd("gemini-3.1-flash-lite", 1e6, 1e6, 1e6, after)).toBe(2);
    expect(priceUsd("gemini-3.1-flash-lite", 500, 40, 100)).toBeCloseTo(0.00021, 9);
    expect(priceUsd("unlisted", 500, 30)).toBeUndefined();
    expect(priceUsd("constructor", 1, 2)).toBeUndefined();
    for (const n of [-2, 0, NaN, Infinity]) expect(priceUsd("gemini-3.8-flash", n, 0)).toBeUndefined();
    expect(priceUsd("gemini-3.8-flash", 50, 2, 100)).toBeUndefined();
  });
  it("bills the model actually used including thought tokens and keeps the key out of URLs", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => ok("gemini-3.1-flash-lite"));
    const r = await watchMedia({ model: "test", apiKey: file.apiKey, prompt: "test", media: file, fetchImpl });
    expect(r.usage).toMatchObject({
      model: "gemini-3.1-flash-lite",
      promptTokens: 500,
      outputTokens: 40,
      costUsd: 0.00021,
    });
    expect(fetchImpl.mock.calls[0][0]).not.toContain(file.apiKey);
    expect(fetchImpl.mock.calls[0][1]?.headers).toMatchObject({ "x-goog-api-key": file.apiKey });
    expect(fetchImpl.mock.calls[0][1]?.redirect).toBe("error");
  });
  it("drops vendor details from the failed result including media identifiers", async () => {
    const fail = await watchMedia({
      model: "unknown",
      apiKey: file.apiKey,
      prompt: "test",
      media: file,
      fetchImpl: async () => Response.json({ error: { message: file.apiKey + uri } }, { status: 503 }),
    });
    expect(fail).toMatchObject({ ok: false, reason: "gemini returned 503" });
    expect(fail.usage?.costUsd).toBeUndefined();
    expect(JSON.stringify(fail)).not.toMatch(/private-qa|test-key/);
  });
  it("removes a file if processing never completes and refuses a foreign upload target", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(begin())
      .mockResolvedValueOnce(upload("PROCESSING"))
      .mockResolvedValueOnce(new Response(""));
    expect(await uploadFile({ ...file, fetchImpl, maxWaitMs: 0 })).toMatchObject({ ok: false });
    expect(fetchImpl.mock.calls[2]).toMatchObject([uri, { method: "DELETE" }]);
    fetchImpl.mockResolvedValueOnce(
      new Response("", { headers: { "x-goog-upload-url": "https://example.invalid/upload" } }),
    );
    expect(await uploadFile({ ...file, fetchImpl })).toMatchObject({ ok: false });
    for (const bad of [
      uri + "?q=x",
      uri.replace("googleapis.com", "example.com"),
      uri + "/../file",
      api + "/v1beta/files/",
    ])
      expect(await releaseFile(bad, file.apiKey, fetchImpl)).toBe(false);
    expect(fetchImpl).toHaveBeenCalledTimes(4);
  });
  it.each([
    ["watch_finish", 15, "video/mp4", false, true],
    ["watch_finish", 15.01, "video/mp4", false, false],
    ["watch_finish", 0, "video/mp4", false, false],
    ["watch_finish", undefined, "video/mp4", false, false],
    ["watch_finish", 8, "video/mp4", true, false],
    ["watch_finish", 4, "image/jpeg", false, false],
    ["watch_draft", 4, "video/mp4", false, false],
    ["watch_link", 4, "video/mp4", true, false],
  ] as const)(
    "bounds inline frame sampling to a short private draft %#",
    async (purpose, seconds, mime, shared, detail) => {
      vi.stubEnv("ENVIRONMENT_NAME", "test");
      vi.stubEnv("GOOGLE_API_KEY", file.apiKey);
      const t = convexTest(schema, modules);
      const id = await t.run((ctx) => seedCreator(ctx, "one"));
      const fetchImpl = vi.fn<typeof fetch>().mockResolvedValueOnce(ok("gemini-3.8-flash"));
      vi.stubGlobal("fetch", fetchImpl);
      const ctx = { runQuery: t.query, runMutation: t.mutation } as unknown as ActionCtx;
      await watchBytes(ctx, id, purpose, file.bytes, mime, "private", 900, { seconds, shared });
      const part = JSON.parse(String(fetchImpl.mock.calls[0][1]?.body)).contents[0].parts[0];
      expect(part.videoMetadata).toEqual(detail ? { fps: 4 } : undefined);
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    },
  );
  it("bills both attempts but removes the file once, after a successful fallback", async () => {
    vi.stubEnv("ENVIRONMENT_NAME", "test");
    vi.stubEnv("GOOGLE_API_KEY", file.apiKey);
    const t = convexTest(schema, modules);
    const id = await t.run((ctx) => seedCreator(ctx, "one"));
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({}, { status: 503 }))
      .mockResolvedValueOnce(ok("gemini-3.1-flash-lite"))
      .mockResolvedValueOnce(new Response(""));
    vi.stubGlobal("fetch", fetchImpl);
    const ctx = { runQuery: t.query, runMutation: t.mutation } as unknown as ActionCtx;
    const r = await watchBytes(ctx, id, "watch_finish", { fileUri: uri, duration: 5 }, file.mimeType, "private");
    expect(r.model).toBe("gemini-3.1-flash-lite");
    for (const [, request] of fetchImpl.mock.calls.slice(0, 2))
      expect(JSON.parse(String(request?.body)).contents[0].parts[0]).toEqual({
        fileData: { mimeType: "video/mp4", fileUri: uri },
        videoMetadata: { fps: 4 },
      });
    expect(fetchImpl.mock.calls.map((x) => x[1]?.method)).toEqual(["POST", "POST", "DELETE"]);
    const ledger = await t.run((ctx) => ctx.db.query("costEvents").collect());
    expect(ledger).toHaveLength(2);
    expect(ledger[0]).toMatchObject({
      creatorId: id,
      costSource: "unknown",
      succeeded: false,
      failureKind: "overload",
      mediaSeconds: 5,
    });
    expect(ledger[1]).toMatchObject({
      creatorId: id,
      costSource: "endpoint_table",
      succeeded: true,
      mediaSeconds: 5,
      costUsd: 0.00021,
    });
    expect(JSON.stringify(ledger)).not.toMatch(/private|test-key/);
  });
});
