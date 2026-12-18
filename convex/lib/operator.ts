import type { QueryCtx } from "../_generated/server";

/** The signed-in creator session grants no operator privileges by itself.
 * Validate on every read and write, including calls made outside the website. */
export async function isOperator(ctx: Pick<QueryCtx, "auth">): Promise<boolean> {
  const issuer = process.env.CLERK_JWT_ISSUER_DOMAIN?.trim().replace(/\/$/, "");
  const allowed = (process.env.MAYA_OPERATOR_SUBJECTS ?? "").split(",").map(s => s.trim())
    .filter(s => /^user_[a-zA-Z0-9]{1,128}$/.test(s));
  if (!issuer || !allowed.length) return false;
  const who = await ctx.auth.getUserIdentity();
  return Boolean(who && who.issuer.replace(/\/$/, "") === issuer && allowed.includes(who.subject));
}
