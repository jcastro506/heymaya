/**
 * Rebuild the original folded m without hosted fonts or image services.
 * node design/brand/render.mjs --write   writes only the destinations below
 * node design/brand/render.mjs           checks them without changing files
 */
import assert from "node:assert/strict";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import sharp from "sharp";

const root = fileURLToPath(new URL("../../", import.meta.url));
const brand = JSON.parse(await readFile(new URL("./folded-m.json", import.meta.url), "utf8"));
const { colors, mark, wordmark, icon } = brand;
const assets = "design/brand/masters/";
const native = "apps/ios/Maya/Resources/Assets.xcassets/AppIcon.appiconset/";
const write = process.argv.includes("--write");
let outputs = 0;
async function asset(name, body) {
  const file = resolve(root, name);
  const bytes = Buffer.from(body);
  if (write) {
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, bytes);
  } else {
    assert.ok(bytes.equals(await readFile(file)), name + " needs regeneration");
  }
  outputs++;
}
function ink(body, corner) {
  return (
    '<path class="m" fill="' +
    body +
    '" d="' +
    mark.body +
    '"/><path class="corner" fill="' +
    corner +
    '" d="' +
    mark.corner +
    '"/>'
  );
}
const svg = (bounds, body) =>
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="' + bounds + '" role="img" aria-label="Maya">' + body + "</svg>\n";
const light = ink(colors.purple, colors.coral);
const reverse = ink(colors.paper, colors.peach);
function logo(inverted) {
  const parts = wordmark.letters.map(({ x, d }) => '<path transform="translate(' + x + ')" d="' + d + '"/>').join("");
  return svg(
    wordmark.viewBox,
    '<g transform="' +
      wordmark.mTransform +
      '">' +
      (inverted ? reverse : light) +
      '</g><g fill-rule="evenodd" fill="' +
      (inverted ? colors.paper : colors.ink) +
      '">' +
      parts +
      "</g>",
  );
}
function tile(background, art) {
  return svg(
    icon.viewBox,
    '<rect width="1024" height="1024" fill="' + background + '"/><g transform="' + icon.transform + '">' + art + "</g>",
  );
}
async function png(source, size, monochrome = false) {
  // Set the viewport before rasterization to avoid resampling an existing icon.
  const bytes = Buffer.from(source.replace("<svg ", '<svg width="' + size + '" height="' + size + '" '));
  let bitmap = sharp(bytes);
  if (monochrome) bitmap = bitmap.toColourspace("b-w");
  const rendered = await bitmap.png({ compressionLevel: 9, adaptiveFiltering: false }).toBuffer();
  const info = await sharp(rendered).metadata();
  assert.equal(info.width, size);
  assert.equal(info.height, size);
  if (size >= 180) {
    const flattened = await sharp(rendered)
      .removeAlpha()
      .toColourspace(monochrome ? "b-w" : "srgb")
      .png({ compressionLevel: 9 })
      .toBuffer();
    const final = await sharp(flattened).metadata();
    assert.equal(final.hasAlpha, false);
    assert.equal(final.channels, monochrome ? 1 : 3);
    return flattened;
  }
  return rendered;
}

const regular = tile(colors.purple, reverse);
const dark = tile(colors.ink, reverse);
const tinted = tile("#1f1f1f", ink("#ffffff", "#bcbcbc"));
const contact = tile(colors.wash, light);
const symbol = svg(mark.viewBox, light);
await asset(assets + "mark.svg", symbol);
await asset(assets + "wordmark.svg", logo(false));
await asset(assets + "wordmark-dark.svg", logo(true));
await asset(assets + "contact.svg", contact);
await asset(assets + "contact.png", await png(contact, 1024));
await asset(assets + "app.svg", regular);
await asset(assets + "app-dark.svg", dark);
await asset(assets + "app-tinted.svg", tinted);

// Classic ICO clients get true 16/32/48/64px images. SVG clients can switch
// their foreground color with the tab theme, independently of page styles.
async function ico() {
  const sizes = [16, 32, 48, 64];
  const directory = Buffer.alloc(6 + 16 * sizes.length);
  directory.writeUInt16LE(1, 2);
  directory.writeUInt16LE(sizes.length, 4);
  let start = directory.length;
  const images = [];
  for (const [index, size] of sizes.entries()) {
    const body = await png(symbol, size);
    const offset = 6 + 16 * index;
    directory[offset] = directory[offset + 1] = size;
    directory.writeUInt16LE(1, offset + 4);
    directory.writeUInt16LE(32, offset + 6);
    directory.writeUInt32LE(body.length, offset + 8);
    directory.writeUInt32LE(start, offset + 12);
    start += body.length;
    images.push(body);
  }
  return Buffer.concat([directory, ...images]);
}
await asset("app/favicon.ico", await ico());
await asset(
  "app/icon.svg",
  svg(
    mark.viewBox,
    "<style>@media(prefers-color-scheme:dark){.m{fill:" +
      colors.paper +
      "}.corner{fill:" +
      colors.peach +
      "}}</style>" +
      light,
  ),
);
await asset("app/apple-icon.png", await png(regular, 180));
const icons = [
  ["AppIcon", regular],
  ["AppIconDark", dark, "dark"],
  ["AppIconTinted", tinted, "tinted"],
];
const images = [];
for (const [filename, source, appearance] of icons) {
  const name = filename + ".png";
  await asset(native + name, await png(source, 1024, appearance === "tinted"));
  images.push({
    filename: name,
    idiom: "universal",
    platform: "ios",
    size: "1024x1024",
    ...(appearance ? { appearances: [{ appearance: "luminosity", value: appearance }] } : {}),
  });
}
await asset(
  native + "Contents.json",
  JSON.stringify({ images, info: { author: "xcode", version: 1 } }, null, 2) + "\n",
);

// The native view shares exact path coordinates with the web. This narrow
// parser accepts only the absolute path commands used by the two mark paths.
function swiftPath(data) {
  assert.ok(/^[MLHVCQZ0-9., -]+$/.test(data), "Use absolute path commands for the glyph");
  const tokens = data.match(/[MLHVCQZ]|-?\d+(?:\.\d+)?/g);
  let i = 0,
    x = 0,
    y = 0;
  const take = () => {
    const n = Number(tokens[i++]);
    assert.ok(Number.isFinite(n), "Malformed mark coordinate");
    return n;
  };
  const point = () => {
    x = take();
    y = take();
    return "p(" + x + ", " + y + ")";
  };
  const statements = [];
  while (i < tokens.length) {
    const op = tokens[i++];
    let command;
    if (op === "M") command = "move(to: " + point() + ")";
    else if (op === "L") command = "addLine(to: " + point() + ")";
    else if (op === "H" || op === "V") {
      if (op === "H") x = take();
      else y = take();
      command = "addLine(to: p(" + x + ", " + y + "))";
    } else if (op === "Q") {
      const control = point();
      command = "addQuadCurve(to: " + point() + ", control: " + control + ")";
    } else if (op === "C") {
      const a = point(),
        b = point();
      command = "addCurve(to: " + point() + ", control1: " + a + ", control2: " + b + ")";
    } else if (op === "Z") command = "closeSubpath()";
    else throw new Error("Unsupported command " + op);
    statements.push("      path." + command);
  }
  return statements.join("\n");
}
assert.equal(mark.viewBox, "0 0 96 96");
const swiftSource = [
  "// Generated by design/brand/render.mjs from folded-m.json. Shared by the app and widget.",
  "import SwiftUI",
  "",
  "private struct MayaMarkPath: Shape {",
  "  let corner: Bool",
  "",
  "  func path(in rect: CGRect) -> Path {",
  "    let s = min(rect.width, rect.height) / 96",
  "    func p(_ x: CGFloat, _ y: CGFloat) -> CGPoint {",
  "      CGPoint(x: rect.midX + (x - 48) * s, y: rect.midY + (y - 48) * s)",
  "    }",
  "    var path = Path()",
  "    if corner {",
  swiftPath(mark.corner),
  "    } else {",
  swiftPath(mark.body),
  "    }",
  "    return path",
  "  }",
  "}",
  "",
  "struct MayaMark: View {",
  "  var size: CGFloat = 32",
  "  var body: some View {",
  "    ZStack {",
  "      MayaMarkPath(corner: false).fill(Color(hex: 0x" + colors.purple.slice(1).toUpperCase() + "))",
  "      MayaMarkPath(corner: true).fill(Color(hex: 0x" + colors.coral.slice(1).toUpperCase() + "))",
  "    }",
  "    .frame(width: size, height: size)",
  "    .accessibilityHidden(true)",
  "  }",
  "}",
  "",
  "// Retain the app and widget call sites and the existing shared Xcode source path.",
  "typealias FlowerMark = MayaMark",
  "",
].join("\n");
await asset("apps/ios/Maya/Design/FlowerMark.swift", swiftSource);
console.log((write ? "Rendered " : "Verified ") + outputs + " Maya assets and native sources.");
