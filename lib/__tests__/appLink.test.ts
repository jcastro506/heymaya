import { describe, expect, it } from "vitest";
import { appLink, supportEmail } from "../appLink";

const STORE = "https://apps.apple.com/us/app/maya/id6740000000";
const BETA = "https://testflight.apple.com/join/aB12CD34";

describe("iPhone invitations", () => {
  it("prefers a valid store listing, then a TestFlight group, then a private handoff", () => {
    expect(appLink({ NEXT_PUBLIC_APP_STORE_URL: STORE, NEXT_PUBLIC_TESTFLIGHT_URL: BETA })).toEqual({
      kind: "store",
      url: STORE,
      appId: "6740000000",
    });
    expect(appLink({ NEXT_PUBLIC_TESTFLIGHT_URL: BETA })).toEqual({ kind: "beta", url: BETA });
    expect(appLink({})).toEqual({ kind: "none" });
    const stage = { VERCEL_GIT_COMMIT_REF: "staging" };
    expect(appLink(stage)).toEqual({ kind: "paused" });
    expect(appLink({ ...stage, NEXT_PUBLIC_TESTFLIGHT_URL: "invalid" })).toEqual({ kind: "paused" });
    expect(appLink({ ...stage, MAYA_BETA_INSTALL_STATE: "private" })).toEqual({ kind: "none" });
    expect(appLink({ ...stage, NEXT_PUBLIC_TESTFLIGHT_URL: BETA })).toEqual({ kind: "beta", url: BETA });
    expect(appLink({ NEXT_PUBLIC_APP_STORE_URL: STORE, MAYA_BETA_INSTALL_STATE: "paused" })).toEqual({
      kind: "paused",
    });
  });
  it("rejects lookalike hosts, credential-bearing URLs and non-listings", () => {
    for (const value of [
      "http://testflight.apple.com/join/aB12CD34",
      "javascript:alert(1)",
      "https://example.org/",
      "https://apps.apple.com.evil.example/app/id6740000000",
      "https://appstore.example@apps.apple.com/app/id174",
      "https://apps.apple.com/app/",
      "https://testflight.apple.com/join/abc/extra",
      "https://testflight.apple.com/join/%2f",
      "https://testflight.apple.com/../join/aB12CD34",
      "https://testflight.apple.com:443/join/aB12CD34",
      "https://apps.apple.com/us/app/../app/id6740000000",
      "https://apps.apple.com/@fake",
      "https://testflight.apple.com.evil.invalid/join/aB12CD34",
      "https://testflight.apple.com//join/aB12CD34",
      "https://testflight.apple.com/join/aB12CD34/redirect",
      "https://apps.apple.com/app/id1@example.invalid/",
      "//apps.apple.com/app/id45",
      "https://apps.apple.com\\@example.invalid/app/id45",
    ]) {
      expect(appLink({ NEXT_PUBLIC_APP_STORE_URL: value, NEXT_PUBLIC_TESTFLIGHT_URL: value })).toEqual({
        kind: "none",
      });
    }
  });
  it("will not route an install to a second app or carry a query to Apple", () => {
    expect(appLink({ NEXT_PUBLIC_APP_STORE_URL: STORE, NEXT_PUBLIC_APP_STORE_ID: "id" })).toEqual({ kind: "none" });
    expect(appLink({ NEXT_PUBLIC_APP_STORE_URL: STORE, NEXT_PUBLIC_APP_STORE_ID: "id45" })).toEqual({ kind: "none" });
    expect(
      appLink({
        NEXT_PUBLIC_APP_STORE_URL: STORE,
        NEXT_PUBLIC_APP_STORE_ID: "not-a-number",
        NEXT_PUBLIC_TESTFLIGHT_URL: BETA,
      }),
    ).toEqual({ kind: "beta", url: BETA });
    expect(appLink({ NEXT_PUBLIC_APP_STORE_URL: STORE + "/?ct=user&ref=private#my-code" })).toEqual({
      kind: "store",
      url: STORE,
      appId: "6740000000",
    });
    expect(appLink({ NEXT_PUBLIC_TESTFLIGHT_URL: BETA + "?utm_campaign=private#user" })).toEqual({
      kind: "beta",
      url: BETA,
    });
  });
  it("has no invented contact and only exposes one plain support address", () => {
    expect(supportEmail({})).toBeNull();
    expect(supportEmail({ MAYA_SUPPORT_EMAIL: "help@example.invalid" })).toBe("help@example.invalid");
    for (const value of [
      "a@b",
      "../a@b.org",
      "a@b.org?bcc=person@example.com",
      "support@x.invalid\r\nBcc: unsafe",
      "hello%0a@y.com",
      "x@y.org,z@abc.net",
      "u.@example.org",
      "a@-sub.domain.invalid",
      "a@bad-.domain.invalid",
    ])
      expect(supportEmail({ MAYA_SUPPORT_EMAIL: value })).toBeNull();
  });
});
