import { expect, it } from "vitest";
import { forecast } from "../../../scripts/beta/economics/model.mjs";
import { CANDIDATE } from "../../../scripts/beta/economics/report.mjs";

it("changes only text and bills both full passes when a replacement is rejected", () => {
  const base = forecast(CANDIDATE);
  const applied = forecast({ ...CANDIDATE, textShare: 0.25, textRedo: 0.2 });
  expect(applied.work.textRedoUsd).toBeCloseTo(
    base.work.textOriginalUsd * 0.25 * 0.2,
    6,
  );
  expect(applied.work.openRouterWriter).toBeCloseTo(
    base.work.openRouterWriter -
      0.25 * base.work.textOriginalUsd +
      applied.work.textAlternativeUsd +
      applied.work.textRedoUsd,
    6,
  );
  expect(applied.servicePerSeat).toBeCloseTo(6.613, 3);
  expect(applied.work.directWatch).toBe(base.work.directWatch);
  expect(applied.work.openRouterSmall).toBe(base.work.openRouterSmall);
  expect(applied.work.parts).toBe(base.work.parts);
  expect(applied.scrape).toEqual(base.scrape);
  expect(applied.work.writerCalls).toBeGreaterThan(base.work.writerCalls);
  expect(
    forecast({ ...CANDIDATE, textShare: 1, textRedo: 1 }).serviceUsd,
  ).toBeGreaterThan(base.serviceUsd);
});
it("keeps ordinary paid and free estimates stable, rejects arbitrary destinations and impossible shares", () => {
  expect(forecast({ channel: "pilot" }).serviceUsd).toBeCloseTo(706.7, 2);
  expect(forecast(CANDIDATE).work.textAlternativeUsd).toBe(0);
  for (const key of ["glm", "gptoss", "deepseek"]) {
    expect(forecast({ ...CANDIDATE, textModel: key }).serviceUsd).toBe(
      forecast(CANDIDATE).serviceUsd,
    );
    expect(
      forecast({ ...CANDIDATE, textModel: key, textShare: 1 }).work
        .textAlternativeUsd,
    ).toBeGreaterThan(0);
  }
  for (const arg of [
    { textModel: "__proto__" },
    { textModel: "unknown" },
    { textShare: 2 },
    { textRedo: -0.01 },
  ])
    expect(() => forecast({ ...CANDIDATE, ...arg })).toThrow();
});
