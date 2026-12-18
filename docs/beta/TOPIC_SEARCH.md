# Optional topic search

[Shared search](../../convex/partnerships/topicSearch.ts) gives Maya one weak relevance signal when someone asks for opportunities or has opted into a scheduled check. It is off by default. This review used offline simulations only. No provider key was used and no deployment was enabled.

## What the result means

The caller first checks the creator’s access, preferences and consent. It passes one of eight topic names to `topicSearch(ctx, topic)`. An exact match returns the [reviewed program key](ROUTES.md) in provider order. A missing result, timeout or empty list carries no negative weight. An unknown website cannot create a candidate. The creator’s fit, eligibility and the current official-page check remain separate requirements.

The request uses [Tavily Search](https://docs.tavily.com/documentation/api-reference/endpoint/search) with a fixed English phrase for the chosen topic, the same public domain list for everyone, basic depth, automatic settings off and at most ten results. Maya requests credit usage and skips generated answers, raw pages and images. No model, extraction, form submission or outreach occurs here.

| Topic | Public search subject |
| --- | --- |
| Product videos | US product demos, video portfolios and paid UGC |
| Food | Cooking and recipe app affiliates |
| Outdoors | Camping and outdoor gear collaborations |
| Home | Home decor and room lighting |
| Fashion | Clothing, style and resale |
| Beauty | Skincare, rewards and affiliate programs |
| Fitness | Endurance training and gear |
| Gaming | Gaming equipment and creator partnerships |

Only the eight fixed phrases in code can enter the request. It contains no creator identifier, precise location, handle, history, draft, inferred interest text or contact details. The domain list comes from the static catalog. The provider can observe the broad topic and request time. No result link is followed. The original HTTPS string must exactly match a reviewed page, including any trailing slash. Extra parameters, fragments, redirects, credentials and equivalent-looking paths are rejected. The cache stores only reviewed keys and operational fields. Snippets, scores, provider IDs, error bodies and credentials stay out of storage and prompts.

## Cache and costs

- One public `readCache` row per topic per deployment uses `creator.topicSearch.v1`. Positive and empty results last 24 hours. A failed request reserves its topic for the same period. Expired results are never served.
- A single transaction acquires the lease. Other requests wait briefly for its result, then continue without the signal. Fetches are limited to four seconds and 128 KiB of JSON. The lease lasts 15 seconds. A delayed cleanup mutation can finalize an abandoned attempt, but it cannot start a search or publish a late result.
- Failures pause other cold topics for 30 minutes. Authentication, quota, throttling and unexpected billing responses extend that pause to one day. A warm result for another topic remains available. There are no automatic provider retries.
- Each settled attempt records one shared `tavily` expense with kind `topic_search:search_basic`. No creator budget is debited. Reported credit counts, including zero, are preserved. Valid responses without usage fall back to the basic rate of one credit. Failed attempts without usage are marked `unknown`. Unexpected higher usage is recorded and the result is suppressed.
- [Tavily pricing](https://docs.tavily.com/documentation/api-credits), checked 18 December 2026 UTC, lists one credit per basic request and $0.008 per credit at pay-as-you-go rates. The expense uses that table estimate. The provider invoice may differ with free credits or a paid plan.

Eight topics with one attempt each per rolling 24 hours allow up to 248 requests over 31 days per deployment. At the published basic rate that models **$1.984** for this feature across the whole deployment. This bound assumes a stable cache namespace and normal retention. Cache resets, extra deployments, other Tavily features or provider pricing changes require separate accounting. Reconcile actual charges with vendor usage before making margin claims.

## Operation and verification

Real requests require `PARTNERSHIP_TOPIC_SEARCH_ENABLED=true` and a nonblank `TAVILY_API_KEY`. A nonempty `EVAL_FAKES` or `TAVILY_BASE_URL` disables this path. Removing the opt-in also suppresses warm reads. The endpoint is fixed and redirects are rejected.

Run `./node_modules/.bin/vitest run convex/partnerships/__tests__/topicSearch.test.ts --maxWorkers=1 --minWorkers=1` with no provider access. Tests use mocked transport, the Convex test database and a controlled clock. The suite covers 50 concurrent identities, 40 racing reservations, 31 simulated days, lost and late workers, privacy boundaries, explicit zero usage, malformed responses, timeouts and outages. These checks establish the local limits and accounting behavior. Live search quality and invoice reconciliation remain unmeasured.
