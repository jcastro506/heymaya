import type { Report } from "@/convex/ops";

type Rows = Report["purposes"];
const labels:Record<Rows[number]["purpose"],string> = {
  first_shot:"First filming plan", replies:"Writing replies", checks:"Reply checks",
  edit_guide:"Edit suggestions", opportunity_choice:"Opportunity matching",
  watch_draft:"Draft viewing", watch_finish:"Finishing review", watch_public:"Shared public videos",
  topic_search:"Shared topic research", embeddings:"Embeddings", other:"Other",
};

export const money = (n:number) => new Intl.NumberFormat("en-US", {
  style:"currency", currency:"USD", maximumFractionDigits:n < 1 ? 6 : 2,
}).format(n);
const count = (n:number) => n.toLocaleString("en-US");

export function TaskCosts({report}:{report:Pick<Report,"purposes"|"complete"|"breakdowns">}) {
  if (!report.complete || !report.breakdowns || !report.purposes?.length)
    return <p>Task costs are hidden for partial reports and small groups.</p>;
  const rows = [...report.purposes].sort((a,b)=>b.knownUsd-a.knownUsd);
  return <details>
    <summary>Cost by task</summary>
    <p>These are the same costs grouped by task. Entries include retries.
      Cached tokens are part of the input. Video seconds count attempts with a recorded duration.</p>
    <div className="ops-table" role="region" aria-label="Cost by task" tabIndex={0}>
      <table>
        <thead><tr><th>Task</th><th>Known USD</th><th>Entries</th><th>Unpriced</th>
          <th>Input</th><th>Cached</th><th>Output</th><th>Video seconds</th></tr></thead>
        <tbody>{rows.map(b=><tr key={b.purpose}>
          <th scope="row">{labels[b.purpose] ?? "Other"}</th>
          <td>{money(b.knownUsd)}</td><td>{count(b.events)}</td><td>{count(b.unpriced)}</td>
          <td>{count(b.promptTokens)}</td><td>{count(b.cachedPromptTokens)}</td>
          <td>{count(b.completionTokens)}</td><td>{b.durationSamples ? count(b.attemptedSeconds) : "—"}</td>
        </tr>)}</tbody>
      </table>
    </div>
  </details>;
}
