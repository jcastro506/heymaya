import { describe, expect, it, vi } from "vitest";
import { durationOfBlob, durationSeconds, mediaFacts, mediaFactsOfBlob } from "../cutList";

// Structural MP4 metadata only. No real drafts, codecs, decoding or external reads.
const tag = (text: string) => Uint8Array.from(text, (c) => c.charCodeAt(0));
function words(...values: number[]) {
  const bytes = new Uint8Array(values.length * 4);
  values.forEach((n, i) => new DataView(bytes.buffer).setUint32(i * 4, n));
  return bytes;
}
function join(...parts: Uint8Array[]) {
  const bytes = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.length;
  }
  return bytes;
}
function box(name: string, ...parts: Uint8Array[]) {
  const data = join(...parts);
  return join(words(data.length + 8), tag(name), data);
}
function clock(name: string, v1: boolean, size?: number) {
  const data = new Uint8Array(size ?? (name === "mvhd" ? 100 : 24) + (v1 ? 12 : 0));
  data[0] = Number(v1);
  data.set(v1 ? words(1000, 0, 4000) : words(1000, 4000), v1 ? 20 : 12);
  return box(name, data);
}
function track(kind: string, id: number, offset: number, v1: boolean) {
  const audio = kind === "soun";
  const tk = new Uint8Array(v1 ? 96 : 84);
  tk[0] = Number(v1);
  tk[3] = 3;
  tk.set(words(id), v1 ? 20 : 12);
  tk.set(words(4000), v1 ? 32 : 20);
  if (!audio) tk.set(words(360 << 16, 640 << 16), tk.length - 8);
  const handler = (type: string) => box("hdlr", words(0), v1 ? tag("mhlr") : words(0), tag(type), words(0, 0, 0));
  const description = new Uint8Array(audio ? 28 : 78);
  description[7] = 1;
  if (!audio) description.set(words((360 << 16) + 640), 24);
  const tables = box(
    "stbl",
    box("stsd", words(0, 1), box(audio ? "mp4a" : "avc1", description)),
    box("stts", words(0, 1, 1, 4000)),
    box("stsc", words(0, 1, 1, 1, 1)),
    box("stsz", v1 ? words(0, 0, 1, 4) : words(0, 4, 1)),
    v1 ? box("co64", words(0, 1, 0, offset)) : box("stco", words(0, 1, offset)),
  );
  const info = box(
    "minf",
    audio ? box("smhd", words(0, 0)) : box("vmhd", words(1, 0, 0)),
    box("dinf", box("dref", words(0, 1), box("url ", words(1)))),
    tables,
  );
  const handlers =
    kind === "none"
      ? []
      : kind === "dupe"
        ? [handler("vide"), handler("soun")]
        : kind === "tiny"
          ? [box("hdlr", words(0, 0), tag("vide"))]
          : [handler(kind)];
  return box("trak", box("tkhd", tk), box("mdia", clock("mdhd", v1), ...handlers, info));
}
function movie(kinds = ["vide"], { v1 = false, size = 64, pad = 0, header = 0 } = {}) {
  const format = box("ftyp", tag(v1 ? "qt  " : "isom"), words(0));
  const payload = new Uint8Array(size);
  const media = box("mdat", payload);
  const first = format.length + 8;
  const tracks = kinds.map((kind, i) => track(kind, i + 1, first + 4 * i, v1));
  const padding = Array.from({ length: pad }, () => box("free"));
  const metadata = join(clock("mvhd", v1, header || undefined), ...padding, ...tracks);
  const container = v1 ? join(words(1), tag("moov"), words(0, metadata.length + 16), metadata) : box("moov", metadata);
  return join(format, media, ...padding, container);
}
function position(bytes: Uint8Array, name: string) {
  const target = tag(name);
  const start = bytes.findIndex((_, i) => target.every((c, j) => bytes[i + j] === c));
  if (start < 0) throw new Error("Missing fixture atom " + name);
  return start + 4;
}
async function both(bytes: Uint8Array, audio: boolean | undefined) {
  const buffer = bytes.slice().buffer;
  const facts = mediaFacts(buffer);
  expect(facts.hasAudio).toBe(audio);
  if (audio === undefined) expect(facts).not.toHaveProperty("hasAudio");
  expect(await mediaFactsOfBlob(new Blob([buffer]))).toEqual(facts);
}

describe("bounded MP4/MOV media facts", () => {
  it("distinguishes an absent track from a sound track with zero-filled data, in either order", async () => {
    for (const v1 of [false, true]) {
      for (const kinds of [["vide"], ["soun"], ["vide", "soun"], ["soun", "vide"]]) {
        const bytes = movie(kinds, { v1 });
        await both(bytes, kinds.includes("soun"));
        expect(mediaFacts(bytes.buffer).duration).toBe(4);
      }
    }
  });
  it("never assumes silence from a bare clock, incomplete metadata or an unsupported container", async () => {
    for (const bytes of [box("moov", clock("mvhd", false, 20)), movie(["vide"], { v1: true, header: 100 })]) {
      expect(durationSeconds(bytes.buffer)).toBe(4);
      expect(await durationOfBlob(new Blob([bytes]))).toBe(4);
      expect(mediaFacts(bytes.buffer)).toEqual({ duration: 4 });
      await both(bytes, undefined);
    }
    for (const bytes of [
      new Uint8Array(),
      tag("not a movie"),
      box("mdat", movie()),
      movie([]),
      join(movie(), box("moof")),
      join(movie(), box("moov")),
      join(movie(), box("mdat")),
      join(movie(), words(0)),
    ]) {
      await both(bytes, undefined);
    }
  });
  it("requires every track to be unambiguous, including after an ordinary video track", async () => {
    for (const kind of ["none", "dupe", "tiny", "tmcd", "meta", "text", "hint"]) {
      await both(movie(["vide", kind]), undefined);
    }
    const disguised = movie(["vide", "soun"]);
    disguised.set(tag("vide"), position(disguised, "soun") - 4);
    await both(disguised, undefined);
    const duplicate = movie(["vide", "soun"]);
    new DataView(duplicate.buffer).setUint32(position(duplicate, "tkhd") + 12, 2);
    await both(duplicate, undefined);
  });
  it("rejects bad extents, headers, empty clocks, external samples and inconsistent tables", async () => {
    for (const [name, offset, value] of [
      ["ftyp", 0, 0],
      ["mdat", -8, 0],
      ["mdat", -8, 0xffffffff],
      ["moov", -8, 7],
      ["mvhd", 0, 0x02000000],
      ["mvhd", 12, 0],
      ["mvhd", 16, 0xffffffff],
      ["trak", -8, 4],
      ["tkhd", 0, 0],
      ["tkhd", 12, 0],
      ["tkhd", 20, 0],
      ["tkhd", 20, 4001],
      ["tkhd", 76, 0],
      ["mdia", -8, 0xffff],
      ["mdhd", 16, 0],
      ["hdlr", 0, 1],
      ["hdlr", 4, 1],
      ["hdlr", 8, 0],
      ["vmhd", 0, 0],
      ["url ", 0, 0],
      ["stsd", 4, 0],
      ["stsd", 8, 5],
      ["avc1", 24, 0],
      ["stsz", 8, 0],
      ["stsz", 4, 999],
      ["stco", 8, 8],
      ["stco", 8, 85],
      ["stts", 8, 0],
      ["stts", 12, 3999],
      ["stsc", 12, 20],
      ["stsc", 16, 2],
    ] as const) {
      const broken = movie();
      new DataView(broken.buffer).setUint32(position(broken, name) + offset, value);
      await both(broken, undefined);
    }
    for (const [name, offset] of [
      ["moov", 0],
      ["co64", 8],
      ["stsz", 12],
    ] as const) {
      const broken = movie(["vide"], { v1: true });
      new DataView(broken.buffer).setUint32(position(broken, name) + offset, 0xffffffff);
      await both(broken, undefined);
    }
  });
  it("never classifies any truncated prefix as silent", () => {
    const source = movie(["vide", "soun"], { v1: true });
    for (let end = 0; end < source.length; end++)
      expect(mediaFacts(source.buffer.slice(0, end)).hasAudio).toBeUndefined();
  });
  it("walks past a large payload by range without inspecting its contents", async () => {
    const length = 2 ** 20;
    const bytes = movie(["vide"], { size: length });
    const start = position(bytes, "mdat");
    bytes.set(track("soun", 2, start, false), start);
    const blob = new Blob([bytes]);
    const read = vi.spyOn(blob, "arrayBuffer");
    const range = vi.spyOn(blob, "slice");
    expect(await mediaFactsOfBlob(blob)).toEqual({ duration: 4, hasAudio: false });
    expect(await durationOfBlob(blob)).toBe(4);
    expect(read).not.toHaveBeenCalled();
    for (const [from = 0, to = blob.size] of range.mock.calls) {
      expect(to - from).toBeLessThanOrEqual(32);
      expect(to <= start || from >= start + length).toBe(true);
    }
  });
  it("keeps a verified duration but withholds audio if a late read fails or work runs out", async () => {
    const bytes = movie();
    for (const short of [false, true]) {
      const blob = new Blob([bytes]);
      const slice = blob.slice.bind(blob);
      const after = position(bytes, "hdlr");
      vi.spyOn(blob, "slice").mockImplementation((start = 0, end = blob.size) => {
        if (start < after) return slice(start, end);
        if (short) return slice(start, end - 1);
        throw new Error("unreadable");
      });
      expect(await mediaFactsOfBlob(blob)).toEqual({ duration: 4 });
    }
    const many = movie(["vide"], { pad: 90 });
    const blob = new Blob([many]);
    const read = vi.spyOn(blob, "slice");
    expect(await mediaFactsOfBlob(blob)).toEqual({ duration: 4 });
    expect(mediaFacts(many.buffer)).toEqual({ duration: 4 });
    expect(read.mock.calls.length).toBeLessThanOrEqual(192);
  });
});
