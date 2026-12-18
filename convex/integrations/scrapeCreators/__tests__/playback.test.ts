import { describe, expect, it, vi } from "vitest";
import { INLINE_MAX_BYTES } from "../../gemini/client";
import { tiktok } from "../platforms/tiktok";

const large = "https://v1.tiktokcdn-us.com/original.mp4";
const smaller = "https://v2.tiktokcdn-us.com/alternate.mp4";
const primary = {
  uri: "same-asset",
  width: 720,
  height: 1280,
  data_size: 28_118_336,
  url_list: [large],
};
const alternate = { ...primary, data_size: 8_454_966, url_list: [smaller] };
const status = { private_status: 0, is_delete: false, is_prohibited: false };

async function read(
  choices: unknown[],
  original = primary,
  extra: Record<string, unknown> = {},
) {
  const detail = {
    aweme_id: "12345",
    author: { unique_id: "guitar", secret: 0 },
    video: {
      play_addr: original,
      duration: 59,
      bit_rate: choices.map((play_addr) => ({ play_addr })),
    },
    status,
    ...extra,
  };
  const request = vi.fn(async () => ({ aweme_detail: detail }));
  const result = await tiktok.post("guitar", "12345", {
    client: { request: async <T>() => (await request()) as T },
  });
  expect(request).toHaveBeenCalledTimes(1);
  return result;
}

describe("TikTok public playback", () => {
  it("keeps the best fitting resolution and uses fewer bytes to break a tie", async () => {
    const lower = {
      ...alternate,
      width: 576,
      height: 1024,
      data_size: 5_120_468,
      url_list: ["https://v1.tiktokcdn.com/lower.mp4"],
    };
    const larger = {
      ...alternate,
      data_size: INLINE_MAX_BYTES,
      url_list: ["https://v1.tiktokcdn.com/larger.mp4"],
    };
    const result = await read([larger, lower, null, alternate, larger, lower]);
    expect(result).toMatchObject({
      videoUrl: smaller,
      videoDurationSec: 59,
      postId: "12345",
      visibility: "public",
    });
  });

  it("leaves an ordinary play address untouched even at the size limit", async () => {
    expect(
      (await read([alternate], { ...primary, data_size: INLINE_MAX_BYTES }))
        ?.videoUrl,
    ).toBe(large);
  });

  it("never promotes a different asset, a malformed entry or a larger copy", async () => {
    const invalid = [
      null,
      {},
      { ...alternate, uri: "different" },
      { ...alternate, uri: "" },
      { ...alternate, width: 1080, height: 1920 },
      { ...alternate, data_size: 0 },
      { ...alternate, data_size: INLINE_MAX_BYTES + 1 },
    ];
    expect((await read(invalid))?.videoUrl).toBe(large);
  });

  it("accepts only direct HTTPS TikTok media origins for the alternate", async () => {
    const invalid = [
      "broken",
      "https://v1.tiktokcdn.com.example.org/a",
      "https://user@v1.tiktokcdn.com/a",
      "https://v1.tiktokcdn.com:9443/a",
      "http://v1.tiktokcdn.com/a",
    ];
    expect((await read([{ ...alternate, url_list: invalid }]))?.videoUrl).toBe(
      large,
    );
    expect(
      (await read([{ ...alternate, url_list: [...invalid, smaller] }]))
        ?.videoUrl,
    ).toBe(smaller);
  });

  it("never promotes a private, ambiguous or non-video detail", async () => {
    expect(
      await read([alternate], primary, {
        status: { ...status, private_status: 1 },
      }),
    ).toBeNull();
    expect((await read([alternate], primary, { status: {} }))?.videoUrl).toBe(
      large,
    );
    expect(
      (await read([alternate], primary, { image_post_info: {} }))?.videoUrl,
    ).toBe(large);
  });
});
