import { describe, expect, it } from "vitest";
import { membership, membershipReport, runMembership } from "../../../scripts/beta/economics/membership.mjs";

describe("one membership, four supplier costs", () => {
  it("reconciles the mixed month without funding fees, payment fees or overhead", () => {
    const r = membership();
    expect(r.revenue).toBe(19990);
    expect(Object.keys(r.costs).sort()).toEqual(["linq", "models", "scrapeCreators", "zernio"]);
    expect(r.costs.models).toBeCloseTo(2411.964 + 575.930 + 8.293, 3);
    expect(r.costs.zernio).toBe(418);
    expect(r.costs.scrapeCreators).toBeCloseTo(813991.5 * 497 / 500000, 6);
    expect(r.costs.linq).toBe(260 + 2 * 260 + 1000 * 0.50);
    expect(r.linq).toMatchObject({ monthlyParts: 171200, peakDailyParts: 11994, estimatedLines: 3 });
    expect(r.cost).toBeCloseTo(5503.29, 2);
    expect(r.left).toBeCloseTo(14486.71, 2);
    expect(r.margin).toBeCloseTo(0.724698, 6);
    expect(r.breakEvenPrice).toBe(5.51);
    expect(r.breakEvenPayers).toBe(276);
    expect(r.targetPrice).toBe(13.76);
    expect(r.maxLinqForTarget).toBeCloseTo(3772.7053, 4);
  });

  it("keeps the earlier video allowance available without changing the writer or traffic", () => {
    const standard = membership();
    const previous = membership({ mediaBudget: "reserve" });
    expect(previous.cost).toBeCloseTo(6028.84, 2);
    expect(previous.models.routed).toBe(standard.models.routed);
    expect(previous.models.video).toBeGreaterThan(standard.models.video);
    expect(previous.scrape).toEqual(standard.scrape);
    expect(previous.linq).toEqual(standard.linq);
    expect(() => membership({ mediaBudget: "free" })).toThrow();
  });

  it("allocates one fleet bill across light, typical and heavy use", () => {
    const r = membershipReport({ payerShare: 0.75 });
    expect(r.costPerMember).toBeCloseTo(7.34, 2);
    expect(r.costPerActive).toBeCloseTo(5.50, 2);
    expect(r.perProfile.map(p => p.average.toFixed(2))).toEqual(["3.43", "5.75", "14.87"]);
    expect(r.perProfile[2].withAnalytics).toBeCloseTo(16.55, 2);
    expect(r.perProfile[2].withoutAnalytics).toBeCloseTo(14.46, 2);
    for (const options of [{}, { people: 56, profile: "tail" }, { people: 5, zernioShare: 0 },
      { profile: "spike", zernioShare: 1 }, { phoneQuote: 3120, profile: "tail", pack: "retail" }]) {
      const report = membershipReport(options);
      const allocated = report.perProfile.reduce((sum, p) => sum + p.share * p.average * report.people, 0);
      expect(allocated).toBeCloseTo(report.cost, 6);
      const reads = report.perProfile.reduce((sum, p) => sum + p.share * p.credits * report.people, 0);
      expect(reads).toBeCloseTo(report.scrape.expectedCredits, 5);
    }
  });

  it("replaces every Linq allowance with one full monthly quote", () => {
    const r = membership({ phoneQuote: 3000 });
    expect(r.linq).toMatchObject({ quoted: true, contacts: 0, additionalLines: 0, estimatedLines: 3 });
    expect(r.costs.linq).toBe(3000);
    expect(r.cost - membership().cost).toBeCloseTo(1720, 6);
    expect(r.maxLinqForTarget).toBeCloseTo(3772.7053, 4);
    expect(membership({ phoneQuote: 3772.70 }).margin).toBeGreaterThanOrEqual(0.6);
    expect(membership({ phoneQuote: 3772.71 }).margin).toBeLessThan(0.6);
    expect(() => membership({ phoneQuote: 400, contactReserve: 0.1 })).toThrow();
  });

  it("separates contact allowances from linked analytics accounts", () => {
    const all = membership({ zernioShare: 1 });
    expect(all.costs.zernio).toBe(1218);
    const scaled = membership({ people: 10000, zernioShare: 1 });
    expect(scaled.checkCustomTerms).toBe(true);
    expect(scaled.costs.zernio).toBe(10218);
    expect(all.costs.linq).toBe(membership({ zernioShare: 0 }).costs.linq);
    expect(all.margin).toBeCloseTo(0.6847, 4);
    expect(all.maxLinqForTarget).toBeCloseTo(2972.7053, 4);
    expect(membership({ contactReserve: 2, zernioShare: 1 }).margin).toBeCloseTo(0.6096, 4);
    expect(membership({ people: 50 }).linq.additionalLines).toBe(0);
  });

  it("separates prepaid cash from usage and changes only the affected supplier", () => {
    const r = membership();
    const paid = membership({ openingCredits: 900000 });
    expect(paid.costs).toEqual(r.costs);
    expect(paid.scrape.cashUsd).toBe(0);
    expect(r.costWithPackPurchases - paid.costWithPackPurchases).toBeCloseTo(994, 6);
    expect(membership({ writerFactor: 1 }).cost).toBeCloseTo(4314.30, 2);
    expect(membership({ pack: "retail" }).cost).toBeCloseTo(6224.49, 2);
  });

  it("shows phone capacity jumps, losses and unreachable targets", () => {
    const tail = membership({ profile: "tail" });
    expect(tail.linq).toMatchObject({ peakDailyParts: 24313, estimatedLines: 5 });
    expect(tail.costs.linq).toBe(1800);
    expect(tail.margin).toBeCloseTo(0.5403, 4);
    expect(tail.maxLinqForTarget).toBeCloseTo(607.45, 2);
    expect(membership({ profile: "tail", zernioShare: 1 }).maxLinqForTarget).toBeLessThan(0);
    expect(tail.scrape.checkVolumeQuote).toBe(true);
    expect(membership({ profile: "tail", payerShare: 0.45 }).left).toBeLessThan(0);
    expect(membership({ profile: "spike" }).breakEvenPayers).toBeGreaterThan(1000);
    expect(membership({ profile: "spike", zernioShare: 1 }).left).toBeLessThan(0);
    expect(membership({ payerShare: 0.75 }).cost).toBe(membership().cost);
  });

  it("keeps one personal shared line separate from the business forecast", () => {
    const test = JSON.parse(runMembership(["--shared-test=2", "--json"]));
    expect(test).toMatchObject({ mode: "shared-test", contacts: 2, costs: { linq: 0 }, revenue: 0, margin: null });
    expect(test.cost).toBeCloseTo(9.70, 2);
    expect(test.costWithPackPurchases).toBeCloseTo(53.17, 2);
    expect(runMembership(["--shared-test=20"])).toContain("inbound first");
    expect(membership({ people: 2 }).costs.linq).toBeGreaterThan(0);
    for (const args of [["--shared-test=21"], ["--shared-test=0"], ["--shared-test=1.5"],
      ["--shared-test=5", "--people=1000"], ["--shared-test=2", "--price=19.99"],
      ["--shared-test=1", "--shared-test=1"], ["--shared-test=2", "--phoneQuote=1350"]]) {
      expect(() => runMembership(args)).toThrow();
    }
  });

  it("reports whole credits used, pack purchases and remaining balances in both forecasts", () => {
    const shared = "--shared-test=2", opening = "--openingCredits=12345", json = "--json";
    const empty = JSON.parse(runMembership([shared, json]));
    expect(empty.scrape).toMatchObject({
      openingCredits: 0, consumedCredits: 1879, topUpCredits: 25000, cashUsd: 47, closingCredits: 23121,
    });
    expect(JSON.parse(runMembership([json, "--openingCredits=0", shared]))).toEqual(empty);
    for (const args of [
      [shared, opening, json], [shared, json, opening], [opening, shared, json],
      [opening, json, shared], [json, opening, shared], [json, shared, opening],
    ]) {
      const prepaid = JSON.parse(runMembership(args));
      expect(prepaid.scrape).toMatchObject({
        openingCredits: 12345, consumedCredits: 1879, topUpCredits: 0, cashUsd: 0, closingCredits: 10466,
      });
      expect(prepaid.costs).toEqual(empty.costs);
      expect(empty.costWithPackPurchases - prepaid.costWithPackPurchases).toBeCloseTo(47, 6);
    }
    expect(runMembership([opening, shared])).toContain("opening 12345 · consumed 1879 · top-up 0 ($0.00) · closing 10466");
    expect(JSON.parse(runMembership([opening, json])).scrape).toMatchObject({
      openingCredits: 12345, consumedCredits: 813992, topUpCredits: 1000000, cashUsd: 994, closingCredits: 198353,
    });
    expect(runMembership([opening])).toContain("opening 12345 · consumed 813992 · top-up 1000000 ($994.00) · closing 198353");
  });

  it("limits shared test overrides to one whole opening balance and one JSON flag", () => {
    const shared = "--shared-test=2", opening = "--openingCredits=12345";
    for (const value of ["", "-1", "0.5", "1.0", "1e2", "NaN", "1000000000001"])
      expect(() => runMembership([shared, "--openingCredits=" + value])).toThrow();
    for (const extra of [opening, "--json", shared, "--pack=bulk", "--price=19.99", "--phoneQuote=1", "--profile=heavy"])
      expect(() => runMembership([opening, shared, "--json", extra])).toThrow();
  });

  it("reports assumptions offline and rejects invalid or out-of-scope overrides", () => {
    expect(runMembership([])).toContain("72.47%");
    expect(runMembership(["--help"])).toContain("--phoneQuote");
    expect(runMembership(["--profile=tail", "--zernioShare=1"])).toContain("even with free messaging");
    expect(JSON.parse(runMembership(["--json", "--phoneQuote=819.20"])).costs.linq).toBe(819.2);
    for (const args of [["--target=1"], ["--phoneQuote=0"], ["--channel=pilot"], ["--price=12.001"],
      ["--payerShare=0"], ["--zernioShare=1.01"], ["--price=13", "--price=14"],
      ["--phoneQuote=NaN"], ["--acquisition=25"]]) {
      expect(() => runMembership(args)).toThrow();
    }
    expect(() => membership({ price: Number.NaN })).toThrow();
  });
});
