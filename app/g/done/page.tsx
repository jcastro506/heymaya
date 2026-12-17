import { MayaGuide } from "../../open/MayaGuide";

export const dynamic = "force-dynamic";
export const metadata = {
  title: "Check Gmail in Maya",
  referrer: "no-referrer",
  robots: { index: false, follow: false },
} as const;

// Tokens and provider replies are handled before this page. A URL alone
// cannot establish a connected mailbox or show that a message was sent.
export default function GmailDone() {
  return <MayaGuide guide="gmail" />;
}
