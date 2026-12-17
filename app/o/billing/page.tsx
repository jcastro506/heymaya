import { providerReturn, type ReturnFields } from "@/lib/appHandoff";
import { MayaGuide } from "../../open/MayaGuide";

export const metadata = {
  title: "Return to Maya",
  referrer: "no-referrer",
  robots: { index: false, follow: false },
} as const;

/** An exact, fixed callback closes the original in-app authentication sheet.
 * A plain browser return asks the person to check their account in Maya.
 * Only the authenticated app can verify a purchase, connection or permission. */
export default async function BillingReturn({ searchParams }: { searchParams: Promise<ReturnFields> }) {
  const { guide, callback } = providerReturn(await searchParams);
  return (
    <>
      {callback ? <meta httpEquiv="refresh" content={"0;url=" + callback} /> : null}
      <MayaGuide guide={guide} handoff={callback ?? (guide === "help" ? undefined : "maya://app/you")} />
    </>
  );
}
