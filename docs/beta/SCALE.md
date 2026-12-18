# Watchlist and topic rehearsal

On December 17 the local trial used a real anonymous Convex database, its scheduler, the application’s HTTP client and a loopback provider with deterministic, TikTok-shaped data. No production account, vendor key or outbound messaging service was involved. [Machine-readable results](scale-rehearsal.json) include the start times and independent endpoint counts. All dollar comparisons are marginal metadata credit estimates. Database work, video inference and monthly provider charges are separate.

## What was served

Each synthetic creator chose four public accounts, three active and one quiet. The seed alternates capitalization and @ prefixes. Each creator in the first group also has four topic subscriptions. For each requested account the provider mixes an ad with ten posts. Topic results include repeated sounds, sponsored work and a market-specific author. Each creator must receive only the relevant signals. Nothing in this experiment should initiate a text.

| Workload | Creators | Subscriptions | Unique lookups | Work groups across pages | Shared hits | HTTP calls | Estimated credits at $47 per 25,000 |
|---|---:|---:|---:|---:|---:|---:|---:|
| High overlap, handles | 2,500 | 10,000 | 41 | 143 | 102 | 41 | $0.0771 |
| Same people, topic and market | 2,500 | 10,000 | 32 | 1,264 | 1,232 | 32 | $0.0602 |
| Low overlap, handles | 2,500 | 10,000 | 7,600 | 7,715 | 115 | 7,600 | $14.2880 |
| Distinct handles with recovery | 2,500 | 10,000 | 10,000 | 10,000 initial | 0 | 10,001 | $18.8019 |

High overlap uses one common account, ten cities, 25 topics and five quiet accounts. A handle can span several index pages. Deduplicating on a page reduces 10,000 subscriptions to 143 work groups. Fresh shared reads remove another 102 calls. The previous system already grouped identical handles. A comparison with 10,000 independent fetches describes the cost of abandoning reuse, not savings over the preceding release.

- The 40-minute pass completed 125 scheduled sampler jobs and 158 topic jobs. All succeeded. The independent provider counted 73 HTTP requests including the 32 market-specific keyword searches. No retries.
- The database audit found all 10,000 subscriptions sampled, 30,000 breakout records and 30,000 topic records. Zero unexpected recipients, missing baselines, missing active sources, missing topic sets, duplicates, ads or outbound messages. This verifies routing on synthetic inputs. The count of stored records also identifies a write cost that grows with the audience even when upstream usage stays flat.
- An immediate second pass scheduled 63 sampler jobs over a five-second window. The freshness check skipped work, no new read batches were recorded, and the endpoint and audit totals held. An empty batch report alone would not establish that the previous pass succeeded.

Low overlap uses 100 shared sources and three individual accounts per creator. All 397 scheduled jobs succeeded. Every subscription was sampled, and 30,000 breakouts were saved. The independent HTTP count matched the report, with no retries. The audit found zero gaps, duplicates, ads, misplaced signals or unsolicited messages. Savings relative to independent calls fell to 24%.

## Where the first pass failed

When every subscription pointed at a different account, all 502 scheduled actions completed. The audit still found two missing baselines. A local function exceeded its execution deadline and a read timed out. One of these reached the HTTP server. The 9,998 successful reads yielded 29,996 breakouts. The two missing samples affected one active and one quiet source. We cannot infer actual vendor billing from the client timeout.

A manual second dispatch over the same accounts spread across 90 seconds repeated only the two missing HTTP reads. The provider recorded one repeated URL over both passes. The audit then showed all 10,000 subscriptions sampled, 30,000 breakouts, zero duplicates, no missing sources, misplaced signals, ads or messages. The table conservatively estimates one credit per outbound request, including the failed one. The two initial failures remain in the report. The scheduled summaries exclude entirely fresh batches from health counts, so their skipped counts are partial.

### Testing the change

The sampler now schedules one automatic follow-up for at most two temporary failures in a batch where more than half the requests succeeded. It waits 150–240 seconds so another worker can finish and the short error cache can expire. It rechecks account membership and freshness and does not force an upstream refresh. Authorization, budget and quota errors, missing handles, broad outages and creator-specific onboarding do not cause extra retries. A slow background batch yields its unprocessed work to the next scheduled action after three minutes. Reports separate publication failures, scheduled retries, attempts after the freshness check and recovered reads.

A separate one-creator test used four slow responses and injected a remembered timeout on one account in the disposable database. After three normal reads, the real scheduler queued one automatic retry. The initial failure stayed visible. One retry completed after the cooldown. The final independent audit showed four samples, 12 breakouts and four HTTP calls with zero repeated URLs. No messages were sent. This isolates the fix from the manual recovery of the large run.

## How to repeat

Follow [the isolated setup](CACHE.md#running-a-disposable-backend) with an empty database and provider tally. Always start with the high overlap cohort. Use the default dispatch for that run to traverse the production entry points including continuations. Capture the final `qaScale:check` result before starting any other workload. Then call `scout/discovery:report` with the same start and end bounds and run `qaScale:audit` with the original cohort and start time. For the optional warm replay, pass `spanSeconds` of 5. For the other cohorts, use 1,200. Stop if any batch fails or the independent provider count disagrees with the successful upstream reads.

Later passes exercise only the watch sampler. They select the new cohort from real index pages in the same database, with a different namespace for every account. Topic counts returned by the provider are cumulative across the whole test. They must not be added again. Spreading work over a window measures steady processing with normal writes on this machine. It is not a throughput claim about hosted Convex or vendor quotas. The [monthly model](ECONOMICS.md) varies overlap, quiet refresh frequency, other traffic and price per credit.

The test provider accepts an optional short run name to persist counters through a local process restart. Use a fresh name for an independent experiment. It stores digest keys and synthetic cohort labels in the temporary directory. No URLs, message content or credentials are required.

For the automatic recovery check use `qaScale:seed` with `{"cohort":"slow","creators":1}`, then `qaScale:missedRead` with `{}`, then `qaScale:dispatch` with `{"cohort":"slow","spanSeconds":3}`. Check once after about 15 seconds, then after four minutes. Expect the one injected error in both summaries. Run the same independent audit. Use a fresh project for a repeat.
