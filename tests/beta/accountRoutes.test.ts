// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { GET } from "../../app/api/account/export/route";
import { POST } from "../../app/api/account/delete/route";

const backend = vi.hoisted(() => ({
  query: vi.fn(),
  action: vi.fn(),
  mutation: vi.fn(),
  remove: vi.fn(),
  auth: vi.fn(),
}));
vi.mock("@clerk/nextjs/server", () => ({
  auth: backend.auth,
  clerkClient: async () => ({ users: { deleteUser: backend.remove } }),
}));
vi.mock("convex/browser", () => ({
  ConvexHttpClient: class {
    setAuth() {}
    query = backend.query;
    action = backend.action;
    mutation = backend.mutation;
  },
}));
const request = (header = "same-origin") =>
  new NextRequest("https://example.invalid/api/account/delete", {
    method: "POST",
    headers: { "content-type": "application/json", "sec-fetch-site": header },
    body: JSON.stringify({ confirm: "DELETE" }),
  });
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", "https://test.invalid");
  backend.auth.mockResolvedValue({ userId: "mine", getToken: async () => "user-token" });
  backend.mutation.mockResolvedValue({ ok: true, creatorId: "mine" });
});
afterEach(() => {
  vi.useRealTimers();
  vi.resetAllMocks();
  vi.unstubAllEnvs();
});
async function erase() {
  const result = POST(request());
  await vi.runAllTimersAsync();
  return result;
}
const first = { account: "me", json: '{"section":"profile","records":[]}', next: "opaque" };
describe("account routes", () => {
  it("requires a sign-in and a same-site request for deletion", async () => {
    expect((await POST(request("cross-site"))).status).toBe(403);
    backend.auth.mockResolvedValue({});
    expect((await POST(request())).status).toBe(401);
    expect((await GET()).status).toBe(401);
    expect(backend.mutation).not.toHaveBeenCalled();
    expect(backend.query).not.toHaveBeenCalled();
  });
  it("streams only the owner’s complete file and sets private no-store headers", async () => {
    backend.query.mockResolvedValueOnce(first).mockResolvedValueOnce({
      account: "me",
      json: '{"section":"messages","records":[{"body":"Waves"}]}',
      next: null,
    });
    const response = await GET();
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("content-disposition")).toMatch(/^attachment;/);
    expect(await response.json()).toEqual({
      format: "maya-1",
      pages: [
        { section: "profile", records: [] },
        { section: "messages", records: [{ body: "Waves" }] },
      ],
    });
    expect(backend.query.mock.calls[1][1]).toEqual({ after: "opaque" });
  });
  it("fails closed on a switched account, missing owner, or repeated cursor", async () => {
    for (const next of [null, first, { ...first, account: "second", next: null }]) {
      backend.query.mockResolvedValueOnce(first).mockResolvedValueOnce(next);
      await expect((await GET()).text()).rejects.toThrow();
    }
    backend.query.mockResolvedValueOnce(null);
    expect((await GET()).status).toBe(404);
  });
  it("keeps the original sign-in while the backend reports a pending or unknown purge", async () => {
    backend.action.mockResolvedValue({ gone: false });
    expect((await erase()).status).toBe(202);
    backend.action.mockRejectedValue(Error("expired token"));
    expect((await erase()).status).toBe(202);
    expect(backend.remove).not.toHaveBeenCalled();
  });
  it("handles completed and already removed identity, without exposing provider failures", async () => {
    backend.action.mockResolvedValue({ gone: true });
    backend.remove.mockRejectedValueOnce({ status: 404 });
    expect(await (await erase()).json()).toEqual({ ok: true, identity: "deleted", rowsGone: true });
    expect(backend.remove).toHaveBeenCalledWith("mine");
    backend.remove.mockRejectedValueOnce(Error("hidden internal"));
    const response = await erase();
    expect(response.status).toBe(202);
    expect(await response.text()).not.toMatch(/hidden/);
  });
});
