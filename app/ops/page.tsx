"use client";

import { useState } from "react";
import { UserButton, useAuth } from "@clerk/nextjs";
import { useAction, useConvex, useConvexAuth, useQuery } from "convex/react";
import Link from "next/link";
import { api } from "@/convex/_generated/api";
import type { PhoneStatus, PilotReport, Report } from "@/convex/ops";
import type { Period } from "@/convex/core/opsReport";
import type { Mark } from "@/convex/lib/usage";
import { OnboardingProgress } from "./OnboardingProgress";
import { DiscoverySummary } from "./DiscoverySummary";
import { TaskCosts, money } from "./TaskCosts";
import "./ops.css";

const periods = [["today", "Today"], ["yesterday", "Yesterday"], ["week", "Last 7 complete days"]] as const;
const number = (n:number) => n.toLocaleString("en-US");
const time = (ms:number|"over"|null) => ms === null ? "—" : ms === "over" ? ">120s" : "≤" + (ms / 1000) + "s";
const budget = {unset:"No cost warning set", reached:"Review threshold reached", watch:"At least 80% of threshold",
  unknown:"Coverage incomplete", within:"Below 80%"} as const;
const cohorts = {pilot:"Pilot", member:"Other creators", shared:"Shared work", sample:"Test accounts", unassigned:"Unassigned"};

export default function Operations() {
  const {isAuthenticated, isLoading} = useConvexAuth();
  const {sessionId} = useAuth();
  const status = useQuery(api.ops.status,isAuthenticated ? {} : "skip");
  if (isLoading || (isAuthenticated && status === undefined))
    return <p className="p-6" role="status">Checking operator access…</p>;
  if (!sessionId || !isAuthenticated || !status)
    return <main className="p-6"><h1>Operator access required</h1><p>This account cannot open the console.</p><UserButton/></main>;
  const trouble = status.jobs.filter(j => j.failed > 0);
  const warnings = status.breakers.filter(b => b.open || b.verdict !== "ok");
  return <main className="ops">
    <div className="ops-inner">
      <header><span>Maya · {status.source}</span><Link href="/ops/taste">Review test ideas</Link><UserButton/></header>
      <h1>Service health</h1>
      <p>Only aggregate results appear here. Cost reporting days begin at midnight UTC.</p>
      {status.phone && <PhoneHealth key={"phone-"+sessionId} phone={status.phone}/>}
      <Ledger key={sessionId}/>
      <Pilot key={"study-"+sessionId}/>
      <section>
        <h2>Background work</h2>
        <p>{warnings.length ? warnings.map(b => b.vendor + (b.open ? " paused" : " " + b.verdict)).join(" · ") :
          status.breakers.length ? "No open vendor circuit breakers." : "No vendor health checks recorded."}</p>
        <p>{trouble.length ? trouble.length + " tasks have recent failures." :
          status.jobs.some(j => j.runs) ? "No failures in recorded task history." : "No task history available."}</p>
        <details><summary>Recent runs by task</summary><div className="ops-table">
          <table><thead><tr><th>Task</th><th>Runs</th><th>Failures</th><th>Longest</th></tr></thead>
            <tbody>{status.jobs.map(j => <tr key={j.job}><th scope="row">{j.job}</th>
              <td>{j.runs}</td><td>{j.runs ? j.failed : "—"}</td><td>{j.longestMs === null ? "—" : number(j.longestMs) + " ms"}</td></tr>)}</tbody>
          </table>
        </div></details>
      </section>
    </div>
  </main>;
}

const phoneCopy: Record<PhoneStatus["level"],string> = {
  unconfigured:"A carrier check is unavailable in this environment.",
  unknown:"Line health is unconfirmed. Check before inviting creators.",
  limited:"Delivery may be blocked. Pause invitations and outbound texts.",
  attention:"The carrier recommends slowing down. Hold new invitations.",
  watch:"The carrier is watching a change in activity. Keep new invitations on hold.",
  healthy:"The last carrier check was healthy. Verify a real reply before expanding.",
};
const reasonCopy: Record<PhoneStatus["reasons"][number],string> = {
  low_engagement:"Low engagement", overall_conversation_health:"Conversation health", volume_spike:"Volume spike",
  new_conversation_rate:"New conversation rate", opt_out_handling:"Opt-out handling", flagged:"Line flagged", other:"Other signal",
};

function PhoneHealth({phone}:{phone:PhoneStatus}) {
  const check = useAction(api.ops.checkPhone);
  const [pending,setPending] = useState(false);
  const [note,setNote] = useState("");
  async function refresh() {
    if (pending) return;
    setPending(true);
    setNote("");
    try {
      const result = await check({});
      setNote(result === "updated" ? "Checked." : result === "cached"
        ? "A recent check is shared across the team. Try again later."
        : "Couldn’t refresh. Verify the line before inviting anyone.");
    } catch {
      setNote("Couldn’t refresh. Try again later.");
    } finally { setPending(false); }
  }
  const warning = phone.level==="limited" || phone.level==="attention";
  return <section aria-labelledby="messages-title">
    <h2 id="messages-title">Messages</h2>
    <p className="ops-notice" role={warning?"alert":undefined}>{phoneCopy[phone.level]}</p>
    {phone.reasons.length>0 && <p>{phone.reasons.map(r=>reasonCopy[r]).join(" · ")}</p>}
    {phone.observedAt!==null && <p>Last observation · {new Date(phone.observedAt).toISOString().slice(0,16).replace("T"," ")} UTC</p>}
    {phone.failed && <p>The last check was incomplete. Earlier warnings stay visible.</p>}
    {phone.level!=="unconfigured" && <div className="ops-buttons">
      <button disabled={pending} onClick={()=>void refresh()}>{pending?"Checking…":"Check phone line"}</button>
      <span role="status">{note || "One check per 15 minutes. Sends no texts."}</span>
    </div>}
  </section>;
}

function Ledger() {
  const load = useAction(api.ops.report);
  const [period,setPeriod] = useState<Period>("yesterday");
  const [pending,setPending] = useState(false);
  const [error,setError] = useState("");
  const [result,setResult] = useState<Report | null>(null);
  async function run(value:Period) {
    if(pending) return;
    setPeriod(value);
    setError("");
    setPending(true);
    setResult(null);
    try {
      const response = await load({period:value});
      if (!response) setError("Operator access is required.");
      else setResult(response);
    } catch {
      setError("Couldn’t load the ledger. Try again.");
    } finally { setPending(false); }
  }
  return <section aria-busy={pending}>
    <h2>Metered costs</h2>
    <p>Choose a period to read the ledger. Fixed subscriptions, labor and unrecorded activity are separate.</p>
    <div className="ops-buttons">{periods.map(([value,title]) =>
      <button key={value} aria-pressed={!!result && value === period} disabled={pending}
        onClick={() => void run(value)}>{title}</button>)}</div>
    {pending && <p role="status">Adding recorded usage…</p>}
    {error && <p role="alert">{error}</p>}
    {result && <CostReport report={result}/>}
    {result && period === "week" && <DiscoverySummary counts={result.discovery}/>}
  </section>;
}

function CostReport({report:r}:{report:Report}) {
  const t = r.totals;
  const incomplete = !r.complete || t.unpriced > 0;
  return <>
    <div className="ops-metrics" role="status">
      <div><span>{incomplete ? "At least" : "Recorded cost"}</span><strong>{money(t.knownUsd)}</strong></div>
      <div><span>Reported USD</span><strong>{money(t.reportedUsd)}</strong></div>
      <div><span>Estimated USD</span><strong>{money(t.estimatedUsd)}</strong></div>
      <div><span>Missing costs</span><strong>{number(t.unpriced)}</strong></div>
    </div>
    <p className="ops-notice">{budget[r.budget]}{r.limitUsd !== null && " · " + money(r.limitUsd) + " for this period · Warnings do not stop spending."}
      {r.highFailures && " · At least 5% of measured requests failed."}</p>
    {!r.complete && <p role="alert">Read limit reached. Totals cover part of this period.</p>}
    {r.excludedOtherEnvironments && <p>Records labeled for another environment were excluded.</p>}
    <p>{number(t.events)} ledger entries · {number(t.failed)} failures in {number(t.outcomes)} known outcomes · {number(t.timeSamples)} timing samples</p>
    {t.events === 0 ? <p>No usage recorded for this period.</p> : !r.breakdowns ?
      <p>Breakdowns are hidden while a group is too small.</p> : <>
      <div className="ops-table"><table>
        <caption>By service</caption>
        <thead><tr><th>Vendor</th><th>Known USD</th><th>Unpriced</th><th>Tokens</th><th>Credits</th><th>Failures</th><th>p50</th><th>p95</th></tr></thead>
        <tbody>{r.vendors.map(b => <tr key={b.vendor}><th scope="row">{b.vendor}</th><td>{money(b.knownUsd)}</td>
          <td>{number(b.unpriced)}</td><td>{number(b.tokens)}</td><td>{number(b.credits)}</td>
          <td>{b.outcomes ? number(b.failed) + " / " + number(b.outcomes) : "—"}</td>
          <td>{time(b.p50Ms)}</td><td>{time(b.p95Ms)}</td></tr>)}</tbody>
      </table></div>
      <TaskCosts report={r}/>
      <div className="ops-table"><table>
        <caption>By account group</caption>
        <thead><tr><th>Group</th><th>Entries</th><th>Known USD</th><th>Unpriced</th></tr></thead>
        <tbody>{r.groups.map(b => <tr key={b.group}><th scope="row">{cohorts[b.group]}</th>
          <td>{number(b.events)}</td><td>{money(b.knownUsd)}</td><td>{number(b.unpriced)}</td></tr>)}</tbody>
      </table></div>
    </>}
    <p>Reported credits use an estimated dollar rate. Times show the upper bound of each latency range. Totals can differ from invoices.</p>
  </>;
}

const activities:Record<Mark,string> = {
  paired:"Recorded a pairing, including re-pairing", briefOpened:"Opened a full brief", parked:"Set a video aside",
  messageIn:"Texted Maya", messageDelivered:"Received a message", suggestion:"Received a proactive suggestion",
  paused:"Paused contact", stopped:"Opted out of contact", recovered:"Recovered a failed delivery",
  started:"Started or advanced a project", projectCreated:"Created a project",
  filmed:"Reached filming complete or later", markedFilmed:"First reported footage at the filmed step",
  editing:"Marked editing", ready:"Marked ready", sharedDraft:"Sent a video", editGuide:"Got an edit guide",
  posted:"Reported a post", linkedPost:"Also supplied a matching, verified post",
  inferredPost:"New post associated by Maya", check:"Asked for a search", weekly:"Requested weekly finds",
  match:"Had an opportunity match", open:"Opened an opportunity", save:"Saved an opportunity",
  pass:"Passed on an opportunity", draft:"Made a pitch draft", handoff:"Opened the mail handoff",
  sent:"Reported sending a pitch", replied:"Reported a response", outcome:"Recorded a decision",
};

function Pilot() {
  const client = useConvex();
  const [result,setResult] = useState<PilotReport | null>(null);
  const [waiting,setWaiting] = useState(false);
  const [error,setError] = useState("");
  const load = async () => {
    if (waiting) return;
    setWaiting(true);
    setError("");
    setResult(null);
    try {
      const next = await client.query(api.ops.pilot,{});
      if (next) setResult(next);
      else setError("Operator access is required.");
    } catch { setError("Couldn’t check feedback. Try again."); }
    finally { setWaiting(false); }
  };
  return <section aria-busy={waiting}>
    <h2>Creator pilot</h2>
    <p>Each volunteer appears in one group. Their first 24 hours begin at opt-in.
      Earlier activity is outside the study. Opening a Messages draft is unmeasured.</p>
    <div className="ops-buttons"><button onClick={() => void load()} disabled={waiting}>
      {waiting ? "Checking…" : "Check pilot progress"}</button></div>
    {error && <p role="alert">{error}</p>}
    {result && <>
      <p className="ops-notice">Study v{result.version} · {result.admitted ?? "—"} redeemed invitations · {result.volunteers ?? "—"} active volunteers.
        Small groups are hidden, including counts that could reveal them by subtraction. A dash means the count is withheld.</p>
      {result.groups && <p>{result.groups.immature} under 7 days · {result.groups.week} at 7–27 days · {result.groups.month} at 28–34 days.</p>}
      {result.usefulness && <p>Was the last suggestion useful? {result.usefulness.helpful} helpful · {result.usefulness.off} missed the mark · {result.usefulness.missing} unanswered.</p>}
      <p>Delivery receipts and feedback on the last suggestion cannot tell us whether or when a first reply helped.</p>
      {result.week && <PilotWindow report={result.week}/>}
      {result.month && <PilotWindow report={result.month}/>}
      {!result.week && !result.month && <p>No full window is large enough to display yet.</p>}
    </>}
  </section>;
}

function PilotWindow({report:r}:{report:NonNullable<PilotReport["week"]>}) {
  const f = r.feeling;
  const t = r.firstPost;
  const published = r.counts.posted;
  return <div>
    <h3>First {r.horizon} days · {r.participants} creators</h3>
    {r.onboarding && <OnboardingProgress data={r.onboarding} horizon={r.horizon} retention={r.retention}/>}
    <div className="ops-metrics">
      <div><span>Reported a post</span><strong>{published ?? "—"}</strong></div>
      <div><span>Work on multiple days</span><strong>{r.repeat ?? "—"}</strong></div>
      <div><span>Multiple posting days</span><strong>{r.repeatPost ?? "—"}</strong></div>
      <div><span>Joined unpaired, no pairing recorded</span><strong>{r.appOnly ?? "—"}</strong></div>
    </div>
    {f && <p>Of {published} who reported posting, {f.proud} were glad they made their first video,
      {" "}{f.unsure} were unsure, {f.no} said no and {f.missing} didn’t answer.</p>}
    {t && <p>First reported post · {t.firstDay} on the first day · {t.restOfWeek} later in week one
      {r.horizon > 7 && " · " + t.afterwards + " in weeks two through four"}.</p>}
    {r.draftThenPosted !== null && <p>{r.draftThenPosted} reported a post on or after a day they sent a video. These may be different videos.</p>}
    <details><summary>Activity in the first {r.horizon} days</summary>
      <p>Each person counts once per activity. A post Maya associates automatically is an inference.
        Opening a mail app cannot confirm sending.</p>
      <div className="ops-table"><table>
        <thead><tr><th>Activity</th><th>Creators out of {r.participants}</th></tr></thead>
        <tbody>{(Object.keys(activities) as Mark[]).map(key => <tr key={key}><th scope="row">{activities[key]}</th><td>{r.counts[key] ?? "—"}</td></tr>)}</tbody>
      </table></div>
    </details>
  </div>;
}
