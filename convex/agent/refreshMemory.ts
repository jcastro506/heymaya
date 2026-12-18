/** Invalidate prose at the source. A disconnected client or a failed rewrite
 * must never leave a forgotten fact in a model prompt or a previous version.
 * Keep the existence of a completed read for scheduling and onboarding. */
import { internal } from "../_generated/api";
import type { Doc } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";

export async function refreshMemory(ctx:MutationCtx,c:Doc<"creators">,kind:"personal"|"performance",delay:number|null=0) {
  const epoch=(c.memoryEpoch??0)+1;
  const version=c.dossierVersion+(c.dossier?1:0);
  await ctx.db.patch(c._id,{
    memoryEpoch:epoch, dossierVersion:version, dossierPrevious:undefined, dossierDiff:undefined,
    dossier:c.dossier?{version, mode:c.mode}:undefined,
    ...(kind==="personal"?{taste:undefined}:{}), updatedAt:Date.now(),
  });
  // Disconnection fences old writes immediately. Never re-read the old account
  // while its imported material is still being removed.
  if (delay===null) return;
  if (c.dossier) await ctx.scheduler.runAfter(delay,internal.onboarding.ingest.synthesize,{
    creatorId:c._id, reason:"correction", expectedEpoch:epoch,
  });
  if (kind==="personal" && c.taste)
    await ctx.scheduler.runAfter(delay,internal.taste.profile.rewrite,{creatorId:c._id,expectedEpoch:epoch});
}
