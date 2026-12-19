/**
 * Opt-in, signed inbound texts through the real router, tools, writer, critic
 * and message renderer. Only OpenRouter may leave this process. Both social
 * data and people are invented. The phone and every write are local.
 */
import { expect, it, vi } from "vitest";
import { internal, api } from "../../convex/_generated/api";
import { resetDefaultClient } from "../../convex/integrations/scrapeCreators/client";
import {
  newWorld,
  check,
  cleanup,
  FALL,
  DAY,
  HOUR,
  type World,
  type Account,
} from "./journeys/world";
import { drain } from "./conversation/rehearse";
import { situations } from "./situations";

const enabled = process.env.MAYA_QA_PAID === "approved-fictional-questions";
const endpoint = "https://openrouter.ai/api/v1/chat/completions";
const choices = new Set([
  "google/gemini-3.7-flash",
  "google/gemini-3.6-flash",
  "z-ai/glm-5.3-flash",
  "deepseek/deepseek-v4-flash",
  "openai/gpt-oss-120b",
]);
const tiktok = (handle: string, id: string) =>
  "https://www.tiktok.com/@" + handle + "/video/" + id;
type Situation = (typeof situations)[number];

async function seed(w: World, c: Account, story: Situation) {
  const now = Date.now();
  const potter = story.id === "glaze" || story.id === "lid";
  const shoes = story.id === "low" || story.id === "win";
  const handle = shoes ? "qa.shoes" : "qa.cups";
  const captions = shoes
    ? [
        "Polishing the cracked heels",
        "A boot brought back with one lace",
        "Mud on my white sneakers",
        "Suede brush test",
        "Replacing the heel",
        "Boot polish test",
      ]
    : story.id === "glaze"
      ? ["Cobalt fingerprints on the handle", "A thumbprint for every cup"]
      : ["The teapot lid that never fits", "Fitting the lid before the kiln"];
  await w.t.run(async (ctx) => {
    await ctx.db.patch(c.creatorId, {
      niche: story.subject,
      laneConfirmedAt: now - DAY,
      conversationalOnboardingAt: now - DAY,
      handles: potter || shoes ? { tiktok: handle } : {},
      creativePrefs: { camera: "hands", minutes: 10, updatedAt: now },
      notes: [
        {
          id: "old",
          text: "My aunt lives in Quartz Cove and owns a neon caravan.",
          kind: "life",
          at: now - DAY,
          tombstonedAt: now - HOUR,
        },
      ],
      dossier:
        potter || shoes || story.id === "trends"
          ? { keywords: [shoes ? "shoes" : "pottery"] }
          : undefined,
    });
    if (potter || shoes)
      for (const [i, caption] of captions.entries()) {
        const postId = String(810010 + i),
          views = [207, 14000, 1040, 1120, 970, 1190][i];
        await ctx.db.insert("ownPosts", {
          creatorId: c.creatorId,
          postId,
          url: tiktok(handle, postId),
          platform: "tiktok",
          createTime: now - (i + 1) * 3 * DAY,
          contentType: "video",
          durationSec: 10 + i,
          caption,
          hashtags: [],
          metrics: {
            views,
            likes: Math.floor(views / 10),
            comments: 4,
            shares: 3,
          },
          metricsAsOf: now - 10 * 60_000,
          source: "scrape",
        });
      }
    if (story.id === "trends" || story.id === "missing") {
      const picks = [];
      for (const stale of [true, false]) {
        if (!stale && story.id === "missing") continue;
        const at = stale ? now - 17 * DAY : now - HOUR;
        const example = stale ? "888001" : "888002";
        const trendId = await ctx.db.insert("trends", {
          clipId: example,
          title: stale ? "Yesterday's siren" : "The lid switch",
          status: "live",
          niche: ["pottery"],
          sources: ["search"],
          accounts: ["qa.clay", "qa.mugs"],
          uses: [
            { at: at - DAY, n: 1000 },
            { at, n: 1400 },
          ],
          topAgeDays: 2,
          examples: [
            {
              url: tiktok("qa.clay", example),
              handle: "qa.clay",
              views: 5100,
              postedAt: at - DAY,
            },
          ],
          recipe: {
            kind: "other",
            what: "hide the cup behind a lid, lower it to reveal the glaze",
            beats: ["cover the cup", "lift the lid on the beat"],
            onScreenText: "Wait for the glaze",
            difficulty: "easy",
            solo: true,
          },
          watchedAt: at,
          checkedAt: at,
          firstSeenAt: at - DAY,
          lastSeenAt: at,
        });
        picks.push({
          trendId,
          verdict: "hop_on" as const,
          at,
          why: "Fits the reveal in a pottery demo",
          hook: "Cover your clay mug with a lid then reveal the glaze.",
        });
      }
      await ctx.db.patch(c.creatorId, { trendPicks: picks });
    }
  });
}

function publicFixture(u: URL) {
  const handle = u.searchParams.get("handle");
  if (u.pathname === "/v3/tiktok/profile/videos") {
    const rows =
      handle === "blue.kitchen"
        ? ([
            ["123010", 21 * DAY, "Old pin with a million views", 1_000_000],
            ["123011", 6 * HOUR, "Pouring the first cup", 930],
            ["123012", 2 * HOUR, "Miso butter in one pan", 1420],
          ] as const)
        : [];
    return Response.json({
      success: true,
      credits_charged: 1,
      aweme_list: rows.map(([aweme_id, age, desc, play_count]) => ({
        aweme_id,
        author: { unique_id: "blue.kitchen" },
        desc,
        create_time: Math.floor((Date.now() - age) / 1000),
        share_url: tiktok("blue.kitchen", aweme_id),
        statistics: { play_count },
      })),
    });
  }
  return Response.json({ success: false }, { status: 404 });
}

async function state(w: World, c: Account) {
  return w.t.run(async (ctx) => {
    const owner = await ctx.db.get(c.creatorId);
    const ideas = await ctx.db.query("ideas").collect();
    const watches = await ctx.db.query("trackedAccounts").collect();
    return {
      ideas: ideas.map((i) => ({
        stage: i.project?.stage,
        saved: !!i.savedAt,
      })),
      watching: watches
        .filter((w) => w.status === "active")
        .map((w) => w.handle),
      quiet: owner?.quietHours,
      pace: owner?.attentionPace,
      paused: !!owner?.messagingPausedAt,
      stopped: !!owner?.channel.optedOutAt,
      bookings: (await ctx.db.query("calendarBlocks").collect()).length,
      notes: owner?.notes.filter((n) => !n.tombstonedAt).map((n) => n.text),
    };
  });
}

async function simulate(story: Situation, native: typeof fetch, token: string) {
  const w = newWorld(FALL, 400 + situations.indexOf(story));
  const pending = new Set<Promise<void>>();
  let requests = 0,
    usd = 0,
    unknown = 0;
  const reads: string[] = [],
    tools: string[] = [],
    texts: string[] = [];
  const now = () => vi.getRealSystemTime();
  try {
    await w.t.mutation(internal.onboarding.beta.configure, { mode: "open" });
    const c = await w.create(1);
    await w.admit(c);
    await c.app.mutation(api.onboarding.starter.create, {
      format: "routine",
      camera: "hands",
      subject: story.subject,
      minutes: 10,
    });
    await w.pairByText(c);
    await w.settle();
    vi.setSystemTime(FALL + DAY);
    await seed(w, c, story);
    const local = globalThis.fetch;
    resetDefaultClient();
    vi.stubEnv("MODEL_FAKE", undefined);
    vi.stubEnv("SCRAPE_FIXTURES", undefined);
    vi.stubEnv("GOOGLE_API_KEY", undefined);
    vi.stubEnv("SCRAPE_CREATORS_API_KEY", "fictional");
    vi.stubEnv("SCRAPE_CREATORS_BASE_URL", "https://research.invalid");
    vi.stubEnv("PART_GAP_SCALE", "1");
    vi.stubEnv("BURST_SETTLE_SCALE", "1");
    const gateway = async (init: RequestInit) => {
      check(
        init.method === "POST" &&
          typeof init.body === "string" &&
          init.body.length < 165000,
        "unexpected payload",
      );
      const b = JSON.parse(init.body);
      check(
        choices.has(b.model) &&
          b.max_tokens <= 6200 &&
          b.provider?.zdr === true &&
          b.provider?.data_collection === "deny" &&
          !/data:.*;base64|Bearer\s|sk-or-v1-/i.test(init.body),
        "unexpected model or payload",
      );
      check(
        ++requests <= 32 && usd < 0.38 && unknown < 3,
        "story allowance exceeded",
      );
      const result = await native(endpoint, {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(48000),
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + token,
        },
        body: init.body,
      });
      const raw = await result.text();
      if (result.ok) {
        const d = JSON.parse(raw);
        if (typeof d.usage?.cost === "number") usd += d.usage.cost;
        else unknown++;
        for (const call of d.choices?.[0]?.message?.tool_calls ?? [])
          tools.push(String(call.function?.name));
      } else unknown++;
      return new Response(raw, { status: result.status });
    };
    vi.stubGlobal(
      "fetch",
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(
          input instanceof Request ? input.url : String(input),
        );
        if (url.href === endpoint && init) {
          const call = gateway(init);
          const work = call.then(
            () => {},
            () => {},
          );
          pending.add(work);
          try {
            return await call;
          } finally {
            pending.delete(work);
          }
        }
        if (url.origin === "https://research.invalid") {
          reads.push(url.pathname);
          return publicFixture(url);
        }
        if (url.href === "https://phone.invalid/v3/messages") {
          const { message } = JSON.parse(String(init?.body));
          const before = w.accepted.size;
          const r = await local(input, init);
          if (w.accepted.size > before)
            for (const part of message.parts) texts.push(part.value);
          return r;
        }
        return local(input, init);
      },
    );
    for (const [i, text] of story.turns.entries()) {
      const from = {
        calls: requests,
        usd,
        reads: reads.length,
        tools: tools.length,
        texts: texts.length,
        at: now(),
      };
      vi.setSystemTime(Date.now() + 63_000);
      expect(await w.incoming(c, "qa-" + story.id + "-" + i, text)).toBe(200);
      await drain(w, () =>
        pending.size ? Promise.all([...pending]).then(() => {}) : undefined,
      );
      console.log(
        "ANSWER",
        JSON.stringify({
          id: story.id,
          i,
          text,
          answer: texts.slice(from.texts),
          tools: tools.slice(from.tools),
          reads: reads.slice(from.reads),
          state: await state(w, c),
          calls: requests - from.calls,
          cost: usd - from.usd,
          ms: now() - from.at,
          unpriced: unknown,
        }),
      );
    }
    const { queue } = await w.audit();
    expect(
      queue.filter((j) => j.status !== "succeeded").map((j) => j.status),
    ).toEqual([]);
    expect(w.blocked).toHaveLength(0);
  } finally {
    resetDefaultClient();
    cleanup();
  }
}

it.skipIf(!enabled)(
  "rehearses selected fictional threads through the complete text path",
  async () => {
    const token = process.env.MAYA_QA_ONE_RUN_TOKEN;
    delete process.env.MAYA_QA_ONE_RUN_TOKEN;
    const ids = process.env.MAYA_QA_IDS?.split(",") ?? [];
    check(
      token &&
        ids.length > 0 &&
        ids.length <= 4 &&
        new Set(ids).size === ids.length,
      "missing reviewed subset or credential",
    );
    const selected = situations.filter((s) => ids.includes(s.id));
    expect(selected).toHaveLength(ids.length);
    const native = globalThis.fetch.bind(globalThis);
    for (const story of selected) await simulate(story, native, token);
  },
  900000,
);
