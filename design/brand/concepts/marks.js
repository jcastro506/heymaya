/**
 * Maya identity studies. All geometry is original and stored in SVG user units.
 * Standalone browser script and CommonJS module. No fonts, external SVG links,
 * masks or IDs are required to render the artwork.
 */
const MayaMarks = (() => {
  const colors = Object.freeze({
    plum: "#6345aa",
    ink: "#29233f",
    paper: "#fffdf8",
    apricot: "#ff795f",
    pale: "#f0eafa",
    sunlit: "#ffae91",
  });

  // Each mark occupies the same 96-unit square. The primary shape must read
  // without a secondary color. The tonal separation is optional at every size.
  const glyphs = {
    fold: [
      "M6 66V24Q6 18 12 18H23V26C27 19 34 16 41 16Q51 16 56 25C61 18 67 16 73 16C84 16 91 24 91 38V57L74 76Q71 79 71 75V40Q71 32 65 32Q58 32 58 41V64C58 70 54 74 48 74C42 74 38 70 38 64V40Q38 32 32 32Q25 32 25 41V64C25 70 21 74 15 74Q6 74 6 66Z",
      "M77 81L91 65V78Q91 83 86 83H78Q75 83 77 81Z",
    ],
    splice: [
      "M7 71V36C7 19 18 9 35 9H75Q81 9 77 14L51 41Q44 49 33 49H29L12 73Q7 79 7 71Z",
      "M89 25V60C89 77 78 87 61 87H21Q15 87 19 82L45 55Q52 47 63 47H67L84 23Q89 17 89 25Z",
    ],
    wren: [
      "M6 27L27 42C35 47 41 43 42 34C43 20 52 12 64 12C75 12 82 20 82 34V50C82 72 69 84 48 84C26 84 10 70 7 48L3 29Q2 24 6 27ZM61 28A5 5 0 1 0 71 28A5 5 0 1 0 61 28ZM24 54C38 69 61 69 63 43Q52 55 24 54Z",
      "M86 26L96 34L86 40Z",
    ],
  };

  // One lowercase lockup. Round single-storey a, a curved y descender and
  // an interrupted terminal echo the optical weight of the symbol.
  const m =
    "M2 47V4Q2 2 4 2H16V9C19 3 24 1 30 1C37 1 41 4 43 9C47 3 52 1 59 1C68 1 74 7 74 18V48H59V22Q59 13 52 13Q45 13 45 23V48H30V22Q30 13 24 13Q17 13 17 23V48H3Q2 48 2 47Z";
  const a =
    "M35 3H49V48H35V42Q31 49 22 49C9 49 1 39 1 25S9 1 22 1Q31 1 35 8ZM35 25C35 18 31 13 25 13S16 18 16 25S19 37 25 37S35 32 35 25Z";
  const y = "M0 3H16L26 32L35 3H50L32 51C28 62 23 67 12 67H3V55H10Q17 55 19 48Z";

  const validate = (id) => {
    if (!Object.hasOwn(glyphs, id)) throw new TypeError("Unknown Maya study");
  };
  function path(d, fill, x = 0) {
    return (
      '<path fill-rule="evenodd" fill="' +
      fill +
      '" d="' +
      d +
      '"' +
      (x ? ' transform="translate(' + x + ')"' : "") +
      "/>"
    );
  }
  function svg(body, width, height, label) {
    return (
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' +
      width +
      " " +
      height +
      '" role="img" aria-label="' +
      label +
      '">' +
      body +
      "</svg>"
    );
  }
  function shape(id, mode = "color") {
    validate(id);
    const primary = { color: colors.plum, reverse: colors.paper, mono: "#141217", white: "#ffffff" }[mode];
    if (!primary) throw new TypeError("Unknown color mode");
    const accent = mode === "color" ? colors.apricot : mode === "reverse" ? colors.sunlit : primary;
    return path(glyphs[id][0], primary) + path(glyphs[id][1], accent);
  }
  function lettering(ink) {
    return path(m, ink) + path(a, ink, 77) + path(y, ink, 128) + path(a, ink, 178);
  }
  function mark(id, mode) {
    return svg(shape(id, mode), 96, 96, "Maya");
  }
  function wordmark(reversed = false) {
    return svg(lettering(reversed ? colors.paper : colors.ink), 229, 68, "Maya");
  }
  function lockup(id, mode = "color") {
    const ink = mode === "color" ? colors.ink : mode === "mono" ? "#141217" : colors.paper;
    if (id === "fold") {
      const first = '<g transform="translate(-3 -12) scale(.81)">' + shape(id, mode) + "</g>";
      return svg(first + path(a, ink, 75) + path(y, ink, 126) + path(a, ink, 176), 227, 68, "Maya");
    }
    return svg(shape(id, mode) + '<g transform="translate(111 18)">' + lettering(ink) + "</g>", 341, 96, "Maya");
  }
  function icon(id, mode = "color") {
    const dark = mode === "reverse" || mode === "white";
    const mono = mode === "mono" || mode === "white";
    const ground = mono ? (dark ? colors.paper : colors.ink) : dark ? colors.ink : colors.plum;
    const face = mono ? (dark ? "mono" : "white") : "reverse";
    // The system applies the app icon mask. This source remains full bleed.
    return svg(
      '<path fill="' +
        ground +
        '" d="M0 0H1024V1024H0Z"/><g transform="translate(128 128) scale(8)">' +
        shape(id, face) +
        "</g>",
      1024,
      1024,
      "Maya app",
    );
  }
  return Object.freeze({ ids: Object.keys(glyphs), mark, wordmark, lockup, icon });
})();

if (typeof module !== "undefined") module.exports = MayaMarks;
