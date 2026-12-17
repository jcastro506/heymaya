/** Use the same availability description across search, handoff and the landing. */
import { TIERS, offeredTiers, price, tierCopy } from "../../convex/billing/tiers";

export const pilot = {
  name: "Maya",
  title: "Maya • Your TikTok assistant in Messages",
  description:
    "Text Maya for a shot list, send a rough cut and get help choosing the next edit. An invitation-only iPhone beta for TikTok creators.",
  terms: "Free during the beta. No card or automatic renewal.",
  phone:
    "Send the prefilled text to pair your phone. By sending it, you agree to receive messages from Maya. The default is up to three check-ins a week, plus replies and requested reminders. Message and data rates may apply. Reply STOP anytime.",
};

/** For existing paid subscribers only. Keep legacy prices in sync with billing. */
export function paymentLine(): string {
  const parts = offeredTiers().map(
    (t) => `${price(TIERS[t].priceUsd)} a month or ${price(TIERS[t].annualUsd)} a year for ${tierCopy(t).label}`,
  );
  return parts.length > 1 ? `${parts.slice(0, -1).join(", ")}, or ${parts[parts.length - 1]}` : parts[0];
}
