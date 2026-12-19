/**
 * Optional rehearsal. Three public pages and two bounded classification calls.
 * No personal creator data, phone credentials, inbox, account sync or delivery.
 * Use MAYA_QA_PAID=reviewed-choices and a temporary MAYA_QA_ONE_RUN_TOKEN.
 */
import { convexTest } from "convex-test";
import { afterEach, expect, it, vi } from "vitest";
import { api, internal } from "../../convex/_generated/api";
import { changeProject } from "../../convex/core/projects";
import { budgetFor } from "../../convex/core/llm";
import {
  CHOOSER,
  choose,
  type Options,
} from "../../convex/partnerships/choice";
import { DAY, PROGRAMS } from "../../convex/partnerships/programs";
import schema from "../../convex/schema";
import { modules } from "../_modules";
import { seedCreator } from "../lib/creatorRow";

const enabled = process.env.MAYA_QA_PAID === "reviewed-choices";
const gateway = "https://openrouter.ai/api/v1/chat/completions";
const pages = new Set([
  "https://nudicoffee.com/pages/partnerships",
  "https://www.suncorefoods.com/pages/collaborations",
  "https://support.soona.co/welcome-to-soona-ugc-creator-guide",
]);
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it.skipIf(!enabled)(
  "compares a fee-based application and a matching inquiry, then reuses a private decision",
  async () => {
    const key = process.env.MAYA_QA_ONE_RUN_TOKEN;
    delete process.env.MAYA_QA_ONE_RUN_TOKEN;
    if (!key) throw Error("Missing temporary token");
    vi.stubEnv("MODEL_FAKE", undefined);
    vi.stubEnv("PARTNERSHIP_TOPIC_SEARCH_ENABLED", "false");
    vi.stubEnv("PARTNERSHIP_EMAIL_SEND_ENABLED", "false");
    vi.stubEnv("OPENROUTER_API_KEY", "local-only");
    const get = globalThis.fetch;
    const seen = new Set<string>();
    const paid: Array<{
      routes: string[];
      choice: string | null | undefined;
      usd: number | null;
    }> = [];
    const applications = new Set(
      PROGRAMS.filter((p) => p.route === "application").map((p) => p.url),
    );
    let blocked = 0,
      calls = 0;
    const deny = (): never => {
      blocked++;
      throw Error("unexpected request");
    };
    vi.stubGlobal("fetch", async (url: unknown, init?: RequestInit) => {
      if (typeof url !== "string" || !init?.signal) return deny();
      if (
        url === gateway &&
        init.method === "POST" &&
        typeof init.body === "string"
      ) {
        const b = JSON.parse(init.body);
        if (
          ++calls > 2 ||
          b.model !== "z-ai/glm-5.3-flash" ||
          b.provider?.zdr !== true ||
          b.provider?.data_collection !== "deny" ||
          b.max_tokens !== budgetFor(b.model, 260) || b.max_tokens > 3260 ||
          b.tools ||
          b.messages?.length !== 2 ||
          b.messages[0].content !== CHOOSER ||
          b.messages[1].role !== "user" ||
          /unicorn|fictional|@|https?:|Bearer |sk-or-|base64/i.test(init.body)
        )
          return deny();
        const options = JSON.parse(b.messages[1].content) as Options;
        const routes = options.items.map((i) => i.route);
        if (
          routes.length !== 2 ||
          !routes.includes("soona") ||
          !routes.includes(paid.length ? "suncore" : "nudi")
        )
          return deny();
        const res = await get(gateway, {
          method: "POST",
          redirect: "error",
          signal: init.signal,
          headers: {
            "Content-Type": "application/json",
            Authorization: "Bearer " + key,
          },
          body: init.body,
        });
        const data = await res.clone().json();
        const choice = choose(
          data.choices?.[0]?.message?.content ?? "",
          options,
        );
        paid.push({ routes, choice, usd: data.usage?.cost ?? null });
        return res;
      }
      if (
        init.redirect !== "error" ||
        Object.keys(init).some((k) => !["redirect", "signal"].includes(k))
      )
        return deny();
      if (!pages.has(url))
        return applications.has(url)
          ? new Response(null, { status: 503 })
          : deny();
      if (seen.has(url)) return deny();
      seen.add(url);
      return get(url, {
        credentials: "omit",
        redirect: "error",
        signal: init.signal,
      });
    });
    const t = convexTest({ schema, modules, transactionLimits: true });
    for (const [i, sample] of [
      "Unicorn espresso pour",
      "Unicorn frosting recipe",
    ].entries()) {
      const now = Date.now(),
        name = "fictional" + i;
      const owner = await t.run((ctx) =>
        seedCreator(ctx, name, {
          beta: {
            slot: i + 1,
            joinedAt: now - DAY,
            adultConfirmedAt: now - DAY,
          },
          plan: { status: "comped", tier: "partner", founding: false },
          creativePrefs: { camera: "hands", minutes: 10, updatedAt: now },
          niche: "Kitchen tutorials",
          laneConfirmedAt: now,
        }),
      );
      const project = await t.run(async (ctx) =>
        changeProject(
          ctx,
          (await ctx.db.get(owner))!,
          { title: sample, stage: "ready" },
          "chat",
        ),
      );
      expect(project.ok).toBe(true);
      const app = t.withIdentity({ subject: "u_" + name });
      async function view() {
        const current = await app.query(api.ui.opportunities, {});
        if (!current || !("pilot" in current) || !current.pilot)
          throw Error("Missing pilot view");
        return current.pilot;
      }
      async function check() {
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
        const action = await app.mutation(
          api.partnerships.opportunities.update,
          {
            op: "checkV2",
            topic: "food",
            owner,
            revision: (await view()).revision,
          },
        );
        expect(action.ok).toBe(true);
        vi.advanceTimersByTime(1);
        vi.useRealTimers();
        await t.finishInProgressScheduledFunctions();
        return (await view()).cards;
      }
      const cards = await check();
      console.log(
        "RANK",
        JSON.stringify({
          checks: seen.size,
          calls,
          blocked,
          decision: paid[i],
          cards: cards.map((x) => x.key),
        }),
      );
      expect(blocked).toBe(0);
      expect(paid[i]?.choice).not.toBeUndefined();
      expect(cards[0]?.key ?? null).toBe(paid[i].choice);
      const again = await check();
      expect(again.map((x) => x.key)).toEqual(cards.map((x) => x.key));
      expect(calls).toBe(i + 1);
      expect(blocked).toBe(0);
      const match = again.find((x) => x.route === "inquiry");
      if (match) {
        const ask = await t.mutation(internal.core.messages.recordInbound, {
          creatorId: owner,
          surface: "imessage",
          body: "Draft a pitch to " + match.brand,
        });
        const result = await t.mutation(
          internal.partnerships.opportunities.fromMessage,
          {
            creatorId: owner,
            messageId: ask.messageId,
            burst: [ask.messageId],
          },
        );
        expect(result?.reply.draft?.email).toBe(
          i ? "connect@suncorefoods.com" : "contact@nudicoffee.com",
        );
        expect(result?.reply.draft?.body).not.toContain("Unicorn");
        expect((await view()).history).toHaveLength(0);
      }
    }
    expect(seen.size).toBe(3);
    expect(paid).toHaveLength(2);
    await t.run(async (ctx) => {
      for (const name of [
        "jobs",
        "partnershipDrafts",
        "partnershipMailboxes",
        "partnershipEvents",
      ] as const)
        expect(await ctx.db.query(name).first()).toBeNull();
    });
  },
);
