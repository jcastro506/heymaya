import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("website visibility", () => {
  it.each(["preview", "development", undefined])("excludes %s from search", async (env) => {
    vi.stubEnv("VERCEL_ENV", env);
    const { default: sitemap } = await import("../../sitemap");
    const { default: robots } = await import("../../robots");
    const { siteMetadata } = await import("../siteMetadata");
    expect(sitemap()).toEqual([]);
    expect(robots().rules).toEqual({ userAgent: "*", disallow: "/" });
    expect(siteMetadata("/", "Maya", "Example").robots).toEqual({ index: false, follow: false });
  });
  it("only lists the four public production pages and excludes invitation handoffs", async () => {
    vi.stubEnv("VERCEL_ENV", "production");
    const { default: sitemap } = await import("../../sitemap");
    const { default: robots } = await import("../../robots");
    const { siteMetadata } = await import("../siteMetadata");
    expect(sitemap().map((row) => new URL(row.url).pathname)).toEqual(["/", "/privacy", "/terms", "/support"]);
    expect(robots().sitemap).toBe("https://hey-maya.ai/sitemap.xml");
    expect(siteMetadata("/", "Maya", "Example").robots).toEqual({ index: true, follow: true });
    expect(siteMetadata("/join", "Maya", "Invite").robots).toEqual({ index: false, follow: false });
  });
});
