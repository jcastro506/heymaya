import {createElement} from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {expect, it} from "vitest";
import {OnboardingProgress} from "./OnboardingProgress";

it("keeps withheld timing separate from measured zeroes and limits columns to the observation window",()=>{
  const data = {
    entry:{alreadyPaired:5,unpaired:15},
    pairing:{observed:5,noEvidence:10,timing:null},
    projectCreated:{observed:10,noEvidence:10,timing:{firstDay:10,restOfWeek:0,afterwards:0}},
    markedFilmed:null,
  };
  const week = renderToStaticMarkup(createElement(OnboardingProgress,{data,horizon:7}));
  expect(week).toContain("5 were already paired and 15 were unpaired");
  expect(week).toContain("<td>5</td><td>10</td><td>—</td><td>—</td>");
  expect(week).toContain("<td>10</td><td>10</td><td>10</td><td>0</td>");
  expect(week).toContain("Marked filmed</th><td>—</td>");
  expect(week).not.toContain("Days 8–28");
  const month = renderToStaticMarkup(createElement(OnboardingProgress,{data,horizon:28}));
  expect(month).toContain("Days 8–28");
  expect(month).toContain("Earlier study records");
});

it("renders withheld groups without claiming a draft, a useful reply or a phone action",()=>{
  const data = {entry:null,pairing:null,projectCreated:null,markedFilmed:null};
  const html = renderToStaticMarkup(createElement(OnboardingProgress,{data,horizon:7}));
  expect(html).toContain("Pairing status at opt-in is withheld");
  expect(html).not.toMatch(/<td>0<|undefined|null|helpful|opened|success/i);
});

it("shows week four returns with the original active denominator only for the full window",()=>{
  const data = {entry:null,pairing:null,projectCreated:null,markedFilmed:null};
  const retention = {firstWeek:15,returned:8};
  const render = (horizon:7|28, value:typeof retention|null) =>
    renderToStaticMarkup(createElement(OnboardingProgress,{data,horizon,retention:value}));
  expect(render(7,retention)).not.toContain("Week four");
  expect(render(28,retention)).toContain("8 of 15 creators who worked on a video in days 1–7 did so again in days 22–28");
  const withheld = render(28,null);
  expect(withheld).toContain("return counts are withheld");
  expect(withheld).not.toMatch(/0 of|undefined|null/);
});
