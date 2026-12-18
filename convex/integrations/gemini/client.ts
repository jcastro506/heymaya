/**
 * Direct media observations. Inline only for smaller files. Larger creator
 * uploads are transferred once via the Files API and removed after use.
 */
export const INLINE_MAX_BYTES = 19 * 1024 * 1024; // keep public source retrieval bounded. Stored drafts may use a smaller threshold.

/** USD / million tokens. https://ai.google.dev/gemini-api/docs/pricing
 * The Developer API routes the older 3.7 identifier to 3.8. This table is
 * an estimate, never a settled payment. An unrecognized model has no price. */
export const GEMINI_PRICES: Record<string, { inPerM: number; outPerM: number; audioPerM?: number }> = {
  "gemini-3.1-flash-lite": { inPerM: 0.25, outPerM: 1.5, audioPerM: 0.5 },
  "gemini-3.6-flash": { inPerM: 0.75, outPerM: 3.75 },
  "gemini-3.7-flash": { inPerM: 0.75, outPerM: 3.75 },
  "gemini-3.8-flash": { inPerM: 0.75, outPerM: 3.75 },
};
const STANDARD_FLASH = Date.UTC(2027, 0, 1);
const API = "https://generativelanguage.googleapis.com";
const BASE = API + "/v1beta/";

export interface WatchInput {
  model: string;
  apiKey: string;
  /** Recheck a creator's permission at each step. Fleet trend samples are public. */
  authorize?: () => Promise<boolean>;
  prompt: string;
  media: { bytes: ArrayBuffer; mimeType: string } | { fileUri: string; mimeType: string };
  /** Low resolution for backfill volume; default for the sampled watches (§12.3). */
  resolution?: "low" | "default";
  /** Only short creator drafts need movement between the default 1 fps samples. */
  detailForMotion?: boolean;
  format?: "json" | "text";
  maxOutputTokens?: number;
  fetchImpl?: typeof fetch;
  /** Give up after this long. Without it a hung call held the action to Convex's 10-minute limit and the creator heard nothing. */
  timeoutMs?: number;
}

/** A watch that has not answered in this long is not going to: the caller says so and moves on. */
export const WATCH_TIMEOUT_MS = 150_000;

type Usage = { promptTokens: number; outputTokens: number; costUsd?: number; model?: string };
type Failure = { ok: false; reason: string; blocked?: boolean };
const blocked = { ok: false, reason: "AI sharing disabled", blocked: true } as const;
export type WatchResult = { ok: true; text: string; usage: Usage } | (Failure & { usage?: Usage });

function toBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  return btoa(binary);
}

export function priceUsd(
  model: string,
  promptTokens: number,
  outputTokens: number,
  audioTokens = 0,
  at = Date.now(),
): number | undefined {
  const p = Object.prototype.hasOwnProperty.call(GEMINI_PRICES, model) ? GEMINI_PRICES[model] : undefined;
  if (
    !p ||
    ![promptTokens, outputTokens, audioTokens].every((x) => Number.isSafeInteger(x) && x >= 0) ||
    promptTokens + outputTokens === 0 ||
    audioTokens > promptTokens
  )
    return undefined;
  const multiplier = at >= STANDARD_FLASH && /^gemini-3\.[678]-flash$/.test(model) ? 2 : 1;
  const input = promptTokens * p.inPerM + audioTokens * ((p.audioPerM ?? p.inPerM) - p.inPerM);
  return ((input + outputTokens * p.outPerM) * multiplier) / 1_000_000;
}

export const FILE_MAX_BYTES = 200 * 1024 * 1024; // a minute of 4K is ~350 MB; drafts over this are asked for a smaller export

/** Only remove handles issued by the Files API for this watch. No user URL. */
function uploaded(uri: string) {
  return uri.startsWith(BASE) && /^files\/[a-zA-Z0-9_-]{1,160}$/.test(uri.slice(BASE.length));
}

/** Best effort. A timeout must never suppress an answer. Google's automatic
 * expiry still applies to a failed removal or interrupted worker. */
export async function releaseFile(uri: string, apiKey: string, f: typeof fetch = fetch): Promise<boolean> {
  if (!apiKey || !uploaded(uri)) return false;
  try {
    const r = await f(uri, {
      method: "DELETE",
      headers: { "x-goog-api-key": apiKey },
      redirect: "error",
      signal: AbortSignal.timeout(5000),
    });
    if (r.ok || r.status === 404) return true;
  } catch {
    /* Do not log the provider response, key or file reference. */
  }
  console.warn("gemini file cleanup incomplete");
  return false;
}

/** Transfer a single draft and wait for activation. Never send a customer
 * filename. Only the initial call and file status request need the key. */
export async function uploadFile(input: {
  apiKey: string;
  authorize?: WatchInput["authorize"];
  bytes: ArrayBuffer | Blob;
  mimeType: string;
  fetchImpl?: typeof fetch;
  pollMs?: number;
  maxWaitMs?: number;
}): Promise<{ ok: true; uri: string } | Failure> {
  const f = input.fetchImpl ?? fetch;
  const length = input.bytes instanceof Blob ? input.bytes.size : input.bytes.byteLength;
  if (!length || length > FILE_MAX_BYTES || !input.apiKey) return { ok: false, reason: "invalid upload" };
  const auth = { "x-goog-api-key": input.apiKey };
  let pending: string | undefined;
  try {
    if (input.authorize && !await input.authorize()) return blocked;
    const start = await f(API + "/upload/v1beta/files", {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(12000),
      headers: {
        ...auth,
        "X-Goog-Upload-Protocol": "resumable",
        "X-Goog-Upload-Command": "start",
        "X-Goog-Upload-Header-Content-Length": String(length),
        "X-Goog-Upload-Header-Content-Type": input.mimeType,
        "content-type": "application/json",
      },
      body: JSON.stringify({ file: { display_name: "draft" } }),
    });
    const url = start.headers.get("x-goog-upload-url");
    if (!start.ok || !url || new URL(url).origin !== API) return { ok: false, reason: "upload start " + start.status };
    // The upload URL may arrive after a change in Settings. No file bytes have left yet.
    if (input.authorize && !await input.authorize()) return blocked;
    const done = await f(url, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(120000),
      headers: { "X-Goog-Upload-Offset": "0", "X-Goog-Upload-Command": "upload, finalize" },
      body: input.bytes,
    });
    const { file } = (await done.json()) as { file?: { name?: string; uri?: string; state?: string } };
    if (!file?.name || !file.uri || BASE + file.name !== file.uri || !uploaded(file.uri))
      return { ok: false, reason: "upload " + done.status };
    pending = file.uri;
    if (!done.ok) return { ok: false, reason: "upload " + done.status };
    let state = file.state;
    const deadline = Date.now() + (input.maxWaitMs ?? 90000);
    while (state === "PROCESSING" && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, input.pollMs ?? 2000));
      if (input.authorize && !await input.authorize()) return blocked;
      const g = await f(file.uri, { headers: auth, redirect: "error", signal: AbortSignal.timeout(10000) });
      if (!g.ok) return { ok: false, reason: "processing " + g.status };
      state = ((await g.json()) as { state?: string }).state;
    }
    if (state !== "ACTIVE") return { ok: false, reason: "the video could not be processed in time" };
    pending = undefined;
    return { ok: true, uri: file.uri };
  } catch {
    return { ok: false, reason: "video upload unavailable" };
  } finally {
    if (pending) await releaseFile(pending, input.apiKey, f);
  }
}

/** One generateContent call with a media part and a JSON-only answer. Never throws. */
export async function watchMedia(input: WatchInput): Promise<WatchResult> {
  const f = input.fetchImpl ?? fetch;
  // A phone video is often over the inline ceiling: upload it as a file first (up to FILE_MAX_BYTES).
  if ("bytes" in input.media && input.media.bytes.byteLength > INLINE_MAX_BYTES) {
    if (input.media.bytes.byteLength > FILE_MAX_BYTES)
      return {
        ok: false,
        reason: `media is ${Math.round(input.media.bytes.byteLength / 1e6)}MB, over the ${Math.round(FILE_MAX_BYTES / 1e6)}MB cap`,
      };
    const up = await uploadFile({
      apiKey: input.apiKey,
      authorize: input.authorize,
      bytes: input.media.bytes,
      mimeType: input.media.mimeType,
      fetchImpl: f,
    });
    if (!up.ok) return up;
    try {
      return await watchMedia({ ...input, media: { fileUri: up.uri, mimeType: input.media.mimeType } });
    } finally {
      await releaseFile(up.uri, input.apiKey, f);
    }
  }
  const content =
    "bytes" in input.media
      ? { inlineData: { mimeType: input.media.mimeType, data: toBase64(input.media.bytes) } }
      : { fileData: { mimeType: input.media.mimeType, fileUri: input.media.fileUri } };
  const mediaPart = input.detailForMotion && input.media.mimeType.startsWith("video/")
    ? { ...content, videoMetadata: { fps: 4 } }
    : content;
  const generationConfig: Record<string, unknown> = {
    responseMimeType: input.format === "text" ? "text/plain" : "application/json",
    maxOutputTokens: input.maxOutputTokens ?? 1200,
    temperature: 0.2,
  };
  if (/^gemini-3\.[678]-flash$/.test(input.model)) generationConfig.thinkingConfig = { thinkingLevel: "LOW" };
  if (input.resolution === "low") generationConfig.mediaResolution = "MEDIA_RESOLUTION_LOW";

  let res: Response;
  try {
    if (input.authorize && !await input.authorize()) return blocked;
    res = await f(BASE + "models/" + encodeURIComponent(input.model) + ":generateContent", {
      method: "POST",
      redirect: "error",
      headers: { "x-goog-api-key": input.apiKey, "content-type": "application/json" },
      body: JSON.stringify({ contents: [{ role: "user", parts: [mediaPart, { text: input.prompt }] }], generationConfig }),
      signal: AbortSignal.timeout(input.timeoutMs ?? WATCH_TIMEOUT_MS),
    });
  } catch (error) {
    const name = error instanceof Error ? error.name : "";
    if (name === "TimeoutError" || name === "AbortError")
      return { ok: false, reason: `gemini timed out after ${Math.round((input.timeoutMs ?? WATCH_TIMEOUT_MS) / 1000)}s` };
    return { ok: false, reason: "gemini unreachable" };
  }
  let payload: {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> }; finishReason?: string }>;
    modelVersion?: string;
    usageMetadata?: {
      promptTokenCount?: number;
      candidatesTokenCount?: number;
      thoughtsTokenCount?: number;
      promptTokensDetails?: Array<{ modality?: string; tokenCount?: number }>;
    };
    error?: { message?: string };
  };
  try {
    payload = (await res.json()) as typeof payload;
  } catch {
    return { ok: false, reason: `gemini returned ${res.status} with a non-JSON body` };
  }
  const promptTokens = payload.usageMetadata?.promptTokenCount ?? 0;
  const outputTokens = (payload.usageMetadata?.candidatesTokenCount ?? 0) + (payload.usageMetadata?.thoughtsTokenCount ?? 0);
  const model = /^gemini-[a-z0-9.-]{1,80}$/.test(payload.modelVersion ?? "") ? payload.modelVersion! : input.model;
  const audio = payload.usageMetadata?.promptTokensDetails?.find((x) => x.modality === "AUDIO")?.tokenCount ?? 0;
  const usage = { model, promptTokens, outputTokens, costUsd: priceUsd(model, promptTokens, outputTokens, audio) };
  if (!res.ok) return { ok: false, reason: "gemini returned " + res.status, usage };
  const text = payload.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("") ?? "";
  if (!text.trim())
    return { ok: false, reason: `empty completion (${payload.candidates?.[0]?.finishReason ?? "no candidate"})`, usage };
  return { ok: true, text, usage };
}

/** Fetch a media URL to bytes with a size cap; expired CDN URLs surface as a named failure. */
export async function fetchMedia(
  url: string,
  maxBytes = INLINE_MAX_BYTES,
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: true; bytes: ArrayBuffer; mimeType: string } | { ok: false; reason: string }> {
  try {
    const res = await fetchImpl(url, { signal: AbortSignal.timeout(12_000) });
    if (!res.ok) return { ok: false, reason: `media fetch ${res.status}` };
    const len = Number(res.headers.get("content-length") ?? "0");
    if (len > maxBytes) return { ok: false, reason: `media is ${Math.round(len / 1e6)}MB, over the cap` };
    const bytes = await res.arrayBuffer();
    if (bytes.byteLength > maxBytes)
      return { ok: false, reason: `media is ${Math.round(bytes.byteLength / 1e6)}MB, over the cap` };
    const ct = res.headers.get("content-type") ?? "";
    const mimeType = ct.startsWith("video/") || ct.startsWith("image/") ? ct.split(";")[0] : "video/mp4";
    return { ok: true, bytes, mimeType };
  } catch {
    return { ok: false, reason: "media fetch unavailable" };
  }
}
