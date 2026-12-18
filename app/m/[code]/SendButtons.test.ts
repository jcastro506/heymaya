// @vitest-environment node
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mailLink, OpenInGmail } from "./SendButtons";
import { recordPitchOpened } from "@/lib/pitchOpened";

const mutation = vi.hoisted(() => vi.fn());
vi.mock("convex/browser", () => ({
  ConvexHttpClient: class {
    mutation = mutation;
  },
}));
const args = {
  to: "team+collabs@example.com",
  subject: "Sample & topic",
  body: "Hi? #1 &bcc=nobody@example.com",
  code: "a".repeat(24),
};
afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("Manual pitch review", () => {
  it("server render never launches, prevalidates, tracks, or embeds the private draft in a webmail link", () => {
    const html = renderToStaticMarkup(createElement(OpenInGmail, args));
    expect(html).toContain("Open email draft");
    expect(html).toContain("Copy subject");
    expect(html).toContain("Copy address");
    expect(html).not.toContain(args.code);
    expect(html).not.toContain("mailto:");
    const links = Array.from(html.matchAll(/href="([^"]+)"/g), (m) => m[1].replaceAll("&amp;", "&"));
    expect(links).toEqual(["https://mail.google.com/mail/?view=cm&fs=1"]);
    expect(mutation).not.toHaveBeenCalled();
  });
  it("encodes only the intended headers, preserving punctuation, plus-addressing and edits", () => {
    const link = new URL(mailLink(args.to, args.subject, args.body)!);
    expect(link.protocol).toBe("mailto:");
    expect(decodeURIComponent(link.pathname)).toBe(args.to);
    expect(Object.fromEntries(link.searchParams)).toEqual({ subject: args.subject, body: args.body });
    expect(mailLink(args.to, args.subject + "\r\nCc: unverified", args.body)).toBeNull();
    expect(mailLink(args.to + "?to=bad", args.subject, args.body)).toBeNull();
    expect(mailLink(args.to, args.subject, "a".repeat(2200))).toBeNull();
  });
  it("requires a fresh server authorization on every tap, including a repeated tap", async () => {
    vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", "https://fixture.convex.cloud");
    expect(await recordPitchOpened("wrong")).toBe(false);
    expect(mutation).not.toHaveBeenCalled();
    mutation
      .mockResolvedValueOnce({ ok: true, available: true })
      .mockResolvedValueOnce({ ok: false, available: true })
      .mockResolvedValueOnce({ ok: false })
      .mockRejectedValueOnce(Error("offline"));
    expect(await recordPitchOpened(args.code)).toBe(true);
    expect(await recordPitchOpened(args.code)).toBe(true);
    expect(await recordPitchOpened(args.code)).toBe(false);
    expect(await recordPitchOpened(args.code)).toBe(false);
    for (const call of mutation.mock.calls) expect(call[1]).toEqual({ code: args.code });
  });
  it("does not open a composer when revalidation times out", async () => {
    vi.useFakeTimers();
    vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", "https://fixture.convex.cloud");
    mutation.mockReturnValue(new Promise(() => {}));
    const result = recordPitchOpened(args.code);
    await vi.advanceTimersByTimeAsync(5000);
    expect(await result).toBe(false);
  });
});
