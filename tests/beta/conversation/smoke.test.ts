import { expect, it } from "vitest";
import { core } from "./cases";
import { aggregate } from "./metrics";
import { rehearse } from "./rehearse";

const selected = ["burst", "voice", "opt-out", "park", "interrupt", "lost-receipt", "boundary"].map((id) =>
  core.find((story) => story.id === id)!,
);

// No artifacts, API keys, environment switches or paid entry point in the default suite.
it.each(selected)(
  "rehearses the signed $id thread without outside delivery",
  async (story) => {
    const result = await rehearse(story);
    const report = aggregate([story], [result]);
    expect(report.criticalTurns).toBe(0);
    expect(report.totals.missingRequired).toBe(0);
    expect(report.capture.accepted).toBe(report.totals.acceptedBubbles + report.capture.pairingAccepted);
    expect(result.turns).toHaveLength(story.turns.length);
    const [first, second, third] = result.turns;
    if (story.id === "burst") {
      expect(first).toMatchObject({ signedEvents: 6, inboundRows: 3, outboundRows: 1 });
      expect(first.requests).toHaveLength(1);
      expect(first.requests[0].text).not.toMatch(/ignored|internal/);
    }
    if (story.id === "voice") {
      expect(first.voice).toBe(true);
      expect(first.requests[0].text).toMatch(/flour/i);
    }
    if (story.id === "opt-out") {
      expect(first).toMatchObject({ signedEvents: 2, inboundRows: 1, typing: 0 });
      expect(first.requests).toMatchObject([{ accepted: true, override: true }]);
      expect(second).toMatchObject({ requests: [], typing: 0, modelCalls: [], inboundRows: 0 });
      expect(third.requests).toMatchObject([{ accepted: true, override: false }]);
    }
    if (story.id === "park") {
      expect(first.projectStage).toBe("parked");
      expect(first.modelCalls.some((c) => c.source === "tool-fixture")).toBe(true);
    }
    if (story.id === "interrupt") {
      expect(first).toMatchObject({ signedEvents: 2, inboundRows: 2 });
      expect(first.requests).toMatchObject([{ accepted: true, text: expect.stringMatching(/missing piece/i) }]);
    }
    if (story.id === "lost-receipt") {
      expect(first.requests).toMatchObject([{ accepted: true, attempt: 1 }]);
      expect(first.deliveredRows).toBe(0);
      expect(second.requests.every((req) => req.attempt === 1 && req.text !== first.requests[0].text)).toBe(true);
      expect(result.audit.replayed).toBe(0);
    }
    if (story.id === "boundary") {
      expect(third).toMatchObject({ requests: [], inboundRows: 1, typing: 0, modelCalls: [] });
    }
  },
  25_000,
);
