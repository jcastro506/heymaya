import { guideName } from "@/lib/appHandoff";
import { MayaGuide } from "../MayaGuide";

export const metadata = {
  title: "Open Maya on your iPhone",
  referrer: "no-referrer",
  robots: { index: false, follow: false },
} as const;

// Serve instructions without ever resolving an account or receiving an item ID.
export const dynamic = "force-dynamic";

export default async function OpenGuide({ params }: { params: Promise<{ guide: string }> }) {
  return <MayaGuide guide={guideName((await params).guide)} />;
}
