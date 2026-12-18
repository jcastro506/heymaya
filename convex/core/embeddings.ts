/**
 * Embedding-backed complaint similarity.
 *
 * ## Why this exists
 *
 * The ranked complaint list IS the content plan (§5.0.0), so under-clustering
 * is the expensive failure: the same complaint said three different ways
 * appears as three frequency-1 items and never rises to the top. Word overlap
 * cannot see that. Measured against the live Gemini endpoint, 2026-07-31:
 *
 * | pair | Jaccard | cosine |
 * |---|---|---|
 * | "pricing page is confusing…" vs "I genuinely cannot work out what this would cost me" | 0.07 | **0.71** |
 * | "migrations keep timing out on large tables" vs "schema changes just hang forever on big datasets" | 0.00 | **0.81** |
 * | two genuinely different complaints | 0.00 | 0.58 |
 * | a complaint vs unrelated praise | 0.00 | 0.64 |
 *
 * ## The honest caveat about the threshold
 *
 * That table is FIVE strings. The separation is real but the band is narrow —
 * the highest non-match scored 0.64 and the lowest true match 0.71, so
 * `COSINE_CLUSTER_THRESHOLD` sits between them with about 0.07 of headroom on
 * either side. Notably, *unrelated praise* scored HIGHER against a complaint
 * (0.64) than two different complaints did against each other (0.58), which is
 * a reminder that cosine measures topical relatedness, not "same grievance".
 *
 * Treat the constant as calibrated, not derived. It wants a real corpus and a
 * re-measure — which is why it's exported, documented, and has its own test.
 *
 * `taskType: SEMANTIC_SIMILARITY` was measured and made no difference on this
 * model; the scores were identical to the untyped call. Not sent, to avoid
 * implying it does something.
 */

"use node";

import { v } from "convex/values";
import { internalAction } from "../_generated/server";
import { internal } from "../_generated/api";
import { aiAllowed } from "./aiConsent";

/**
 * Calibrated 2026-07-31 against a five-string sample. Sits between the highest
 * observed non-match (0.64) and the lowest true match (0.71). Re-measure
 * against a real corpus before trusting it at scale.
 */
export const COSINE_CLUSTER_THRESHOLD = 0.68;

const MODEL = "gemini-embedding-2";
/** Fixed so the vector index (schema `memories.by_embedding`) and every stored row agree. */
export const EMBEDDING_DIMENSIONS = 768;

/** Cosine similarity. Pure — the reason clustering stays testable offline. */
export function cosineSimilarity(
  a: ReadonlyArray<number>,
  b: ReadonlyArray<number>
): number {
  if (a.length === 0 || b.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

/**
 * Build a similarity function from precomputed vectors.
 *
 * Falls back to `0` for any text we have no vector for, so a partial embedding
 * failure degrades to "these two don't cluster" rather than throwing mid-sweep.
 * Under-clustering is the safe direction to fail: the complaint still appears,
 * just at frequency 1.
 */
export function similarityFromVectors(
  vectors: ReadonlyMap<string, ReadonlyArray<number>>
): (a: string, b: string) => number {
  return (a, b) => {
    const va = vectors.get(a);
    const vb = vectors.get(b);
    if (!va || !vb) return 0;
    return cosineSimilarity(va, vb);
  };
}

/**
 * Embed a batch of texts. Returns a map keyed by the ORIGINAL text, so callers
 * can look vectors up without tracking indices.
 *
 * Every failure is swallowed into a missing entry rather than an exception:
 * a sweep that can't embed should still produce a complaint list, and the
 * caller falls back to word overlap.
 */
export const embedTexts = internalAction({
  args: { texts: v.array(v.string()), creatorId: v.optional(v.id("creators")) },
  handler: async (
    ctx,
    args
  ): Promise<{ vectors: Array<{ text: string; values: number[] }>; failed: number }> => {
    const key = process.env.GEMINI_API_KEY ?? process.env.GOOGLE_API_KEY;
    if (!key) {
      console.error("[maya.embeddings] GEMINI_API_KEY missing — falling back to word overlap");
      return { vectors: [], failed: args.texts.length };
    }

    const vectors: Array<{ text: string; values: number[] }> = [];
    let failed = 0;

    // One row per HTTP attempt. The synchronous batch endpoint is not the
    // discounted async Batch API. Neither a vector count nor its dimensions
    // tell us the input tokens. Missing usage must remain unpriced.
    async function request(batch: boolean, texts: string[], body: string) {
      // Authorization can change between a batch and its single-text retries.
      if (!args.creatorId || !await aiAllowed(ctx, args.creatorId)) return null;
      const started = Date.now();
      const method = batch ? "batchEmbedContents" : "embedContent";
      let tokens: number | undefined;
      let failure: "network" | "http" | "payload" | "incomplete" | undefined = "network";
      try {
        const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:${method}?key=${key}`, {
          method: "POST", headers: { "Content-Type": "application/json" }, body,
        });
        if (!response.ok) {
          failure = "http";
          console.error(`[maya.embeddings] ${method} HTTP ${response.status}`);
          return { ok: false as const, status: response.status };
        }
        failure = "payload";
        const result = await response.json() as {
          usageMetadata?: { promptTokenCount?: number };
          embeddings?: Array<{ values?: number[] }>;
          embedding?: { values?: number[] };
        };
        const reported = result.usageMetadata?.promptTokenCount;
        if (typeof reported === "number" && Number.isSafeInteger(reported) && reported > 0) tokens = reported;
        const rows = batch ? result.embeddings ?? [] : [result.embedding];
        const complete = texts.every((_, i) => {
          const values = rows[i]?.values;
          return Array.isArray(values) && values.length > 0;
        });
        failure = complete ? undefined : "incomplete";
        return { ok: true as const, rows };
      } finally {
        try {
          await ctx.runMutation(internal.core.costs.record, {
            creatorId: args.creatorId, vendor: "gemini", resource: MODEL,
            purpose: batch ? "embed_batch" : "embed_single",
            unit: "tokens", promptTokens: tokens, costSource: "endpoint_table",
            costUsd: tokens === undefined ? undefined : tokens * 0.20 / 1_000_000,
            latencyMs: Math.max(0, Date.now() - started),
            succeeded: !failure, failureKind: failure,
          });
        } catch {
          // A ledger outage must never cause a second billable request.
          console.error("[maya.embeddings] cost recording failed");
        }
      }
    }

    // Live 2026-09-06: sequential single embeds hit the per-minute quota (429) on a batch of
    // nine. One batchEmbedContents request per fifty texts is one quota unit, not fifty.
    // Anything the batch does not return falls through to the per-text loop below.
    const pending = new Set(args.texts);
    for (let i = 0; i < args.texts.length; i += 50) {
      const chunk = args.texts.slice(i, i + 50);
      try {
        const response = await request(true, chunk, JSON.stringify({
          requests: chunk.map((text) => ({ model: `models/${MODEL}`, content: { parts: [{ text }] }, outputDimensionality: EMBEDDING_DIMENSIONS })),
        }));
        if (!response) return { vectors, failed: args.texts.length - vectors.length };
        if (!response.ok) continue;
        response.rows.forEach((e, j) => {
          const text = chunk[j];
          if (text !== undefined && Array.isArray(e?.values) && e.values.length > 0) { vectors.push({ text, values: e.values }); pending.delete(text); }
        });
      } catch {
        console.error("[maya.embeddings] batch failed");
      }
    }
    if (pending.size === 0) return { vectors, failed: 0 };

    // Sequential: this runs on a sweep, not a user turn, and a burst of
    // parallel embed calls is how you discover a rate limit you didn't know
    // about — during the one job that was supposed to be cheap and quiet.
    for (const text of pending) {
      try {
        // Live 2026-09-06: one text in a batch of nine failed on every run and embedded fine
        // alone, so the failure was the batch (a 429 or a blip), not the text, and the
        // status was being swallowed. One retry after a pause, and the status is logged.
        let values: number[] | undefined;
        for (let attempt = 0; attempt < 2; attempt++) {
          const response = await request(false, [text], JSON.stringify({
            content: { parts: [{ text }] }, outputDimensionality: EMBEDDING_DIMENSIONS,
          }));
          if (!response) return { vectors, failed: args.texts.length - vectors.length };
          if (response.ok) { values = response.rows[0]?.values; break; }
          if (response.status !== 429 && response.status < 500) break;
          await new Promise((r) => setTimeout(r, 1200 * (attempt + 1)));
        }
        if (!Array.isArray(values) || values.length === 0) {
          failed += 1;
          continue;
        }
        vectors.push({ text, values });
      } catch {
        failed += 1;
      }
    }

    if (failed > 0) {
      console.error(
        `[maya.embeddings] ${failed} of ${args.texts.length} texts failed to embed — those fall back to word overlap`
      );
    }
    return { vectors, failed };
  },
});
