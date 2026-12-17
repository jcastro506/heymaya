import { afterEach, expect, it } from "vitest";
import { runCohort, COHORTS, DAYS, SEATS, seedFor } from "./cohort";
import { cleanup } from "./world";

afterEach(cleanup);
const full = process.env.MAYA_JOURNEY_COHORT;
const cohort = full === undefined ? 0 : Number(full);
if (!Number.isInteger(cohort) || cohort < 0 || cohort >= COHORTS) throw Error("Invalid journey cohort");
const seats = full === undefined ? 10 : SEATS;
const days = full === undefined ? 6 : DAYS;
it(
  "runs " + seats + " isolated creators for " + days + " days, seed " + seedFor(cohort),
  async () => {
    const r = await runCohort(cohort, seats, days);
    expect(r.creatorDays).toBe(seats * days);
    expect(r.paired + r.unpaired).toBe(seats);
    expect(r.setupMessages).toBe(r.paired);
    expect(r.heldAtAdmission).toBeGreaterThan(0);
    expect(r.answeredMessages).toBeGreaterThan(0);
    expect(r.unexpectedNetwork + r.failedJobs).toBe(0);
    if (full !== undefined) {
      expect(r.stopped).toBeGreaterThan(0);
      expect(r.resumed).toBeGreaterThan(0);
      expect(r.secondReports).toBeGreaterThan(0);
      expect(r.capacityChecks).toBe(2);
      console.log("MAYA_COHORT_RESULT " + JSON.stringify({ cohort, seed: seedFor(cohort), counts: r }));
    }
  },
  full === undefined ? 30000 : 900000,
);
