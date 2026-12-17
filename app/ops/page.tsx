"use client";

import { useState } from "react";
import { UserButton, useAuth } from "@clerk/nextjs";
import { useAction, useConvexAuth, useQuery } from "convex/react";
import Link from "next/link";
import { api } from "@/convex/_generated/api";
import type { Report } from "@/convex/ops";
import type { Period } from "@/convex/core/opsReport";
import "./ops.css";

const periods = [["today", "Today"], ["yesterday", "Yesterday"], ["week", "Last 7 complete days"]] as const;
const money = (n:number) => new Intl.NumberFormat("en-US", {
  style:"currency", currency:"USD", maximumFractionDigits:n < 1 ? 6 : 2,
}).format(n);
const number = (n:number) => n.toLocaleString("en-US");
const time = (ms:number|"over"|null) => ms === null ? "—" : ms === "over" ? ">120s" : "≤" + (ms / 1000) + "s";
const budget = {unset:"Daily limit unset", reached:"At or over limit", watch:"At least 80% used",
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
      <p>Only aggregate results appear here. Each day begins at midnight UTC.</p>
      <Ledger key={sessionId}/>
      <section>
        <h2>Background work</h2>
        <p>{warnings.length ? warnings.map(b => b.vendor + (b.open ? " paused" : " " + b.verdict)).join(" · ") :
          status.breakers.length ? "No current vendor warnings." : "No vendor health checks recorded."}</p>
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
    <p className="ops-notice">{budget[r.budget]}{r.limitUsd !== null && " · " + money(r.limitUsd) + " for this period"}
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
