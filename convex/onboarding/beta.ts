/** Invitation-only pilot. Only internal functions can configure or issue passes. */
import { v } from "convex/values";
import { internalAction } from "../_generated/server";
import { internal } from "../_generated/api";
import { internalMutation, mutation } from "../lib/functions";
import { creatorForIdentity } from "../core/identity";
import { DISCLOSURE_VERSION } from "../core/aiConsent";
import { CAPACITY, ENROLLMENT_KEY, enrollment } from "./access";

// One invitation unlocks the complete feature set. This is an entitlement, never a paid SKU.
const PILOT_ACCESS = "partner" as const;
const day = 86_400_000;
const hex = (bytes: Uint8Array) => Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
async function hash(code: string) {
  return hex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(code))));
}

export const configure = internalMutation({
  args: { mode: v.union(v.literal("open"), v.literal("closed"), v.literal("off")) },
  handler: async (ctx, { mode }) => {
    const row = await ctx.db.query("syncState").withIndex("by_key", q => q.eq("key", ENROLLMENT_KEY)).unique();
    const value = { key: ENROLLMENT_KEY, value: mode, updatedAt: Date.now() };
    if (row) await ctx.db.patch(row._id, value);
    else await ctx.db.insert("syncState", value);
    return mode;
  },
});

// At most 50 seats for this cohort, even after deletion. Expired or revoked unclaimed seats can be reissued.
export const reserve = internalMutation({
  args: { digest: v.string(), days: v.number() },
  handler: async (ctx, a): Promise<number | null> => {
    if (!/^[a-f0-9]{64}$/.test(a.digest) || !Number.isInteger(a.days) || a.days < 1 || a.days > 60) return null;
    if (await enrollment(ctx) !== "open") return null;
    const now = Date.now();
    const rows = await ctx.db.query("betaInvites").take(CAPACITY);
    if (rows.some(r => r.digest === a.digest)) return null;
    const free = rows.find(r => r.redeemedAt === undefined && (r.revokedAt !== undefined || r.expiresAt <= now));
    if (!free && rows.length >= CAPACITY) return null;
    const slot = free?.slot ?? rows.length + 1;
    const data = { slot, tier: PILOT_ACCESS, issuedAt: now, expiresAt: now + a.days * day, digest: a.digest };
    if (free) await ctx.db.replace(free._id, data);
    else await ctx.db.insert("betaInvites", data);
    return slot;
  },
});

// Entropy belongs in an action. The plaintext is returned to the operator only once.
export const issue = internalAction({
  args: { days: v.optional(v.number()) },
  handler: async (ctx, a): Promise<{ slot: number; code: string } | null> => {
    const code = hex(crypto.getRandomValues(new Uint8Array(12)));
    const slot = await ctx.runMutation(internal.onboarding.beta.reserve, {
      digest: await hash(code), days: a.days ?? 14,
    });
    return slot ? { slot, code: code.match(/.{6}/g)!.join("-").toUpperCase() } : null;
  },
});

export const revoke = internalMutation({
  args: { slot: v.number() },
  handler: async (ctx, { slot }) => {
    const row = await ctx.db.query("betaInvites").withIndex("by_slot", q => q.eq("slot", slot)).unique();
    if (!row || row.redeemedAt !== undefined || !row.digest) return false;
    await ctx.db.patch(row._id, { revokedAt: Date.now(), digest: undefined });
    return true;
  },
});

export const redeem = mutation({
  args: { code: v.string(), adult: v.boolean(), aiConsent: v.optional(v.boolean()) },
  returns: v.object({ ok: v.boolean(), error: v.optional(v.string()) }),
  handler: async (ctx, a) => {
    const c = await creatorForIdentity(ctx);
    if (!c || c.plan.status === "deleting") return { ok: false, error: "Sign in again to continue." };
    if (c.beta && c.plan.status === "comped") return { ok: true };
    if (c.plan.status !== "onboarding" || c.plan.stripeSubscriptionId || c.plan.stripeCustomerId)
      return { ok: false, error: "This invitation is for a new account." };
    if (!a.adult) return { ok: false, error: "The pilot is for people 18 and over." };
    if (a.aiConsent !== true) return { ok: false, error: "Review AI sharing in the updated app to continue. Your code is still unused." };
    if (await enrollment(ctx) !== "open") return { ok: false, error: "New invitations are paused." };
    const now = Date.now();
    const recent = c.betaAttempts && now - c.betaAttempts.since < 15 * 60_000
      ? c.betaAttempts : { since: now, count: 0 };
    if (recent.count >= 8) return { ok: false, error: "Try again in 15 minutes." };
    const code = a.code.length <= 64 ? a.code.replace(/[-\s]/g, "").toLowerCase() : "";
    const digest = /^[0-9a-f]{24}$/.test(code) ? await hash(code) : null;
    const invite = digest ? await ctx.db.query("betaInvites").withIndex("by_digest", q => q.eq("digest", digest)).unique() : null;
    if (!invite || invite.revokedAt !== undefined || invite.redeemedAt !== undefined || invite.expiresAt <= now) {
      await ctx.db.patch(c._id, { betaAttempts: { since: recent.since, count: recent.count + 1 } });
      return { ok: false, error: "Check your invitation. This code is invalid, used or expired." };
    }
    await ctx.db.patch(invite._id, { redeemedAt: now, digest: undefined });
    await ctx.db.patch(c._id, {
      beta: { slot: invite.slot, joinedAt: now, adultConfirmedAt: now },
      aiSharing: { enabled: true, version: DISCLOSURE_VERSION, revision: 1, updatedAt: now },
      betaAttempts: undefined, plan: { status: "comped", tier: PILOT_ACCESS, founding: false }, updatedAt: now,
    });
    return { ok: true };
  },
});
