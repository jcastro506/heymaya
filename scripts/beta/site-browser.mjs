/**
 * Exercise a local production build with a fresh browser profile per visit.
 * Uses no real credentials, site data, installed browser profile or network
 * calls beyond the loopback server. See docs/beta/WEBSITE.md to reproduce.
 */
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { createHmac } from "node:crypto";
import { createServer } from "node:http";
import { once } from "node:events";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { parseArgs } from "node:util";

const options = parseArgs({
  options: {
    base: { type: "string", default: "http://127.0.0.1:3433" },
    out: { type: "string" },
    access: { type: "string", default: "private" },
    stats: { type: "boolean" },
    receiver: { type: "boolean" },
    shots: { type: "boolean" },
    browser: { type: "string", default: "chromium" },
    brand: { type: "boolean" },
  },
}).values;
const origin = new URL(options.base);
assert.equal(origin.protocol, "http:");
assert.equal(origin.hostname, "127.0.0.1");
assert.equal(origin.href, origin.origin + "/");
const base = origin.origin;
const capture = options.out ? resolve(options.out) : null;
if (capture) await mkdir(capture, { recursive: true });
assert.ok(["private", "paused", "store", "beta"].includes(options.access));
const playwright = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || "playwright");
assert.ok(["chromium", "webkit", "firefox"].includes(options.browser));
const browser = await playwright[options.browser].launch({ headless: true });
const external = [];
const failures = [];
const metrics = [];
const paths = ["/", "/support", "/terms", "/privacy", "/join"];
const delivered = [];

// Explicit synthetic fixture only. A local HTTP receiver validates what the
// real Next handler forwards. It does not contact a hosted database.
function receiver() {
  return createServer(async (request, response) => {
    try {
      assert.equal(request.method, "POST");
      assert.equal(request.url, "/api/mutation");
      assert.ok(
        !request.headers.cookie &&
          !request.headers.referer &&
          !request.headers.authorization &&
          !request.headers["x-forwarded-for"],
      );
      const raw = [];
      for await (const chunk of request) {
        assert.ok(chunk.length < 4096 && raw.length < 4);
        raw.push(chunk);
      }
      const { path, args } = JSON.parse(Buffer.concat(raw).toString());
      assert.equal(path, "siteUsage:count");
      assert.equal(args.length, 1);
      const payload = args[0];
      assert.deepEqual(Object.keys(payload).sort(), ["event", "minute", "proof", "slot"]);
      assert.ok(Number.isInteger(payload.minute) && Math.abs(payload.minute - Math.floor(Date.now() / 60000)) <= 1);
      assert.ok(Number.isInteger(payload.slot) && payload.slot >= 0 && payload.slot < 8192);
      const expected = createHmac("sha256", "c3".repeat(32))
        .update(["site.v1", "local", payload.event, payload.minute, payload.slot].join("."))
        .digest("hex");
      assert.ok(expected === payload.proof);
      delivered.push(payload.event);
      response
        .writeHead(200, { "Content-Type": "application/json" })
        .end(JSON.stringify({ status: "success", value: true }));
    } catch {
      failures.push("Local counter rejected a forwarded request");
      response.writeHead(400).end();
    }
  });
}
const sink = options.receiver ? receiver() : null;

async function open({ width = 1280, height = 800, js = true, reduced = false, privacy } = {}) {
  const context = await browser.newContext({
    viewport: { width, height },
    locale: "en-US",
    javaScriptEnabled: js,
    serviceWorkers: "block",
    reducedMotion: reduced ? "reduce" : "no-preference",
    colorScheme: width === 390 ? "dark" : "light",
  });
  await context.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== base) {
      external.push(url.origin);
      return route.abort();
    }
    if (url.pathname === "/api/site-usage") {
      metrics.push({
        name: request.postData(),
        headers: await request.allHeaders(),
        method: request.method(),
        path: url.pathname + url.search,
      });
      if (sink) return route.continue();
      return route.fulfill({ status: 204 });
    }
    return route.continue();
  });
  if (privacy)
    await context.addInitScript((mode) => {
      if (mode === "gpc") Object.defineProperty(navigator, "globalPrivacyControl", { value: true });
      if (mode === "dnt") Object.defineProperty(navigator, "doNotTrack", { value: "1" });
      if (mode === "locked")
        Object.defineProperty(window, "sessionStorage", {
          get: () => {
            throw new Error("disabled");
          },
        });
    }, privacy);
  const page = await context.newPage();
  page.setDefaultTimeout(6500);
  page.on("pageerror", (error) => failures.push(error.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") failures.push(msg.text().slice(0, 200));
  });
  page.on("response", (r) => {
    if (r.status() >= 400) failures.push(new URL(r.url()).pathname + " " + r.status());
  });
  return page;
}

async function load(page, path = "/") {
  const response = await page.goto(base + path);
  assert.equal(response.status(), 200, path);
  assert.equal(response.headers()["referrer-policy"], "no-referrer");
  assert.equal(response.headers()["x-robots-tag"], "noindex, nofollow");
  await page.evaluate(() => document.fonts.ready.then(() => true));
  if (page.url() === base + "/" && !(await page.locator(".sample-edit").count()))
    throw new Error("Landing did not render");
}

async function shot(page, name, selector) {
  if (!capture) return;
  if (selector) await page.locator(selector).evaluate((el) => el.scrollIntoView({ block: "center" }));
  else await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: resolve(capture, name + ".png"), animations: "disabled" });
}

async function layout(page) {
  const result = await page.evaluate(() => {
    const viewport = document.documentElement.clientWidth;
    const errors = [];
    if (document.documentElement.scrollWidth > viewport + 1) errors.push("Horizontal overflow");
    for (const el of document.querySelectorAll(
      ".site-brand,.site-nav,main h1,main h2,main p,.device,.edit-preview,.sample-thread,.primary-action,.nav-action,.plain-action,.playback,.cut-notes button,.site-footer,.site-article summary,.questions summary,.article-note,.opportunity-card,.sample-pitch summary",
    )) {
      const { x, right, height } = el.getBoundingClientRect();
      if (!height) continue;
      // A phone button and chat tails intentionally extend past their own box.
      const decor = el.matches(".device,.sample-thread p");
      const clipped = ["clip", "hidden"].includes(getComputedStyle(el).overflowY);
      if (
        x < -2 ||
        right > viewport + 2 ||
        (!decor && el.scrollWidth > el.clientWidth + 2) ||
        (clipped && el.scrollHeight > el.clientHeight + 2)
      ) {
        errors.push(el.className || el.innerText.substring(0, 26));
      }
    }
    return errors;
  });
  assert.deepEqual(result, [], page.url() + " " + page.viewportSize().width + "px overflow " + result.join(", "));
}

async function responsive() {
  for (const [width, height] of [
    [1440, 900],
    [1280, 800],
    [1024, 768],
    [768, 1024],
    [430, 932],
    [390, 844],
    [320, 640],
  ]) {
    const page = await open({ width, height, reduced: width === 320 });
    await load(page);
    await page.waitForSelector('.sample-edit[data-ready="true"]');
    await shot(page, "home-" + width);
    if ([1440, 390, 320].includes(width)) {
      await shot(page, "edit-" + width, ".edit-preview");
      await shot(page, "today-" + width, ".continuity");
      await shot(page, "opportunity-" + width, ".opportunity-card");
      await page.locator(".sample-pitch summary").click();
      await shot(page, "pitch-" + width, ".sample-pitch");
      await layout(page);
      await page.locator(".sample-pitch summary").click();
      await shot(page, "beta-" + width, "#beta");
      await page.locator("#faq details").first().locator("summary").click();
      await shot(page, "faq-" + width, "#faq");
    }
    await layout(page);
    for (const path of paths.slice(1)) {
      await load(page, path);
      await layout(page);
      if ([1440, 390].includes(width)) await shot(page, path.slice(1) + "-" + width);
    }
    await page.context().close();
    console.log(width + "px × " + height + "px passed on " + paths.length + " pages.");
  }
}

async function interactions() {
  const page = await open();
  await load(page);
  await page.waitForSelector('.sample-edit[data-ready="true"]');
  assert.equal(await page.locator("main h1").count(), 1);
  assert.equal(new URL(await page.locator('link[rel="canonical"]').getAttribute("href")).href, "https://hey-maya.ai/");
  assert.match(await page.locator('meta[name="robots"]').getAttribute("content"), /noindex/);
  assert.equal(await page.locator('meta[property="og:image"]').count(), 1);
  assert.equal(await page.locator('link[rel="apple-touch-icon"]').count(), 1);
  assert.equal(await page.locator('iframe, form, [data-captcha], meta[name="apple-itunes-app"]').count(), 0);
  assert.equal(await page.locator(".site-consent").count(), options.stats ? 1 : 0);

  await page.keyboard.press("Tab");
  assert.equal(await page.locator(":focus").getAttribute("href"), "#main");
  await page.keyboard.press("Enter");
  await page.waitForURL(base + "/#main");
  await page.getByRole("link", { name: "Try a sample edit" }).click();
  await page.waitForURL(base + "/#example");
  const toggle = page.locator(".play-toggle");
  const slider = page.getByRole("slider", { name: "Edit playhead" });
  const notes = page.locator(".cut-notes button");
  assert.equal(await slider.inputValue(), "0");
  assert.equal(await notes.count(), 3);
  await toggle.focus();
  await page.keyboard.press("Space");
  await page.waitForSelector('button[aria-label="Pause edit"]');
  await page.waitForFunction(() => Number(document.querySelector(".playback input").value) > 0.15);
  await page.keyboard.press("Space");
  await page.waitForSelector('button[aria-label="Play edit"]');
  const paused = await slider.inputValue();
  await page.waitForTimeout(160);
  assert.equal(await slider.inputValue(), paused);
  await notes.nth(1).click();
  assert.equal(await notes.nth(1).getAttribute("aria-pressed"), "true");
  assert.equal(await slider.inputValue(), "3");
  await shot(page, "ice", ".edit-preview");
  await notes.nth(2).click();
  assert.equal(await slider.inputValue(), "6.5");
  await shot(page, "pour", ".edit-preview");
  await slider.press("End");
  assert.equal(await slider.inputValue(), "8");
  assert.equal(await toggle.getAttribute("aria-label"), "Replay edit");
  await toggle.click();
  await page.waitForFunction(() => Number(document.querySelector(".playback input").value) < 2);
  await page.waitForSelector('button[aria-label="Replay edit"]', { timeout: 11000 });
  assert.equal(await slider.inputValue(), "8");
  await slider.press("Home");
  assert.equal(await slider.inputValue(), "0");
  assert.equal(await notes.first().getAttribute("aria-pressed"), "true");
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Opportunities" }).click();
  await page.waitForURL(base + "/#opportunities");
  assert.match(await page.locator(".opportunity-card").innerText(), /Fictional example/i);
  assert.equal(await page.locator(".opportunity-card a,.opportunity-card form").count(), 0);
  await page.locator(".sample-pitch summary").press("Enter");
  const subject = page.getByRole("textbox", { name: "Sample subject" });
  const body = page.getByRole("textbox", { name: "Sample email" });
  assert.match(await body.inputValue(), /where would you use the clip/);
  await subject.fill("A second take");
  await body.fill("Testing a different camera angle.");
  await body.press("Enter");
  assert.equal(new URL(page.url()).hash, "#opportunities");
  assert.deepEqual(await page.evaluate(() => [sessionStorage.length, localStorage.length]), [0, 0]);
  await page.locator(".sample-pitch summary").click();
  for (const item of await page.locator("#faq details").all()) {
    await item.locator("summary").press("Enter");
    assert.ok(await item.locator("p").isVisible());
  }
  await page.getByRole("link", { name: "Get support" }).click();
  await page.waitForURL(base + "/support");
  await page.getByRole("link", { name: "ask a person" }).click();
  await page.waitForURL(base + "/support#contact");
  await page.getByRole("link", { name: "what gets removed" }).click();
  await page.waitForURL(base + "/privacy#retention");
  await page.locator(".site-footer").getByRole("link", { name: "Terms" }).click();
  await page.waitForURL(base + "/terms");
  await page.locator(".paid-details summary").click();
  assert.match(await page.locator(".paid-details p").innerText(), /\$/);
  await page.locator(".site-nav .nav-action").click();
  await page.waitForURL(base + "/join");
  await load(
    page,
    "/join?where=ignore&code=discard&next=https%3A%2F%2Funtrusted.invalid&redirect=%2F%2Funtrusted.invalid#private",
  );
  assert.equal(await page.locator('a[href*="untrusted.invalid"],[href*="discard"]').count(), 0);
  assert.doesNotMatch(await page.locator("main").innerText(), /discard|ignore/);
  assert.equal(await page.locator("input:not([type=checkbox]),form,meta[http-equiv=refresh]").count(), 0);
  await page.waitForTimeout(160);
  assert.equal(new URL(page.url()).pathname, "/join");
  const action = page.locator(".download .primary-action");
  if (options.access === "private" || options.access === "paused") {
    assert.equal(await action.count(), 0);
    assert.equal(await page.locator(".install-qr").count(), 0);
    assert.match(
      await page.locator("article").innerText(),
      options.access === "paused" ? /invitations are paused/ : /private installation link/,
    );
  } else {
    const href = await action.getAttribute("href");
    assert.match(
      href,
      options.access === "store"
        ? /^https:\/\/apps\.apple\.com\/[^?#]*\/id[0-9]+$/
        : /^https:\/\/testflight\.apple\.com\/join\/[a-z0-9]+$/i,
    );
    assert.equal(await action.getAttribute("referrerpolicy"), "no-referrer");
    assert.ok(await page.locator(".install-qr svg").isVisible());
    await page.setViewportSize({ width: 390, height: 844 });
    assert.ok(!(await page.locator(".install-qr").isVisible()));
    assert.ok(await action.isVisible());
  }
  assert.deepEqual(await page.context().cookies(), []);
  assert.deepEqual(metrics, []);
  await page.context().close();

  const mobile = await open({ width: 390, height: 844, reduced: true });
  await load(mobile);
  await mobile.locator(".cut-notes button").last().click();
  const motion = await mobile.locator(".edit-frame .milk-waves").evaluate((el) => getComputedStyle(el).transform);
  assert.equal(motion, "none");
  await mobile.locator(".site-nav .nav-action").click();
  await mobile.waitForURL(base + "/join");
  await mobile.locator(".site-nav .nav-action").click();
  await mobile.waitForURL(base + "/support");
  await mobile.context().close();

  const basic = await open({ js: false, width: 390, height: 844 });
  await load(basic);
  assert.ok(await basic.locator(".cut-notes").isVisible());
  assert.ok(!(await basic.locator(".playback").isVisible()));
  await basic.locator(".sample-pitch summary").click();
  assert.ok(await basic.getByRole("textbox", { name: "Sample email" }).isVisible());
  await basic.locator("#faq details summary").first().click();
  assert.ok(await basic.locator("#faq details p").first().isVisible());
  await basic.locator(".site-nav .nav-action").click();
  await basic.waitForURL(base + "/join");
  assert.ok(await basic.locator("article h1").isVisible());
  await basic.context().close();
  console.log("Player, keyboard, mobile, reduced motion, support, billing and script-free journeys passed.");
}

async function consent() {
  for (const privacy of ["dnt", "gpc", "locked"]) {
    const page = await open({ privacy });
    await load(page);
    await page.locator(".site-consent summary").click();
    await page.getByText("Your browser keeps this off.").waitFor();
    assert.equal(await page.locator(".site-consent input").count(), 0);
    await page.locator(".cut-notes button").last().click();
    await page.context().close();
  }
  assert.deepEqual(metrics, []);
  const off = await open();
  await load(off);
  await off.locator(".site-consent summary").click();
  const offBox = off.locator(".site-consent input");
  assert.equal(await offBox.isChecked(), false);
  const firstResponse = off.waitForResponse((r) => r.url() === base + "/api/site-usage");
  await offBox.check();
  assert.equal((await firstResponse).status(), 204, "A browser opt-in must reach the same-origin handler.");
  await offBox.uncheck();
  await off.locator(".cut-notes button").first().click();
  await load(off, "/join");
  await off.context().close();
  assert.deepEqual(
    metrics.map((m) => m.name),
    ["visit"],
  );
  metrics.length = 0;

  const page = await open();
  await page.context().addCookies([{ name: "synthetic", value: "private", url: base }]);
  await load(page);
  await page.locator(".site-consent summary").click();
  await page.locator(".site-consent input").check();
  const notes = page.locator(".cut-notes button");
  await notes.first().click();
  await notes.last().click();
  await load(page);
  await notes.first().click();
  await load(page, "/join?code=discard");
  await page.locator(".site-consent input:enabled").waitFor({ state: "attached" });
  assert.ok(await page.locator(".site-consent input").isChecked());
  const handoff = ["store", "beta"].includes(options.access);
  if (handoff) {
    // Exercise the real React handler but never follow a marketplace URL.
    const action = page.locator(".download .primary-action");
    await action.evaluate((el) => el.addEventListener("click", (event) => event.preventDefault()));
    await action.click();
    await action.click();
  }
  await page.waitForTimeout(150);
  assert.deepEqual(
    metrics.map((m) => m.name),
    ["visit", "try_edit", "access", ...(handoff ? ["install"] : [])],
  );
  for (const item of metrics) {
    assert.equal(item.method, "POST");
    assert.equal(item.path, "/api/site-usage");
    assert.equal(item.headers.origin, base);
    assert.equal(item.headers["x-maya-opt-in"], "yes");
    assert.equal(item.headers.cookie, undefined);
    assert.equal(item.headers.referer, undefined);
  }
  await page.context().close();
  if (sink) {
    assert.deepEqual(delivered, ["visit", ...metrics.map((m) => m.name)]);
    console.log("The real Next handler forwarded only signed actions to the loopback receiver.");
  }
  console.log("Opt-in, opt-out, browser privacy, deduplication and credential-free event bodies passed.");
}

/** Render the original illustration and wordmark to static, shareable assets.
 * This does not call an image service or depend on a native screenshot. */
async function brandAssets() {
  assert.ok(capture, "--brand needs --out");
  const page = await open({ width: 1200, height: 630 });
  await load(page);
  await page.addStyleTag({
    content: [
      "body{background:#fcfbf8}",
      ".site-nav{position:absolute;top:60px;left:64px;padding:0!important}",
      ".maya-site .site-brand{font-size:48px}",
      ".maya-site .site-brand .flower{width:54px;height:54px}",
      ".site-nav nav,.site-nav .nav-action,.hero-actions,.hero-kicker,.hero-text .fine{display:none!important}",
      ".maya-site .site-hero{width:1072px;height:630px;padding:0}",
      ".maya-site .hero-text{padding:76px 0 0}",
      ".maya-site .hero-text h1{font-size:79px;margin:0 0 36px}",
      ".maya-site .hero-lede{font-size:31px;max-width:17.5em;font-weight:550;text-wrap:balance}",
    ].join("\n"),
  });
  await page.locator(".hero-lede").evaluate((el) => {
    el.textContent = "Plan your first post with Maya on iPhone and in Messages.";
  });
  await page.screenshot({ path: resolve(capture, "opengraph-image.png") });
  const svg = await page.locator(".site-nav .flower").evaluate((el) => {
    const clone = el.cloneNode(true);
    clone.removeAttribute("class");
    clone.removeAttribute("aria-hidden");
    clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    clone.querySelector("path").setAttribute("fill", "#ff795f");
    return clone.outerHTML;
  });
  await writeFile(resolve(capture, "icon.svg"), svg + "\n");
  async function icon(size, background) {
    await page.setViewportSize({ width: size, height: size });
    await page.evaluate(
      ({ svg, background }) => {
        document.head.replaceChildren();
        document.body.style.cssText =
          "margin:0;background:" + background + ";display:grid;place-items:center;height:100vh";
        document.body.innerHTML = svg;
        document.querySelector("svg").style.width = background === "transparent" ? "100%" : "83%";
      },
      { svg, background },
    );
    return page.screenshot({ omitBackground: true });
  }
  await writeFile(resolve(capture, "apple-icon.png"), await icon(180, "#fcfbf8"));
  const png = await icon(64, "transparent");
  const header = Buffer.alloc(22);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(1, 4);
  header[6] = header[7] = 64;
  header.writeUInt16LE(1, 10);
  header.writeUInt16LE(32, 12);
  header.writeUInt32LE(png.length, 14);
  header.writeUInt32LE(22, 18);
  await writeFile(resolve(capture, "favicon.ico"), Buffer.concat([header, png]));
  await page.context().close();
}

try {
  if (sink) {
    assert.ok(options.stats, "--receiver requires --stats");
    sink.listen(3444, "127.0.0.1");
    await once(sink, "listening");
  }
  if (options.brand) await brandAssets();
  else {
    await responsive();
    assert.deepEqual(metrics, []);
    if (!options.shots) {
      await interactions();
      if (options.stats) await consent();
      else assert.deepEqual(metrics, []);
    }
  }
  assert.deepEqual(external, []);
  assert.deepEqual(failures, []);
} finally {
  sink?.close();
  await browser.close();
}
