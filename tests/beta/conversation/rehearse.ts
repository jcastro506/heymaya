/** Signed Linq input, production router, workers, database, rendering and captured transport.
 * Capture actual accepted parts before any interpretation. Never reconstruct bubbles from DB rows.
 */
import { vi } from "vitest";
import { setImmediate as giveWorkerTime, setTimeout as letModulesLoad } from "node:timers/promises";
import { api, internal } from "../../../convex/_generated/api";
import * as llm from "../../../convex/core/llm";
import type { OpenRouterMessage, OpenRouterResult } from "../../../convex/integrations/openrouter/client";
import { check, cleanup, DAY, FALL, fixtureHost, newWorld, type World } from "../journeys/world";
import { seedFor, type Story } from "./cases";
import { fixture } from "./fixtures";

export type Writer = (model: string, input: OpenRouterMessage[]) => Promise<OpenRouterResult>;
export type Delivery = {
  text: string;
  accepted: boolean;
  virtualMs: number;
  wallMs: number;
  override: boolean;
  attempt: number;
};
export type TurnTrace = {
  inputs: string[];
  voice: boolean;
  requests: Delivery[];
  modelCalls: { role: string; ms: number; source: "test" | "writer" | "tool-fixture" }[];
  inboundRows: number;
  outboundRows: number;
  deliveredRows: number;
  signedEvents: number;
  typing: number;
  contactCards: number;
  projectStage?: string;
  elapsedMs: number;
  ingestionMs: number;
};
export type Thread = {
  id: string;
  seed: number;
  subject: string;
  welcome: Delivery[];
  turns: TurnTrace[];
  audit: { accepted: number; attempts: number; signed: number; replayed: number; typing: number; contactCards: number };
};

const wall = () => vi.getRealSystemTime();
const writerPurposes = new Set(["converse", "converse_rewrite", "converse_fallback", "converse_final"]);
function emptyTurn(): TurnTrace {
  return {
    inputs: [],
    voice: false,
    requests: [],
    modelCalls: [],
    inboundRows: 0,
    outboundRows: 0,
    deliveredRows: 0,
    signedEvents: 0,
    typing: 0,
    contactCards: 0,
    elapsedMs: 0,
    ingestionMs: 0,
  };
}

// A real network wait must not be mistaken for a multi-hour virtual sleep or a hung worker.
// Run timers in small steps only during active local actions. Node's immediate is independent
// of the synthetic clock. The regular journey drain and audit still check pending work at the end.
export async function drain(w: World, pending: () => Promise<void> | undefined) {
  for (let step = 0; vi.getTimerCount(); step++) {
    check(step < 500, "unbounded scheduled work");
    vi.advanceTimersToNextTimer();
    let busy = true;
    const work = w.t.finishInProgressScheduledFunctions().then(() => {
      busy = false;
    });
    for (let i = 0; busy; i++) {
      check(i < 120_000, "action did not settle");
      if (i % 64 === 0) await letModulesLoad(1);
      else await giveWorkerTime();
      const gate = pending();
      if (gate) await gate;
      if (busy && vi.getTimerCount()) vi.advanceTimersByTime(20);
    }
    await work;
  }
  await w.settle();
}

export type TransportTotals = ReturnType<World["counters"]>;
export async function rehearse(
  story: Story,
  writer?: Writer,
  offline?: string[],
  onCapture?: (t: TransportTotals) => void,
): Promise<Thread> {
  const seed = seedFor(story.id);
  const w = newWorld(FALL, seed);
  try {
    let frame = emptyTurn();
    let virtualStart = Date.now(),
      wallStart = wall();
    const attempts = new Map<string, number>();
    const transport = globalThis.fetch;
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      if (url.href !== "https://phone.invalid/v3/messages") return transport(input, init);
      const { message, override_optout } = JSON.parse(String(init?.body));
      const key = message.idempotency_key;
      const part = message.parts[0];
      check(part.type === "text" && typeof part.value === "string", "unexpected non-text delivery");
      const attempt = (attempts.get(key) ?? 0) + 1;
      attempts.set(key, attempt);
      const before = w.accepted.has(key);
      const captured: Delivery = {
        text: part.value,
        accepted: false,
        attempt,
        virtualMs: Date.now() - virtualStart,
        wallMs: wall() - wallStart,
        override: override_optout === true,
      };
      frame.requests.push(captured);
      try {
        return await transport(input, init);
      } finally {
        // First acceptance counts even when a lost HTTP response causes a retry.
        captured.accepted = !before && w.accepted.has(key);
      }
    });

    await w.t.mutation(internal.onboarding.beta.configure, { mode: "open" });
    const c = await w.create(1);
    await w.admit(c);
    const brief = await c.app.mutation(api.onboarding.starter.create, {
      format: "routine",
      camera: "hands",
      subject: story.subject,
      minutes: 10,
    });
    check(brief.ideaId, "missing initial project");
    await w.pairByText(c);
    await w.settle();
    const welcome = frame.requests;
    const progress = await c.app.query(api.onboarding.start.progress, {});
    check(progress?.beta && progress.paired && progress.starter, "pilot pairing incomplete");
    check(
      welcome.some((part) => part.accepted),
      "welcome never arrived",
    );
    vi.setSystemTime(FALL + DAY);
    // Exercise the production burst settle and inter-part delays under the simulated clock.
    vi.stubEnv("PART_GAP_SCALE", "1");
    vi.stubEnv("BURST_SETTLE_SCALE", "1");
    const model = llm.callModel;
    let index = 0;
    let interrupted = false;
    let network: Promise<void> | undefined;
    let providerError = false;
    const turns: TurnTrace[] = [];
    vi.spyOn(llm, "callModel").mockImplementation(async (ctx, input) => {
      const role = input.purpose;
      const stamp: TurnTrace["modelCalls"][number] = { role, ms: 0, source: "test" };
      frame.modelCalls.push(stamp);
      const begin = wall();
      try {
        if (!writerPurposes.has(role)) return await model(ctx, input);
        check(input.creatorId === c.creatorId, "writer target mismatch");
        const turn = story.turns[index];
        if (writer) {
          check(!turn.project && !turn.interrupt, "scripted intervention not offered to paid writer");
          stamp.source = "writer";
          // Only this production prompt can enter the optional writer. No key in the model spy.
          const call = writer(input.model, input.messages);
          network = call.then(
            () => {},
            () => {},
          );
          try {
            const answer = await call;
            if (!answer.ok) providerError = true;
            return answer;
          } catch {
            providerError = true;
            return { ok: false, reason: "bounded model request failed" };
          } finally {
            network = undefined;
          }
        }
        const output = offline?.[index] || fixture(story.id, index, interrupted);
        if (turn.project && !input.messages.some((m) => m.role === "tool")) {
          stamp.source = "tool-fixture";
          return {
            ok: true,
            content: "",
            toolCalls: [
              {
                id: "change-stage",
                name: "project_update",
                arguments: JSON.stringify({ ideaId: brief.ideaId, stage: turn.project }),
              },
            ],
          };
        }
        if (turn.interrupt && !interrupted) {
          // A second signed inbound arrives while the first draft is still being generated.
          interrupted = true;
          frame.inputs.push(turn.interrupt);
          vi.setSystemTime(Date.now() + 500);
          check((await w.incoming(c, "revision-" + index, turn.interrupt)) === 200, "revision refused");
        }
        return { ok: true, content: output };
      } finally {
        stamp.ms = wall() - begin;
      }
    });

    for (index = 0; index < story.turns.length; index++) {
      const turn = story.turns[index];
      interrupted = false;
      frame = emptyTurn();
      turns.push(frame);
      frame.inputs = typeof turn.input === "string" ? [turn.input] : [...turn.input];
      frame.voice = !!turn.voice;
      const before = w.counters();
      const existing = new Set((await w.history(c)).map((row) => row._id));
      vi.setSystemTime(Date.now() + 63_000);
      virtualStart = Date.now();
      wallStart = wall();
      if (turn.failure) w.failures.set(c.phone, turn.failure);
      if (turn.voice) {
        // A synthetic attachment and a fixed transcript exercise the voice-note path.
        // No audio ever leaves the process. Speech recognition quality is outside this test.
        w.media.set(
          "/voice",
          async () => new Response(new Uint8Array(512), { headers: { "content-type": "audio/ogg" } }),
        );
        w.setWatch(() =>
          Response.json({
            candidates: [{ content: { parts: [{ text: frame.inputs[0] }] } }],
            usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 15 },
          }),
        );
      }
      for (const [i, text] of frame.inputs.entries()) {
        if (i) vi.setSystemTime(Date.now() + 450);
        const post = () =>
          w.incoming(
            c,
            "qa-" + index + "-" + i,
            turn.voice ? "" : text,
            turn.voice
              ? {
                  parts: [{ type: "media", url: fixtureHost + "/voice", mime_type: "audio/ogg", size_bytes: 512 }],
                }
              : {},
          );
        check((await post()) === 200, "signed inbound rejected");
        if (turn.duplicate) check((await post()) === 200, "duplicate event rejected");
      }
      frame.ingestionMs = wall() - wallStart;
      await drain(w, () => network);
      frame.elapsedMs = wall() - wallStart;
      const after = w.counters();
      frame.signedEvents = after.signed - before.signed;
      frame.typing = after.typing - before.typing;
      frame.contactCards = after.contactCards - before.contactCards;
      const rows = (await w.history(c)).filter((row) => !existing.has(row._id));
      const inbound = rows.filter((row) => row.direction === "in");
      const outbound = rows.filter((row) => row.direction === "out");
      frame.inboundRows = inbound.length;
      frame.outboundRows = outbound.length;
      frame.deliveredRows = outbound.filter((row) => row.deliveredAt !== undefined).length;
      frame.projectStage = (await c.app.query(api.ui.idea, { id: brief.ideaId }))?.project?.stage;
      check(frame.requests.length === after.attempts - before.attempts, "uncaptured send attempt");
      check(
        frame.requests.filter((x) => x.accepted).length === after.acceptedParts - before.acceptedParts,
        "uncaptured receipt",
      );
      check(
        frame.inboundRows === (turn.focus === "stopped" ? 0 : frame.inputs.length),
        "lost or duplicated inbound row: " + story.id + "/" + turn.focus,
      );
      if (turn.voice)
        check(
          inbound.some((m) => m.body.includes(frame.inputs[0])),
          "transcription never reached the answer path",
        );
      if (turn.interrupt) check(interrupted, "writer delay was never exercised");
      if (turn.project) check(frame.projectStage === turn.project, "missing project update in the app");
      check(!providerError, "model unavailable or spending guard stopped the run");
    }
    const { queue } = await w.audit();
    check(
      queue.every((j) => j.status === "succeeded"),
      "unfinished queue job",
    );
    const count = w.counters();
    const all = [welcome, ...turns.map((x) => x.requests)].flat();
    check(
      all.length === count.attempts && all.filter((x) => x.accepted).length === count.acceptedParts,
      "transport count mismatch",
    );
    return {
      id: story.id,
      seed,
      subject: story.subject,
      welcome,
      turns,
      audit: {
        accepted: count.acceptedParts,
        attempts: count.attempts,
        signed: count.signed,
        replayed: count.providerReplays,
        typing: count.typing,
        contactCards: count.contactCards,
      },
    };
  } finally {
    const totals = w.counters();
    cleanup();
    onCapture?.(totals);
  }
}
