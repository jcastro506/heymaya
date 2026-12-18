import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import {convexTest} from "convex-test";
import {modules} from "../../../tests/_modules";
import {seedCreator} from "../../../tests/lib/creatorRow";
import {internal} from "../../_generated/api";
import schema from "../../schema";
import {resetDefaultClient} from "../../integrations/scrapeCreators/client";

beforeEach(() => {
  resetDefaultClient();
  vi.stubEnv("ENVIRONMENT_NAME", "local");
  vi.stubEnv("SCRAPE_CREATORS_API_KEY", "local-only");
  vi.stubEnv("SCRAPE_CREATORS_BASE_URL", "https://fixture.invalid");
  vi.stubEnv("SCRAPE_FIXTURES", undefined);
});
afterEach(() => {
  resetDefaultClient();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("ScrapeCreators receipts", () => {
  it("captures per-claim charges even when detail normalization removes the envelope", async () => {
    const t = convexTest(schema, modules);
    const owners = await t.run(async ctx => [
      await seedCreator(ctx, "one"), await seedCreator(ctx, "two"), await seedCreator(ctx, "three"),
    ]);
    const requests: URL[] = [];
    const values = [0, 4, undefined];
    vi.stubGlobal("fetch", async (input: string) => {
      const url = new URL(input);
      requests.push(url);
      const id = url.searchParams.get("url")!.split("/").at(-1)!;
      const i = Number(id) - 12345;
      return Response.json({credits_charged: values[i], credits_remaining: 1234567,
        aweme_detail: {aweme_id: id, desc: "Demo", author: {unique_id: "example"}, credits_charged: 8888}});
    });
    const info = (i: number, j = i) => t.action(internal.reads.read.read, {
      creatorId: owners[j], kind: "post.info", params: {
        platform: "tiktok", url: "https://www.tiktok.com/@example/video/" + (12345 + i),
      },
    });
    const results = await Promise.all(owners.map((_, i) => info(i)));
    expect(results.map(r => r.cached)).toEqual([false, false, false]);
    expect((await info(1, 2)).cached).toBe(true);
    expect(requests).toHaveLength(3);
    for (const req of requests) {
      expect(req.pathname).toBe("/v2/tiktok/video");
      expect(Array.from(req.searchParams.keys())).toEqual(["url"]);
    }
    const rows = await t.run(ctx => ctx.db.query("costEvents").collect());
    expect(rows).toHaveLength(3);
    for (const [i, units] of [0, 4, 1].entries()) {
      const row = rows.find(r => r.creatorId === owners[i]);
      expect(row).toMatchObject({unit: "credits", units, succeeded: true,
        costSource: i === 2 ? "endpoint_table" : "vendor_reported"});
      expect(row?.costUsd).toBeCloseTo(units * .00188, 8);
    }
    expect(JSON.stringify(results)).not.toContain("credits_");
    expect(JSON.stringify(rows)).not.toContain("example");
  });

  it.each([-1, "5", 1.5, null])("treats malformed credit value %j as an estimate", async value => {
    const t = convexTest(schema, modules);
    vi.stubGlobal("fetch", async () => Response.json({credits_charged: value, aweme_detail: {aweme_id: "12345"}}));
    await t.action(internal.reads.read.read, {kind: "post.info", params: {platform: "tiktok", url: "https://www.tiktok.com/@example/video/12345"}});
    const rows = await t.run(ctx => ctx.db.query("costEvents").collect());
    expect(rows).toMatchObject([{costSource: "endpoint_table", units: 1}]);
  });
});
