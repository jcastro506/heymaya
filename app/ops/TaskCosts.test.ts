import {createElement} from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {expect, it} from "vitest";
import {accumulator,compactCost} from "../../convex/core/opsReport";
import type {Doc} from "../../convex/_generated/dataModel";
import {TaskCosts} from "./TaskCosts";

function sample(owners=5) {
  const report = accumulator();
  for (let i=0; i<5; i++) {
    const add = (vendor:string,purpose:string,usd:number) => report.add([compactCost({
      vendor, kind:purpose + ":private@example.invalid", creatorId:"private-owner-" + i,
      cohort:"pilot", costUsd:usd, costSource:"vendor_reported", promptTokens:240,
      completionTokens:25, cachedTokens:60, mediaSeconds:vendor==="gemini" ? 15 : undefined,
    } as Doc<"costEvents">)]);
    add("openrouter","converse",.1);
    add("openrouter","converse_rewrite",.01);
    add("openrouter","converse_fallback",.01);
    add("openrouter","private@example.invalid",.001);
    add("gemini","watch_draft",.015);
    if (i<owners) add("openrouter","critic_fallback",.002);
  }
  return report;
}
const render = (report:ReturnType<ReturnType<typeof sample>["result"]>) =>
  renderToStaticMarkup(createElement(TaskCosts,{report}));

it("shows only fixed task names, costly tasks first, with retries, tokens and attempted seconds",()=>{
  const report=sample().result(true,15,1);
  const text=render(report);
  expect(text).toContain("Writing replies</th><td>$0.60</td><td>15</td><td>0</td><td>3,600</td><td>900</td><td>375</td><td>—");
  expect(text).toContain("Draft viewing</th><td>$0.075");
  expect(text).toContain("<td>75</td>");
  expect(text).toContain("Reply checks");
  expect(text).toContain("Other");
  expect(text.indexOf("Writing replies")).toBeLessThan(text.indexOf("Draft viewing"));
  expect(text).not.toMatch(/private|@|undefined/);
  expect(report.purposes.reduce((n,b)=>n+b.knownUsd,0)).toBeCloseTo(report.totals.knownUsd,10);
});

it("withholds the entire task view on a sparse intersection or an incomplete read",()=>{
  const small=sample(4).result(true,15,1);
  expect(small.breakdowns).toBe(true);
  for (const report of [small,sample().result(false,15,1)]) {
    const text=render(report);
    expect(text).toContain("hidden");
    expect(text).not.toMatch(/table|\d|\$|Writing|checks|viewing/i);
  }
});
