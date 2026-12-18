import type { Report } from "@/convex/ops";

export function DiscoverySummary({counts}: {counts: Report["discovery"]}) {
  if (!counts) return <p>Weekly cache totals are unavailable or too small to show.</p>;
  return <p><strong>Scheduled watchlists and topics</strong> · {counts.cached} of {counts.successful} successful
    reads came from cache. Grouping and reuse covered {counts.subscriptions} subscription lookups
    with {counts.upstream} fresh reads. Retries can add charges.</p>;
}
