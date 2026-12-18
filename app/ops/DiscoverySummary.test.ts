import {createElement} from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {expect, it} from "vitest";
import {DiscoverySummary} from "./DiscoverySummary";

it("distinguishes cached reads from subscription lookups and never promises dollar savings",()=>{
  const counts = {cached:6,successful:17,upstream:11,subscriptions:32};
  const shown = renderToStaticMarkup(createElement(DiscoverySummary,{counts}));
  expect(shown).toContain("6 of 17 successful reads came from cache");
  expect(shown).toContain("32 subscription lookups with 11 fresh reads");
  expect(shown).not.toMatch(/\$|saved|creators|videos/);
  const hidden = renderToStaticMarkup(createElement(DiscoverySummary,{counts:null}));
  expect(hidden).toContain("too small to show");
  expect(hidden).not.toMatch(/\d|undefined|null/);
});
