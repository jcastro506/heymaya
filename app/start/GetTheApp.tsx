import Link from "next/link";

// Retired web onboarding shares the public installation handoff.
export function GetTheApp() {
  return (
    <div className="app-handoff">
      <h2>Continue on iPhone.</h2>
      <p className="muted small">Use your invitation and sign in with this same account.</p>
      <Link className="btn" href="/join" prefetch={false}>
        See invitation steps
      </Link>
    </div>
  );
}
