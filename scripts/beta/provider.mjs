/**
 * A counted ScrapeCreators stand-in on loopback. Nothing is forwarded.
 * Generated TikTok-shaped posts and failures exercise the real HTTP client.
 */
import { createServer } from "node:http";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
// Optional restartable request tally. Store only endpoint + a digest and
// the synthetic cohort, never headers, query strings or request bodies.
const run = process.argv[2];
if (run && !/^[a-z0-9-]{3,50}$/.test(run)) throw Error("Expected a short test run name");
const ledger = run ? join(tmpdir(), "maya-fixture-" + run + ".ndjson") : null;
const log = new Map();
function count(key) {
  log.set(key, (log.get(key) ?? 0) + 1);
}
if (ledger && existsSync(ledger)) {
  for (const line of readFileSync(ledger, "utf8").split("\n")) if (line) count(JSON.parse(line));
}
const id = (key) => String(BigInt("0x" + createHash("sha256").update(key).digest("hex").slice(0, 15)) + 7000000000000000000n);
function sample(handle, prefix, i, hours, views, caption, clip) {
  const postId = id(prefix + ":" + i);
  return {
    aweme_id: postId,
    author: { unique_id: handle },
    create_time: Math.floor(Date.now() / 1000 - hours * 3600),
    desc: caption,
    share_url: "https://www.tiktok.com/@" + handle + "/video/" + postId,
    music: { id_str: clip },
    video: { duration: 18000 },
    statistics: {
      play_count: views,
      comment_count: Math.ceil(views / 400),
      share_count: Math.ceil(views / 120),
      digg_count: Math.ceil(views / 20),
    },
  };
}
const server = createServer((req, res) => {
  const url = new URL(req.url, "http://127.0.0.1:43171");
  const respond = (value, status = 200) => {
    res.writeHead(status, {
      "content-type": "application/json",
      "cache-control": "no-store",
      ...(status === 429 ? { "retry-after": "0" } : {}),
    });
    res.end(JSON.stringify(value));
  };
  if (url.pathname === "/counts") {
    let total = 0;
    const byPath = {};
    const retries = {};
    for (const [key, n] of log) {
      if (!key.includes(url.searchParams.get("filter") || "")) continue;
      total += n;
      const path = key.split("?")[0];
      byPath[path] = (byPath[path] || 0) + n;
      if (n > 1) retries[n] = (retries[n] || 0) + 1;
    }
    return respond({ total, byPath, retries });
  }
  if (req.headers["x-api-key"] !== "local-only") return respond({ error: "local test requests only" }, 403);
  const key = url.pathname + url.search;
  const account = url.pathname === "/v3/tiktok/profile/videos";
  const search = url.pathname === "/v1/tiktok/search/keyword";
  const term = url.searchParams.get(account ? "handle" : "query") ?? "";
  if (!account && !search) return respond({ error: "unknown provider path" }, 400);
  const batch = account ? (term.match(/^qa(?:high|low|distinct|gone|empty|slow|retry|busy|credit)/)?.[0] ?? "other") : "topic";
  const logKey = url.pathname + "?" + batch + ":" + id(key);
  count(logKey);
  if (ledger) appendFileSync(ledger, JSON.stringify(logKey) + "\n", { mode: 0o600 });
  const clip = id(term);
  if (term.includes("qagone")) return respond({ error: "not_found" }, 404);
  if (term.includes("qacredit")) return respond({ error: "out of credits" }, 402);
  if (term.includes("qabusy")) return respond({ error: "too many requests" }, 429);
  if (term.includes("qaretry") && log.get(logKey) === 1) return respond({ error: "temporarily unavailable" }, 503);
  if (term.includes("qaempty")) return respond({ aweme_list: [], credits_charged: 1 });
  if (account) {
    const quiet = term.includes("idle");
    const posts = Array.from({ length: 10 }, (_, i) =>
      sample(
        term,
        key,
        i,
        (quiet ? 24 * 30 : 3) + 24 * i,
        i ? 450 + i * 20 : 8100,
        "Getting ready for an early run, part " + (i + 1),
        clip,
      ),
    );
    posts.push(sample(term, key, 12, 2, 450000, "#ad paid partnership with @example", clip));
    return setTimeout(() => respond({ aweme_list: posts, credits_charged: 1 }), term.includes("qaslow") ? 1500 : 12);
  }
  if (search) {
    const region = url.searchParams.get("region") ?? "US";
    const posts = Array.from({ length: 5 }, (_, i) =>
      sample(
        "qa" + region.toLowerCase() + i,
        key,
        i,
        4 + i * 12,
        12000 + i * 101,
        i === 3 ? "#sponsored" : term + " first steps",
        i < 2 ? clip : id(term + i),
      ),
    );
    return setTimeout(() => respond({ data: posts.map((aweme_info) => ({ aweme_info })), credits_charged: 1 }), 18);
  }
  return respond({ error: "unknown provider path" }, 400);
});
server.listen(43171, "127.0.0.1", () => console.log("Maya test provider listening on loopback port 43171"));
