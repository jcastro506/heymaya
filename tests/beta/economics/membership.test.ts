import { describe, expect, it } from "vitest";
import { membership, runMembership } from "../../../scripts/beta/economics/membership.mjs";

describe("one membership, four supplier costs", () => {
  it("reconciles the mixed month without funding fees, payment fees or overhead", () => {
    const r = membership();
    expect(r.revenue).toBe(19990);
    expect(Object.keys(r.costs).sort()).toEqual(["linq", "models", "scrapeCreators", "zernio"]);
    expect(r.costs.models).toBeCloseTo(2411.964 + 1101.472 + 8.293, 3);
    expect(r.costs.zernio).toBe(418);
    expect(r.costs.scrapeCreators).toBeCloseTo(813991.5 * 497 / 500000, 6);
    expect(r.costs.linq).toBe(260 + 2 * 260 + 1000 * 0.50);
    expect(r.linq).toMatchObject({ monthlyParts: 171200, peakDailyParts: 11994, estimatedLines: 3 });
    expect(r.cost).toBeCloseTo(6028.84, 2);
    expect(r.left).toBeCloseTo(13961.16, 2);
    expect(r.margin).toBeCloseTo(0.698407, 6);
    expect(r.breakEvenPrice).toBe(6.03);
    expect(r.breakEvenPayers).toBe(302);
    expect(r.targetPrice).toBe(15.08);
    expect(r.maxLinqForTarget).toBeCloseTo(3247.16, 2);
  });

  it("replaces every Linq allowance with one full monthly quote", () => {
    const r = membership({ phoneQuote: 3000 });
    expect(r.linq).toMatchObject({ quoted: true, contacts: 0, additionalLines: 0, estimatedLines: 3 });
    expect(r.costs.linq).toBe(3000);
    expect(r.cost - membership().cost).toBeCloseTo(1720, 6);
    expect(r.maxLinqForTarget).toBeCloseTo(3247.16, 2);
    expect(membership({ phoneQuote: 3247.16 }).margin).toBeGreaterThanOrEqual(0.6);
    expect(membership({ phoneQuote: 3247.17 }).margin).toBeLessThan(0.6);
    expect(() => membership({ phoneQuote: 400, contactReserve: 0.1 })).toThrow();
  });

  it("separates contact allowances from linked analytics accounts", () => {
    const all = membership({ zernioShare: 1 });
    expect(all.costs.zernio).toBe(1218);
    const scaled = membership({ people: 10000, zernioShare: 1 });
    expect(scaled.checkCustomTerms).toBe(true);
    expect(scaled.costs.zernio).toBe(10218);
    expect(all.costs.linq).toBe(membership({ zernioShare: 0 }).costs.linq);
    expect(all.margin).toBeCloseTo(0.6584, 4);
    expect(all.maxLinqForTarget).toBeCloseTo(2447.16, 2);
    expect(membership({ contactReserve: 2, zernioShare: 1 }).margin).toBeCloseTo(0.5833, 4);
    expect(membership({ people: 50 }).linq.additionalLines).toBe(0);
  });

  it("separates prepaid cash from usage and changes only the affected supplier", () => {
    const r = membership();
    const paid = membership({ openingCredits: 900000 });
    expect(paid.costs).toEqual(r.costs);
    expect(paid.scrape.cashUsd).toBe(0);
    expect(r.costWithPackPurchases - paid.costWithPackPurchases).toBeCloseTo(994, 6);
    expect(membership({ writerFactor: 1 }).cost).toBeCloseTo(4839.84, 2);
    expect(membership({ pack: "retail" }).cost).toBeCloseTo(6750.03, 2);
  });

  it("shows phone capacity jumps, losses and unreachable targets", () => {
    const tail = membership({ profile: "tail" });
    expect(tail.linq).toMatchObject({ peakDailyParts: 24313, estimatedLines: 5 });
    expect(tail.costs.linq).toBe(1800);
    expect(tail.margin).toBeCloseTo(0.4694, 4);
    expect(tail.maxLinqForTarget).toBeLessThan(0);
    expect(tail.scrape.checkVolumeQuote).toBe(true);
    expect(membership({ profile: "tail", payerShare: 0.5 }).left).toBeLessThan(0);
    expect(membership({ profile: "spike" }).breakEvenPayers).toBeGreaterThan(1000);
    expect(membership({ profile: "heavy", zernioShare: 1 }).left).toBeLessThan(0);
    expect(membership({ payerShare: 0.75 }).cost).toBe(membership().cost);
  });

  it("keeps one personal shared line separate from the business forecast", () => {
    const test = JSON.parse(runMembership(["--shared-test=2", "--json"]));
    expect(test).toMatchObject({ mode: "shared-test", contacts: 2, costs: { linq: 0 }, revenue: 0, margin: null });
    expect(test.cost).toBeCloseTo(10.83, 2);
    expect(test.costWithPackPurchases).toBeCloseTo(54.30, 2);
    expect(runMembership(["--shared-test=20"])).toContain("inbound first");
    expect(membership({ people: 2 }).costs.linq).toBeGreaterThan(0);
    for (const args of [["--shared-test=21"], ["--shared-test=0"], ["--shared-test=1.5"],
      ["--shared-test=5", "--people=1000"], ["--shared-test=2", "--price=19.99"],
      ["--shared-test=1", "--shared-test=1"], ["--shared-test=2", "--phoneQuote=1350"]]) {
      expect(() => runMembership(args)).toThrow();
    }
  });

  it("reports assumptions offline and rejects invalid or out-of-scope overrides", () => {
    expect(runMembership([])).toContain("69.84%");
    expect(runMembership(["--help"])).toContain("--phoneQuote");
    expect(runMembership(["--profile=tail"])).toContain("even with free messaging");
    expect(JSON.parse(runMembership(["--json", "--phoneQuote=819.20"])).costs.linq).toBe(819.2);
    for (const args of [["--target=1"], ["--phoneQuote=0"], ["--channel=pilot"], ["--price=12.001"],
      ["--payerShare=0"], ["--zernioShare=1.01"], ["--price=13", "--price=14"],
      ["--phoneQuote=NaN"], ["--acquisition=25"]]) {
      expect(() => runMembership(args)).toThrow();
    }
    expect(() => membership({ price: Number.NaN })).toThrow();
  });
});
