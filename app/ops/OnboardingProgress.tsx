import type { PilotReport } from "@/convex/ops";

type Window = NonNullable<PilotReport["week"]>;

export function OnboardingProgress({data, horizon, retention}: {
  data: Window["onboarding"]; horizon: Window["horizon"]; retention?: Window["retention"];
}) {
  const rows = [
    ["New pairing", data.pairing],
    ["Project created", data.projectCreated],
    ["Marked filmed", data.markedFilmed],
  ] as const;
  return <>
    {data.entry ? <p>At opt-in, {data.entry.alreadyPaired} were already paired and {data.entry.unpaired} were unpaired.
      Only volunteers who joined unpaired count toward a new pairing.</p> : <p>Pairing status at opt-in is withheld.</p>}
    <div className="ops-table"><table>
      <caption>First recorded steps since opt-in · creators</caption>
      <thead><tr>
        <th scope="col">Step</th><th scope="col">Recorded</th><th scope="col">No evidence</th>
        <th scope="col">First 24 hours</th><th scope="col">Days 2–7</th>
        {horizon === 28 && <th scope="col">Days 8–28</th>}
      </tr></thead>
      <tbody>{rows.map(([label, step]) => <tr key={label}>
        <th scope="row">{label}</th>
        <td>{step?.observed ?? "—"}</td><td>{step?.noEvidence ?? "—"}</td>
        <td>{step?.timing?.firstDay ?? "—"}</td><td>{step?.timing?.restOfWeek ?? "—"}</td>
        {horizon === 28 && <td>{step?.timing?.afterwards ?? "—"}</td>}
      </tr>)}</tbody>
    </table></div>
    <p>Project counts cover everyone in this group, across the app and Messages.
      “Marked filmed” requires a first footage report at that step. Skipping straight to editing doesn’t count.
      These steps can involve different projects. Earlier study records may lack these details.
      Work outside Maya may leave no evidence.</p>
    {horizon === 28 && retention !== undefined && (retention ?
      <p><strong>Week four</strong> · {retention.returned} of {retention.firstWeek} creators who worked on a video in days 1–7
        did so again in days 22–28. This includes updating a project, sharing a draft or reporting a post.</p> :
      <p>Week four return counts are withheld to protect small groups.</p>)}
  </>;
}
