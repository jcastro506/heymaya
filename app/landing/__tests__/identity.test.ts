import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import brand from "../../../design/brand/folded-m.json";
import { MayaMark, MayaWordmark } from "../Identity";

const root = new URL("../../../", import.meta.url);
const asset = (name: string) => readFileSync(new URL(name, root));
const paths = (svg: string) => Array.from(svg.matchAll(/\sd="([^"]+)"/g), ([, d]) => d);
const glyph = [brand.mark.body, brand.mark.corner];

describe("one folded m across the public site and iPhone", () => {
  it("uses a single opening letter and matches the editable SVG masters", () => {
    const mark = renderToStaticMarkup(createElement(MayaMark));
    const word = renderToStaticMarkup(createElement(MayaWordmark));
    expect(paths(mark)).toEqual(glyph);
    expect(paths(word)).toEqual([...glyph, ...brand.wordmark.letters.map(({ d }) => d)]);
    expect(paths(asset("design/brand/masters/wordmark.svg").toString())).toEqual(paths(word));
    expect(paths(asset("design/brand/masters/wordmark-dark.svg").toString())).toEqual(paths(word));
    for (const name of ["mark", "app", "app-dark", "app-tinted", "contact"]) {
      expect(paths(asset("design/brand/masters/" + name + ".svg").toString())).toEqual(glyph);
    }
  });
  it("preserves the mark on dark tabs and provides four native favicon sizes", () => {
    const tab = asset("app/icon.svg").toString();
    expect(tab).toContain("prefers-color-scheme:dark");
    expect(paths(tab)).toEqual(glyph);
    const ico = asset("app/favicon.ico");
    expect(ico.readUInt16LE(4)).toBe(4);
    expect([0, 1, 2, 3].map((i) => ico[6 + i * 16])).toEqual([16, 32, 48, 64]);
  });
  it("keeps the app icon set opaque and the tint source grayscale", () => {
    const folder = "apps/ios/Maya/Resources/Assets.xcassets/AppIcon.appiconset/";
    const catalog = JSON.parse(asset(folder + "Contents.json").toString());
    expect(catalog.images).toHaveLength(3);
    for (const [i, name] of ["AppIcon", "AppIconDark", "AppIconTinted"].entries()) {
      const entry = catalog.images[i];
      expect(entry.filename).toBe(name + ".png");
      expect(entry.appearances?.[0]?.value).toBe([undefined, "dark", "tinted"][i]);
      const bytes = asset(folder + entry.filename);
      expect(bytes.subarray(1, 4).toString()).toBe("PNG");
      expect([bytes.readUInt32BE(16), bytes.readUInt32BE(20)]).toEqual([1024, 1024]);
      // PNG color type 0 is grayscale and 2 is truecolor. Neither carries alpha.
      expect(bytes[25]).toBe(i === 2 ? 0 : 2);
    }
  });
});
