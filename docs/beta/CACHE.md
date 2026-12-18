# What Maya should look up once

## Decisions before implementation

Two running creators may follow the same coach. One has five minutes and wants to stay off camera. The other is editing footage. Read the coach’s recent posts once. Keep who followed them private. Compute an observation once for a given post and snapshot. Each creator can receive a different recommendation, or none. If the first creator removes the coach while the work is queued, skip that delivery path.

Use the exact public source as the sharing boundary. For topical discovery use a normalized search phrase, market, window and sort. A small reviewed set of spelling variants can use the same discovery search. A marathon and a sprint are different searches. Being in the same niche gives no access to another person’s prompts, subscriptions, projects, outcomes or private analytics. Keep the judgment about what is worth interrupting someone for with that person. Do not infer a city or market from someone’s appearance or private calendar.

## Audit at 5c60cd14

- The paid read registry had 20+ typed operations, normalized keys, expiration, a 90-second claim, a credit ledger, recorded fixtures and outage drills. The sampler grouped exact handles and the sweep grouped exact keywords. Shared trends and private draft analysis already existed.
- The private flag on following and collections was unused. Reads shared a namespace with fixtures. The page-one wrapper sent only a handle, but sort, job names and six-hour slots produced different keys. Setup bought the same page twice. Caller-provided cursors were ignored.
- Failed refresh extended the old payload’s apparent validity. A waiting caller could bypass the failure cooldown. A timed-out worker could replace a newer worker’s answer. No cache cleanup job. Metadata and comments stayed current for seven days, including signed delivery URLs.
- Reading a cached page again could write an additional observation, stamp fresh metrics on older data and feed the result into baselines. The watchlist reader collected all subscriptions and loaded a full creator row for each owner, even for a single-creator request. A hot account could produce arbitrarily large scheduled arguments and serial work. A topic sweep used the same US default for everyone. A public clip in chat could be analyzed again for each person.

## Implementation order and release tests

1. Source-level keys, tenant partition, expiry by intent, truthful observed time, retry cooldown, versioned writes, scrub and expiry. Fixtures, drills and public reads stay separate. Old unscoped private keys become unreachable immediately.
2. Public clip reuse with a constrained description tied to a confirmed public post and a version of the prompt/model. Recheck public metadata before reuse. Never store a private draft, a raw video, a user’s question or individual judgments in the shared answer. Keep a private draft cache and own-post observations separate.
3. Bounded watchlist and keyword discovery with a conservative equivalence policy, paging through both high and low overlap. Use actual observation times and recheck recipient eligibility. Client-facing outcomes remain private. No new notification category.
4. Exercise contention, retries, data isolation, privacy changes, deletion, quota, cost attribution and several distributions of real requests using local fixtures. Compare saved calls with a naive model and the prior implementation separately. Review the measured cost drivers before pricing the membership.

The [ScrapeCreators terms](https://scrapecreators.com/terms) allow commercial processing and place responsibility for other platforms’ terms and applicable law on the customer. The provider has its own [data retention practices](https://scrapecreators.com/privacy). Confirm TikTok rights, data-processing terms and private-beta disclosures before inviting creators. [Convex pagination](https://docs.convex.dev/database/pagination) and [scheduling limits](https://docs.convex.dev/scheduling/scheduled-functions) inform the batch design. Keep batches small enough to handle changes while work is queued.

## Source policy in code

A slot chooses the maximum age a reader accepts. It never identifies a different public page. Reuse is measured from successful observation, independent of bucket boundaries. An empty page lives at most 30 minutes. The keyed cache is server-internal.

| Source | Maximum useful age | Who can reuse it |
| --- | --- | --- |
| Public account page | 15 min for direct comparison, 1 h at setup or own readback, 6 h for regular watching, 24 h for inactive accounts and explicit older pages | Same platform, normalized handle and cursor. One public page cannot establish all-time performance. |
| Public profile | 24 h | Same handle on same platform |
| Public post with signed URL | 15 min if new, age unknown or refreshing metrics, otherwise 2 h | Same verified TikTok permalink. Drop tracking parameters. A failed media URL can request one replacement of the specific fetched version. |
| Third-party TikTok video observations | 24 h for the craft notes, always require matching public metadata under 15 minutes old | Versioned by source ID, platform, author, publish time, caption, duration, prompt and model pair. A shared observation contains no answer, requesting creator, message, profile, stats, caption, media bytes, URL or private upload. |
| Own work | Reuse a completed observation of that same post inside its owner’s account while the post remains in their library. Draft retention is independent. | Require the same owner and post on read and write. Upgrade a partial observation in place. |
| Transcript / comments | 7 days for nonempty transcript, 15 min if empty / 2 h for comments | Same public post. Never use text as proof of a watch. |
| TikTok search / trending feed | 24 h, yesterday-only search 6 h / 6 h | Same normalized terms, operation, market, window and sort as applicable |
| Sound details and related videos | 24 h | Same sound ID, separate operations |
| Following / collections | 24 h / 6 h | Owner required, opaque key, no raw request in params, purged with the creator. No private replay. |
| Failure | 2 minutes, 24 h for a specific missing source | Same partition. Failure cannot return an older success. |

Recorded fixtures, spec examples, outage tests and live reads use distinct keys. A two-minute claim covers vendor retries. Concurrent readers check the result with bounded jitter, without writing a mutation on every poll. Late completions cannot update someone else's lease. Real usage remains billable even if the result lost its lease. The paid API returns the same normalized fields to the first and later readers. Apply an encoded-byte limit to large arrays. Physical expiry uses five-minute batches with a cap of 1,000 entries per cycle. Logical expiry is immediate regardless of cleanup timing. Monitor backlog before increasing load.

First check on the branch. Eight simultaneous reads across two users, different job names and casing produced one fixture call. A second cursor produced one additional call. Verified strict reader refresh, negative cooldown, fencing, mixed Unicode sizes, separate owners, purge and fixture isolation. 1,771 tests passed across 221 suites, two pre-existing skips. No external load generated.

## Who gets which results

The watch job reads up to 160 subscriptions from the active TikTok index at a time. It groups by canonical account, schedules up to 20 accounts per batch and applies results to at most 32 subscription rows per write. A group spanning pages shares its public read and its computed ranking. Queued work checks current membership before a paid read and again in the transaction that saves private results. A fresh reread cannot backdate a newer sample. An account quiet for 21 days moves to daily checks. A missing account requires confirmation on a later day before automatic removal.

The daily search job groups a page of 64 profiles on a single public query. It uses two main interests and two rotating slots from the first eight validated topics. Across three days all eight get a turn. When there are fewer, spend less. Case, spacing, a leading hashtag and a short list of known spelling variants can match. Keep different languages, distinct subjects and sports separate. Exclude generic tags and obvious contact details. Validate topics again before publishing. The roster, sound recommendations, engagement and benchmarks now use indexed reads of the creator's actual sources. Require corroboration within the appropriate search or watched set. Remove paid, stale, repeated and unidentifiable posts from comparisons. One creator can get a different recommendation, or none at all, from the same raw fact.

The app's **Filming & memory** screen lets the creator choose where topic searches run. A direct text such as “Use Canada for my topic searches” changes the same setting. Automatic uses a timezone mapping with a US fallback. It says nothing about where a user lives. The [keyword endpoint](https://docs.scrapecreators.com/v1/tiktok/search/keyword/) uses a regional proxy and may return posts from other places. The [profile endpoint](https://docs.scrapecreators.com/v3/tiktok/profile/videos/) can miss posts. Never infer origin, local popularity or a complete publication history.

If the provider returns a final rate limit, reuse valid data and hold cold requests across sources for at least one minute, extending to the indicated retry time up to an hour. A credit failure holds them for ten minutes. A balance check can still run. Isolate fixtures and injected faults. Index one observation per post and source. Keep the newest measured sample, deduplicate across source matches at consumption and expire observations after 30 days. The maximum age for use in a weekly comparison is seven days from posting.

### Operational checks

- Run internal `scout/discovery:report` with a start time in milliseconds as `since`. Optionally set `until` (exclusive). When incomplete, repeat with the same bounds and the returned cursor. Excludes setup, creator-specific requests and drills. One group successfully serving 100 subscriptions on a miss counts as 99 saved requests. A later group serving 20 more on a hit saves 20. Missing and failed reads count as no savings. This comparison uses one uncached request per subscription. It is **not** an incremental saving versus the old group-by-handle implementation. Reconcile actual billed units using `costEvents`.
- Rate of cache hits, number of successful calls and subscription coverage answer different questions. Count saved results too. In the first rehearsal the test server returned wrapped posts in a different envelope. Sixteen searches succeeded at the HTTP layer and zero usable results landed. The parser now handles flat and wrapped entries across envelopes. A nonempty page with no usable IDs cannot remain a hit. An actually empty page is allowed and expires early.
- Run `npm run test:ci` for contention, deletion, queued unsubscribe, market changes, overlarge pages, cooldowns, malformed responses, shifts in time and duplicate processing. Browser, messaging and real vendor tests are separate.

See the [multi-cohort rehearsal](SCALE.md) for the counts from actual scheduled work, outcomes and limits of this test.

### Running a disposable backend

Start `node scripts/beta/provider.mjs` and `node scripts/beta/local-backend.mjs start` in separate terminals. The latter creates a temporary copy, using [anonymous local development](https://docs.convex.dev/cli/deploy-key-types), with its own home, empty auth providers and no cron schedule. It prints the directory. Do not reuse a deployment or copy any project secrets. Set `DIR` to this temporary directory and run from the project root.

```sh
node scripts/beta/local-backend.mjs cli "$DIR" env set --from-file "$PWD/scripts/beta/local/defaults"
node scripts/beta/local-backend.mjs cli "$DIR" run qaScale:seed '{"cohort":"high","creators":2500}'
node scripts/beta/local-backend.mjs cli "$DIR" run qaScale:dispatch '{"cohort":"high"}'
```

Save the returned `started` time. Use `qaScale:check` with that value as `since` to follow scheduled work, then `qaScale:audit` with `cohort` and the start time as `now` to check saved signals, recipients, ads, messages and the independent request counter. Repeat seed, dispatch and audit with `low` and `distinct`. The first run uses the real watch and search clocks. Later cohorts isolate watchlist overlap on the same backend by filtering the production index pages for that cohort before scheduling production workers. Stop both processes when done. Local elapsed time measures the test machine and simulator only.

### Linked examples · checked December 17, 2026

Maya verifies the canonical permalink, post ID and handle. A missing, restricted or different source cannot unlock an older observation or its transcript. The public path also needs explicit public status, playable media, duration and a recent post detail. If visibility is unknown the current request can be inspected in isolation. An explicit restriction blocks it. A change that has not reached the detail cache yet can take up to 15 minutes to be noticed. Public notes have a one-day limit, including if a creator requests the post again at hour 23. Profiles, answers and fit are composed separately. A public observation is never the creator's personal critique.

The reusable description has a dedicated prompt and a small validated schema for visible opening, major changes, rough editing technique and pacing. Times must be within the file. Remove identifiers, URLs and free-form model properties before saving, and validate again when serving. This reduces risk. Filtering cannot guarantee perfect recognition of personal details in arbitrary video. Do not make private media eligible or use a common model output for different creators' judgments. A late media worker cannot publish after another worker replaced its claim. Renew a rejected CDN URL once against the same version. A waiter can receive an honest delay while the first watch is in progress.

| Exercise | Observed result |
| --- | --- |
| Live ScrapeCreators post detail only | Two synthetic owners requested the same published TikTok with different referral parameters. One cold, one warm, one external call. The record qualified for sharing. The first run used a 10-credit estimate. With the receipt fix the provider confirmed **one** credit on a repeat run, $0.00188 at the configured rate. [Standard metadata](https://docs.scrapecreators.com/v2/tiktok/video/) omits the optional permanent download. A reported zero is recorded as zero. No media downloaded or forwarded. |
| Live Gemini on original eight-second blocks, controlled metadata and media transport | Two owners, one inference, one cache row, no message. The previous alias used 739 input and 698 output tokens, $0.00317175 estimated. Explicit 3.8 Flash with low thinking used 739 and 298, $0.00167175. One sample each cannot predict average savings. |
| Live Gemini Files API on the same small draft | Forced the upload path. The direct model described the opening and ending, the ledger assigned a private eight-second watch, $0.00092475 estimated. Provider deletion succeeded and access failed on follow-up. This does not prove a large upload on a real phone. |
| Local races and safety | Four simultaneous requests across two accounts produced one watch. Changed stats did not force another watch. Changed caption did. Tested restriction, missing source, signed URL failure, faulty reply, post removal, unsupported fields and model fallback. |

Only run explicit paid checks with a development key. They use disposable local databases and fixed inputs. Each command names one check. The app does not require these tests to run.

```sh
npx vitest run --config tests/beta/live.config.ts tests/beta/metadata.live.ts
npx vitest run --config tests/beta/live.config.ts tests/beta/publicWatch.live.ts
npx vitest run --config tests/beta/live.config.ts tests/beta/fileWatch.live.ts
```

The last two require ffmpeg and ffprobe. Google's [Files API](https://ai.google.dev/gemini-api/docs/files) also removes files automatically after 48 hours. Maya tries to remove the temporary vendor reference after the final attempt and on failed processing. A crash or a failed removal can still leave the copy until provider expiry. This is separate from the creator's project and storage retention.

## From a public search to one person's idea · December 18

For a verified public video whose default stream exceeds the 19 MiB watch limit, the [TikTok reader](../../convex/integrations/scrapeCreators/platforms/tiktok.ts) can select one smaller rendition from the [same public detail response](https://docs.scrapecreators.com/v2/tiktok/video/). It requires the same media ID, a positive byte count within the limit and an HTTPS TikTok CDN address. It favors the best resolution up to the original, breaking ties on size. Existing limits still apply to the bytes actually received. This adds no lookup, transcoding or extra cached address. Restricted posts remain unavailable.

Screen first. [Scout](../../convex/scout/scout.ts) uses at most two distinct candidate TikToks per active pilot day, across public account breakouts, topics, sounds and exploratory posts. Each non-preview attempt reserves one slot before I/O, including a hit or a failed read. A group using one sound earns no extra slots. A rejected writer or an unavailable reviewer cannot create a lower-quality replacement in the background library.

The [public viewer](../../convex/scout/viewer.ts) checks an exact TikTok URL, post and owner. Discovery requires a public, non-simulated receipt under 15 minutes old, a known duration up to 150 seconds and an eligible caption. No private fallback. The 24-hour reusable observation includes a neutral opening, intervening actions and an ending if visible. Its fingerprint includes the public identity, publish time, duration, caption, watch prompt and model versions. A price, reaction or result for the creator cannot be inferred from the clip.

Only the private writer sees a creator's style and constraints. A selected idea must cite a fragment in that particular sequence, have a new opening, first action and payoff, and pass a separate critic. The saved shot plan is under review too. Code appends just the canonical source. For the creator's own welcome or weekly idea, [the owner-only path](../../convex/calendar/creatorBriefs.ts) can instead use prior authorized watches. It checks identity, permission and footage again before saving. No footage is edited.

The [offline journey](../../convex/scout/__tests__/viewerDiscovery.test.ts) follows one shared search through two watches, personalized delivery and a signed reaction, with separate app identities. For a bounded supplier smoke test, explicitly set `MAYA_QA_PAID=approved-public-watch` with test credentials and use `npx vitest run --config tests/beta/live.config.ts tests/beta/viewer.live.ts`. It makes a real public post lookup, downloads eligible media and submits it to the configured watch model. Selection is a fixed example. Two fictional creators get a dry run in a test database. No message is sent. The optional `MAYA_QA_COMPARE=both-orders` compares a returned idea against a caption-only suggestion. A skipped idea never scores as a win. The cost rows show purpose, USD, success, units, unit type, cost source, prompt and completion tokens, media seconds and latency in milliseconds. Missing values remain unknown. The [measured examples](MEMBERSHIP.md#what-the-video-checks-measured) separate a single shared watch from the private fit decisions.
