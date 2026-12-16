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
| Transcript / comments | 7 days for nonempty transcript, 15 min if empty / 2 h for comments | Same public post. Never use text as proof of a watch. |
| TikTok search / trending feed | 24 h, yesterday-only search 6 h / 6 h | Same normalized terms, operation, market, window and sort as applicable |
| Sound details and related videos | 24 h | Same sound ID, separate operations |
| Following / collections | 24 h / 6 h | Owner required, opaque key, no raw request in params, purged with the creator. No private replay. |
| Failure | 2 minutes, 24 h for a specific missing source | Same partition. Failure cannot return an older success. |

Recorded fixtures, spec examples, outage tests and live reads use distinct keys. A two-minute claim covers vendor retries. Concurrent readers check the result with bounded jitter, without writing a mutation on every poll. Late completions cannot update someone else's lease. Real usage remains billable even if the result lost its lease. The paid API returns the same normalized fields to the first and later readers. Apply an encoded-byte limit to large arrays. Physical expiry uses five-minute batches with a cap of 1,000 entries per cycle. Logical expiry is immediate regardless of cleanup timing. Monitor backlog before increasing load.

First check on the branch. Eight simultaneous reads across two users, different job names and casing produced one fixture call. A second cursor produced one additional call. Verified strict reader refresh, negative cooldown, fencing, mixed Unicode sizes, separate owners, purge and fixture isolation. 1,771 tests passed across 221 suites, two pre-existing skips. No external load generated.
