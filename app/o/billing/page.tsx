import { MayaMark } from "../../landing/Identity";

/**
 * P1: where Stripe hands them back after a plan change started in the iPhone app. The plan
 * itself lands from the webhook (the app is already watching for it); this page only sends
 * them back. `maya://` opens the app; the text covers a Mac or a phone without it.
 */
const COPY: Record<string, { title: string; body: string }> = {
  started: { title: "You're in", body: "Head back to Maya. Your plan shows up there in a few seconds." },
  changed: { title: "Plan changed", body: "Head back to Maya. The change shows up there in a few seconds." },
  canceled: { title: "Nothing changed", body: "No charge. Head back to Maya whenever you like." },
  done: { title: "All set", body: "Head back to Maya." },
  connected: { title: "Connected", body: "Head back to Maya. Your account shows up there in a few seconds." },
  calendar_pending: { title: "Finish in Maya", body: "Return to the app to finish connecting Google Calendar." },
  calendar: { title: "Google Calendar connected", body: "Head back to Maya. Your sessions go on Google Calendar from now on." },
  calendar_failed: { title: "Google Calendar didn't connect", body: "Nothing changed. Head back to Maya and try again, or use your iPhone's calendar." },
};

export default async function BillingReturn({ searchParams }: { searchParams: Promise<{ state?: string; auto?: string; calendar_error?: string }> }) {
  const q = await searchParams;
  const auto = q.auto;
  // The app's Google Calendar connect lands here too (calendar/oauth APP_RETURN); a refusal or failure says so.
  const calendar = q.state === "calendar" || q.state === "calendar_pending";
  const state = calendar && q.calendar_error ? "calendar_failed" : q.state;
  // Onboarding in the app opens these pages in a sign-in sheet that closes itself on maya://.
  const back = calendar && q.calendar_error ? "maya://calendar/declined" : calendar ? "maya://calendar/google" : `maya://onboarding/${state === "connected" ? "connected" : state === "canceled" ? "canceled" : "paid"}`;
  const c = COPY[state ?? "done"] ?? COPY.done;
  return (
    <>
    {auto === "1" ? <meta httpEquiv="refresh" content={`0;url=${back}`} /> : null}
    <main style={{ minHeight: "100dvh", display: "grid", placeItems: "center", background: "#fcfbf8", color: "#29233f", padding: 24, fontFamily: "system-ui, sans-serif" }}>
      <div style={{ maxWidth: 420, textAlign: "center" }}>
        <div style={{ display:"grid",placeItems:"center" }}><MayaMark size={56}/></div>
        <h1 style={{ fontSize: 28, margin: "12px 0 8px" }}>{c.title}</h1>
        <p style={{ color: "#756e84", lineHeight: 1.5 }}>{c.body}</p>
        <a href={auto === "1" ? back : "maya://app/you"} style={{ display: "inline-block", marginTop: 20, background: "#7661b4", color: "#fff", padding: "14px 22px", borderRadius: 14, textDecoration: "none", fontWeight: 600 }}>
          Back to Maya
        </a>
      </div>
    </main>
    </>
  );
}
