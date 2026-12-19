import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { modules } from "../../../tests/_modules";
import { seedCreator } from "../../../tests/lib/creatorRow";
import { internal } from "../../_generated/api";
import type { ActionCtx } from "../../_generated/server";
import { resetDefaultClient } from "../../integrations/scrapeCreators/client";
import schema from "../../schema";
import { obviousWatch } from "../classify";
import { classifyInbound } from "../inbound";
import { datedPage, latestReply, latestRequest } from "../latestPost";
import { DEFAULT_BUDGET, runTool } from "../tools";

const who = "blue.kitchen";
const now = Date.UTC(2026, 9, 1, 17);
const latestURL = "https://www.tiktok.com/@blue.kitchen/video/1234567890123456789";
const post = { postId: "1234567890123456789", authorHandle: who, postedAt: now - 60_000,
  mediaType: "video", url: latestURL, caption: "bread in a tiny oven" };

describe("a direct question about another TikTok account", () => {
  it.each([
    "What’s @Blue.Kitchen’s latest post?", "What did @blue.kitchen post last?",
    "Send me @blue.kitchen's newest TikTok", "latest post from @blue.kitchen",
    "Can I see the most recent post by @blue.kitchen?", "what's this person's latest post?",
    "what's the latest TikTok @blue.kitchen posted?", "what did @blue.kitchen just upload?",
    "what was the last thing @blue.kitchen posted?", "Show me @blue.kitchen's latest TikTok video",
    "What’s their latest post?", "show me https://www.tiktok.com/@blue.kitchen's latest post",
  ])("resolves one named account or the last unambiguous reference in %s", text => {
    expect(latestRequest(text, "I found @blue.kitchen.\n" + latestURL)?.handle).toBe(who);
  });

  it("leaves unrelated questions, ambiguous references, post URLs and watch actions alone", () => {
    for (const text of ["what’s their latest post?", "why is @blue.kitchen growing?",
      "how many views on @blue.kitchen’s latest?", "latest post from @a and @b", "show me @blue.kitchen on Instagram",
      "watch @blue.kitchen", "stop watching @blue.kitchen", "what's their latest post? " + latestURL])
      expect(latestRequest(text, "@x and @y")).toBeNull();
    expect(obviousWatch("watch @blue.kitchen", {})).toMatchObject({ action: "add_admired" });
    expect(classifyInbound({ text: latestURL, kind: "inbound", handles: {} })).toMatchObject({ route: "link" });
  });

  it("keeps other send requests and comparisons on their existing routes", () => {
    const answer = latestReply(who, [post], now, "UTC", false);
    expect(latestRequest("could you send me the link please?", answer)?.resend).toBe(latestURL);
    for (const text of ["did it beat the one before?", "send me that one tomorrow", "send me a pitch",
      "send me that one idea", "send it to them", "send me two more"])
      expect(latestRequest(text, answer)).toBeNull();
    for (const body of [latestURL, "An idea\n" + latestURL, answer + "\n" + latestURL,
      answer.replace("tiktok.com", "tiktok.com.invalid"), answer.replace("/@" + who, "/@someoneelse")])
      expect(latestRequest("send me that one", body)).toBeNull();
  });

  it("won't infer recency from position, popularity, missing, future or tied dates", () => {
    const other = { ...post, postId: "321", url: null };
    for (const postedAt of [null, now + 1, 0])
      expect(latestReply(who, [{ ...post, postedAt }], now, "UTC", false)).toMatch(/couldn’t verify the dates/);
    expect(latestReply(who, [post, other], now, "UTC", false)).toMatch(/can’t confirm which came last/);
    expect(latestReply(who, [post, { ...other, postedAt: null }], now, "UTC", false)).toMatch(/can’t confirm which came last/);
  });

  it("rejects foreign authors, conflicting IDs, other hosts and restricted posts", () => {
    const items = [
      { ...post, authorHandle: "other" }, { ...post, url: latestURL + "9" }, { ...post, url: latestURL.replace(who, "other") },
      { ...post, url: latestURL.replace("tiktok.com", "tiktok.com.invalid") }, { ...post, visibility: "restricted" },
      { ...post, authorHandle: null, url: null }, { ...post, postId: "bad", url: null },
    ];
    expect(datedPage(who, items, now).rows).toEqual([]);
    expect(latestReply(who, items, now, "UTC", false)).not.toContain(post.caption);
  });

  it("can name an old photo post and distinguish a request for the latest video", () => {
    const video = { ...post, postedAt: now - 100 * 86_400_000 };
    const photo = { ...post, postId: "540", postedAt: now - 90 * 86_400_000, mediaType: "image", url: null, caption: "see https://unsafe.invalid" };
    const answer = latestReply(who, [video, photo], now, "UTC", false);
    expect(answer).toContain("https://www.tiktok.com/@blue.kitchen/photo/540");
    expect(answer).not.toContain("unsafe.invalid");
    expect(latestReply(who, [video, photo], now, "UTC", true)).toContain(latestURL);
  });

  it("quotes a long public caption as an excerpt", () => {
    const answer = latestReply(who, [{ ...post, caption: "tiny loaf ".repeat(18) }], now, "UTC", false);
    expect(answer).toMatch(/tiny loaf…”/);
    expect(answer.endsWith(latestURL)).toBe(true);
  });
});

describe("a first lookup through the actual reply and cache paths", () => {
  const requests: URL[] = [];
  let result: () => Response;
  beforeEach(() => {
    resetDefaultClient();
    vi.stubEnv("ENVIRONMENT_NAME", "local");
    vi.stubEnv("MODEL_FAKE", "1");
    vi.stubEnv("SCRAPE_FIXTURES", undefined);
    vi.stubEnv("SCRAPE_CREATORS_API_KEY", "test-only");
    vi.stubEnv("SCRAPE_CREATORS_BASE_URL", "https://fixture.invalid");
    vi.useFakeTimers({ now, toFake: ["Date"] });
    requests.length = 0;
    vi.stubGlobal("fetch", async (input: string) => {
      const url = new URL(input);
      requests.push(url);
      if (url.origin !== "https://fixture.invalid" || url.pathname !== "/v3/tiktok/profile/videos") throw Error("unexpected request");
      return result();
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    resetDefaultClient();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  async function setup() {
    const t = convexTest(schema, modules);
    const creatorId = await t.run(ctx => seedCreator(ctx, "pilot", {
      handles: {}, beta: { slot: 1, joinedAt: now, adultConfirmedAt: now }, plan: { status: "comped", tier: "partner", founding: false },
      channel: { paired: false, kind: "imessage" },
    }));
    const ask = async (body: string) => {
      const { messageId } = await t.mutation(internal.core.messages.recordInbound, { creatorId, surface: "imessage", body });
      await t.action(internal.agent.converse.run, { creatorId, messageId });
      return (await t.run(ctx => ctx.db.query("messages").collect())).filter(m => m.direction === "out").at(-1)?.body;
    };
    return { t, creatorId, ask };
  }

  const latest = { aweme_id: post.postId, author: { unique_id: who }, desc: post.caption, create_time: post.postedAt / 1000,
    share_url: latestURL + "?tracking=redact#fragment", statistics: { play_count: 12 } };

  it("resends only the verified link from Maya’s previous reply, without another read", async () => {
    result = () => Response.json({ aweme_list: [latest] });
    const { ask } = await setup();
    expect(await ask("What's @blue.kitchen's latest post?")).toContain(latestURL);
    vi.setSystemTime(now + 5000);
    expect(await ask("send me that one")).toBe(latestURL);
    expect(requests).toHaveLength(1);
  });

  it.each(["stale", "unverified", "unrelated"])("won't resend a %s link from chat history", async scenario => {
    const { t, creatorId, ask } = await setup();
    await t.mutation(internal.core.messages.send, { creatorId, surface: "imessage", kind: "reply", proactive: false,
      dedupeKey: scenario === "unrelated" ? "chat:one" : "profile:one",
      links: scenario === "unverified" ? undefined : [latestURL], body: latestReply(who, [post], now, "UTC", false) });
    vi.setSystemTime(now + (scenario === "stale" ? 3_600_000 : 5000));
    expect(await ask("send me that one")).toMatch(/^Which TikTok/);
    expect(requests).toHaveLength(0);
  });

  it("finds a fresh untracked creator, skips an older pin, strips tracking and reuses a public read", async () => {
    const pins = Array.from({ length: 13 }, (_, i) => ({ ...latest, is_top: 1, desc: "old pin",
      aweme_id: String(i + 40), share_url: latestURL.replace(post.postId, String(i + 40)), create_time: now - 86_400_000, statistics: { play_count: 50000 } }));
    result = () => Response.json({ aweme_list: [...pins, latest] });
    const { t, ask } = await setup();
    const answer = await ask("What’s @Blue.Kitchen’s latest post?");
    expect(answer).toContain(latestURL);
    expect(answer).toContain(post.caption);
    expect(answer).not.toMatch(/old pin|tracking|fragment|compare|watched|1970/i);
    vi.setSystemTime(now + 5000);
    expect(await ask("What did they post last?")).toContain(latestURL);
    const another = await t.run(ctx => seedCreator(ctx, "second"));
    const ctx = { runAction: t.action.bind(t) } as ActionCtx;
    const summary = await runTool(ctx, another, { name: "account_posts", args: { handle: "@" + who, why: "latest" } }, DEFAULT_BUDGET(), []);
    expect(summary.split("\n")[1]).toContain(latestURL);
    expect(summary).toContain("2026-10-01");
    expect(summary).not.toMatch(/1970|tracking|fragment/);
    expect(requests.map(r => r.searchParams.get("handle"))).toEqual([who]);
    expect(await t.run(ctx => ctx.db.query("trackedAccounts").collect())).toHaveLength(0);
  });

  it.each([ "private", "empty", "unavailable" ])("reports %s without leaking a caption or asserting privacy", async outcome => {
    result = () => outcome === "unavailable" ? new Response("not public", { status: 404 }) :
      Response.json({ aweme_list: outcome === "empty" ? [] : [
        { ...latest, author: { unique_id: who, secret: 1 } }, { ...latest, status: { private_status: 1 } },
      ] });
    const { t, ask } = await setup();
    const answer = await ask("send me @blue.kitchen’s latest video");
    expect(answer).toMatch(/couldn’t (verify|check)/i);
    expect(answer).not.toMatch(/private|tiny oven|1234567890123456789|404/i);
    expect(JSON.stringify(await t.run(ctx => ctx.db.query("readCache").collect()))).not.toContain(post.caption);
  });
});
