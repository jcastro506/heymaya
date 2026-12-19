import { describe, expect, it } from "vitest";
import { PROGRAMS, SOURCE_KIND, type Program } from "../programs";
import { confirms } from "../verification";

const route = (key: string) => PROGRAMS.find((p) => p.key === key)!;
const page = (p: Program) => "<body><p>" + p.anchors.join("</p><p>") + "</p></body>";
const replace = (p: Program, before: string, after: string) => page(p).replace(before, after);

describe("public program evidence", () => {
  it("keeps existing receipts and includes all 24 reviewed routes exactly once", () => {
    expect(SOURCE_KIND).toBe("creator.program.v2");
    expect(PROGRAMS).toHaveLength(24);
    expect(new Set(PROGRAMS.map((p) => p.key)).size).toBe(PROGRAMS.length);
    expect(new Set(PROGRAMS.map((p) => p.url)).size).toBe(PROGRAMS.length);
    expect(PROGRAMS.filter((p) => p.route === "inquiry").map((p) => p.key).sort()).toEqual(["coody", "kgn", "nudi", "suncore", "thryfty"]);
  });

  for (const p of PROGRAMS) {
    it("requires each " + p.key + " cue in body text, independent of cached page metadata", () => {
      const body = page(p);
      expect(confirms(p, "<!doctype html><html><head><title>Creator</title></head>" + body + "</html>")).toBe(true);
      for (const cue of p.anchors) {
        const injected = [
          "<!-- " + cue + " -->",
          '<div data-old="expired > ' + cue + '"></div>',
          '<script type="application/ld+json">{"previous":"' + cue + '"}</script>',
          '<div aria-hidden="true"><div><span>Archived</span></div>' + cue + "</div>",
          "<template><template>Old</template>" + cue + "</template>",
        ].join("");
        expect(confirms(p, replace(p, cue, injected))).toBe(false);
      }
    });

    it("lets a closure on " + p.key + " override the complete positive page", () => {
      for (const status of [
        "No longer accepting applications",
        "We’re no&nbsp;longer <strong>accepting</strong> creator submissions.",
        "Applications are no longer being accepted.",
        "We aren&#x2019;t currently accepting proposals.",
        "Our application window has temporarily been paused.",
        "Program: suspended",
        "We have paused new applications.",
        "Closed to new applicants",
        "Wait-list only",
        "Join our waitlist",
      ]) {
        expect(confirms(p, page(p) + status), status).toBe(false);
      }
    });
  }

  it.each([
    "<span hidden>?</span>",
    "<div hidden='false'><div>Archived</div>?</div>",
    "<div inert><span>?</span></div>",
    "<button disabled>?</button>",
    "<a aria-disabled='TRUE'>?</a>",
    "<section aria-hidden=true>?</section>",
    '<div class="offer d-none">?</div>',
    '<div style="color:red; display: none !important">?</div>',
    '<span style="display&#58;none">?</span>',
    '<div style="opacity:0;">?</div>',
    '<div style="visibility: hidden">?</div>',
    "<div style='content-visibility:hidden'>?</div>",
    "<del>?</del>",
    "<dialog>?</dialog>",
    "<textarea>?</textarea>",
    "<code>?</code>",
    "<svg><text>?</text></svg>",
    "<noscript>?</noscript>",
    "<iframe>?</iframe>",
    "<style>?</style>",
    '<script data-sample="one > two">?</script>',
    "<!-- ? -->",
    "<div hidden><div>?</div>",
  ])("rejects a stale call to action inside %s", (wrapper) => {
    const p = route("recime");
    const cta = p.anchors.at(-1)!;
    expect(confirms(p, replace(p, cta, wrapper.replace("?", cta)))).toBe(false);
  });

  it("keeps visible quoted attributes and conditional region and role exclusions distinct from closed intake", () => {
    const p = route("collective");
    const visible = '<div data-note="a > b, hidden" aria-hidden="false">' + page(p) + "</div>";
    expect(confirms(p, visible + "We cannot accept any applications for exclusively represented models.")).toBe(true);
    expect(
      confirms(
        route("cogni"),
        page(route("cogni")) + "If you live outside these countries we can’t accept your application.",
      ),
    ).toBe(true);
    expect(confirms(p, visible + "We cannot accept new applications.")).toBe(false);
  });

  it("only accepts INKEY’s collapsed threshold in a panel tied to a visible toggle", () => {
    const p = route("inkey");
    const cue = p.anchors.find((s) => s.includes("500"))!;
    const btn = '<button aria-expanded="false" aria-controls="terms">Who can apply?</button>';
    const faq = '<div id="terms" class="js-accordion-content-container" aria-hidden="true">' + cue + "</div>";
    expect(confirms(p, replace(p, cue, btn + faq))).toBe(true);
    expect(confirms(p, replace(p, cue, faq))).toBe(false);
    expect(confirms(p, replace(p, cue, "<div hidden>" + btn + "</div>" + faq))).toBe(false);
    expect(confirms(p, replace(p, cue, btn + faq.replace("terms", "other")))).toBe(false);
    expect(confirms(p, replace(p, cue, btn + faq.replace("aria-hidden", "hidden")))).toBe(false);
  });

  it("allows reviewed entrance animations only on their own sites", () => {
    const twirl = '<div data-w-id="sample" style="opacity:0;transform: translate3d(0, 20px, 0)">';
    const wobo = '<article style="opacity:0;transform:translateY(22px)">';
    for (const p of [route("twirl"), route("wobo"), route("ulta")]) {
      expect(confirms(p, twirl + page(p) + "</div>")).toBe(p.key === "twirl");
      expect(confirms(p, wobo + page(p) + "</article>")).toBe(p.key === "wobo");
      expect(confirms(p, '<div style="opacity:0">' + page(p) + "</div>")).toBe(false);
      expect(confirms(p, '<div style="display:none">' + twirl + page(p) + "</div></div>")).toBe(false);
    }
  });

  it("cannot assemble a false eligibility cutoff from a larger number or a second tier", () => {
    const razer = route("razer");
    for (const changed of [
      "15,000",
      "1,5,000",
      "1&nbsp;5,000",
      "1<strong>5,000</strong>",
      "&#49;5,000",
      "５５,０００",
      "5,000,000",
      "5,000+",
    ]) {
      const body = replace(razer, "5,000", changed) + "<p>5,000 to 99,999 followers</p>";
      expect(confirms(razer, body), changed).toBe(false);
    }
    expect(confirms(razer, replace(razer, "5,000", "5&#44;000"))).toBe(true);
    const numberOnly = { ...razer, anchors: ["500"] };
    expect(confirms(numberOnly, "<p>500 followers</p>")).toBe(true);
    for (const changed of ["1,500", "500k", "500,000", "500&#160;000", "500.5", "500+"])
      expect(confirms(numberOnly, "<p>" + changed + " followers</p>")).toBe(false);
  });

  it("requires the exact reviewed inquiry recipient in context", () => {
    const p = route("coody");
    const email = p.email!;
    expect(confirms(p, replace(p, email, email.replace("@", "&commat;")))).toBe(true);
    for (const suffix of [".example.org", "&#46;example.org", "<span>.example.org</span>", "\u200b.invalid"]) {
      expect(confirms(p, replace(p, email, email + suffix) + "<footer>" + email + "</footer>")).toBe(false);
    }
  });

  it("fails closed on malformed, ambiguous or oversized evidence", () => {
    const p = route("ulta");
    expect(confirms({ ...p, anchors: [] }, page(p))).toBe(false);
    for (const tail of [
      '<div title="unfinished>',
      "<!-- unclosed",
      "<script>never closed",
      "<template>".repeat(130),
      " ".repeat(2_000_001),
    ]) {
      expect(confirms(p, page(p) + tail)).toBe(false);
    }
  });
});
