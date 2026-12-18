# Membership costs and historical scenarios

**[Current membership proposal](MEMBERSHIP.md)** · Keep the invitation pilot free for up to 50 adults. Afterward, test **one $19.99 monthly membership** with all features. The price is not live. No card or automatic paid conversion applies to the pilot.

The current estimate includes exactly four costs.

1. Model usage includes routed tokens, direct Gemini video review and embeddings.
2. Zernio covers connected TikTok accounts.
3. ScrapeCreators covers public research credits consumed.
4. Linq iMessage uses a [planning estimate](../../scripts/beta/economics/inputs.mjs) of $260 a month for the first line, plus reserves of $260 per additional line and $0.50 per contact. A complete quote replaces all three amounts.

Exclude router funding, payment fees and every other expense. The amount left after these four costs still has to cover the rest of the business.

## Historical full-service scenarios

The earlier model below tested a $29.99 monthly price and alternatives against a broader operating budget. It retains the earlier video token allowance. The [current video estimate](MEMBERSHIP.md#what-the-video-checks-measured) uses the Gemini 3 default and compares two live samples. Its fees, reserves, margins and calculator defaults belong to that exercise only. Use [Membership](MEMBERSHIP.md) for the current calculation.

- At 1,000 paying members, a conditional 15% Apple commission and bulk research credits, the estimated cost including reserves is **$6.94 per seat**. A $29.99 price leaves **61.9% of gross billings** after modeled payment fees and service costs. The planning target was 60%. At $24.99 the same workload leaves 57.2%.
- With the standard first-year 30% Apple commission, $29.99 leaves **46.9%**. A 60% target permits just **$2.999** of service cost. Confirm the route and eligibility before promising a margin. The mathematical $69.39 target price in that case is an affordability warning.
- The long tail matters more than a cheaper writer. A mix with 5% extreme use and 20% heavy use drops the modeled margin to **44.8%**. Slowing background work alone lifts it to 47.9%. If this mix materializes, review optional spending and quality with creators before charging. Keep direct help, consent, export, deletion and support available.

All figures below are conditional estimates in US dollars. This revision was calculated on December 18, 2026 UTC. No invoices, production account records or private messages were read.

## First month of the free experiment

A 30-day window beginning December 17 starts with five people, reaches 15 on day three and 50 on day eight. These dates model the earliest possible progression under the [pilot gates](PLAN.md). An actual expansion depends on review. Each standalone row below starts a new 30-day period. Do not add the rows together.

| Admissions | Monthly service with reserves | Cash with Apple membership paid | Cash if Apple membership due |
| --- | ---: | ---: | ---: |
| Five throughout | $419.73 | $449.65 | $548.65 |
| Fifteen throughout | $488.30 | $500.57 | $599.57 |
| Staged 5 → 15 → 50 | **$706.70** | **$719.57** | **$818.57** |
| Fifty from day one | $749.76 | $747.24 | $846.24 |
| Fifty heavy users from day one | $1,372.28 | $1,373.28 | $1,472.28 |

The staged case includes 1,235 creator-days, about 1,380 source minutes, 26 GB of private uploads and 7,185 inbound and outbound parts. These are workload assumptions. Its $706.70 comprises $338.25 of recurring prices, $268.45 of modeled usage and $100 of reserves. For the same assumptions without the $260 phone plan and $25 contact reserve, the remaining service allocation is $421.70. Add the complete phone quote once it is available. The 50-person pilot has zero revenue. A margin percentage and break-even price do not apply.

**Historical budget example** — The staged month assumed $900, with reviews at $630 and $765. The heavy case exceeded that amount. The estimate excluded team time, support labor, taxes and other unpriced items below. It did not authorize spending or set an automatic stop.

The staged forecast uses about 38,770 research credits. Two retail packs leave 11,229 credits after rounding up expected use. Exceeding that balance would require another $47. Carry unused credits forward and check the balance before onboarding the next group.

## Reproduce and change the assumptions

The [command](../../scripts/beta/economics/index.mjs) uses local arithmetic only. It accepts typed flags, rejects unknown fields, and reads no account or environment data. Run from the repository root with Node 22. The default report contains 59 service cases, nine cache comparisons and seven price points.

```sh
node scripts/beta/economics/index.mjs
node scripts/beta/economics/index.mjs --help
node scripts/beta/economics/index.mjs --channel=pilot --json
node scripts/beta/economics/index.mjs --people=1000 --channel=apple15 --pack=bulk --price=29.99 --json
node scripts/beta/economics/index.mjs --people=1000 --channel=apple15 --pack=bulk --scoutCandidates=2 --scoutMetadataReuse=0.25 --scoutObservationReuse=0.75
node scripts/beta/economics/index.mjs --people=50000 --channel=apple30 --pack=bulk --profile=tail --topicCount=8
node scripts/beta/economics/index.mjs --people=200 --profile=heavy --newShare=0.5 --phoneQuote=620
node_modules/.bin/vitest run tests/beta/economics --maxWorkers=1 --minWorkers=1
```

The $620 quote above is an illustrative input. With no scenario flags, `--json` emits the full report. A custom run defaults to 30% Apple, retail credits, $29.99 and 1,000 seats. Select `--channel=pilot` for free access with staged admissions. For a smaller pilot use `--stagger=false` and `--people=5` or another count up to 50. Paid scenarios are forecasts beyond the complimentary cohort. No production seat limit changes.

Edit the [named assumptions](../../scripts/beta/economics/inputs.mjs) to replace the per-feature workload. [Service arithmetic](../../scripts/beta/economics/model.mjs), [unit prices and fees](../../scripts/beta/economics/units.mjs) and [defined scenarios](../../scripts/beta/economics/report.mjs) are separate. The legacy [Python model](../../scripts/cogs/model.py) and [billing tiers](../../convex/billing/tiers.ts) remain intact.

## What a paid seat has to cover

This historical comparison assumed $29.99 a month per seat unless indicated, a conditional 15% Apple fee, one US workspace, 10% new accounts, 20% connected analytics accounts and the mixed profile. All seats were modeled as paired and active, with scheduled work on. January 1, 2027 was the hypothetical start date.

| Seats | Credit purchase | Monthly service | Cost per seat | Margin on gross | Break-even price | Price for 60% |
| ---: | --- | ---: | ---: | ---: | ---: | ---: |
| 50 | Retail | $757.87 | $15.16 | 34.5% | $17.84 | $60.63 |
| 50 | Bulk | $716.78 | $14.34 | 37.2% | $16.87 | $57.35 |
| 200 | Retail | $1,798.87 | $8.99 | 55.0% | $10.59 | $35.98 |
| 200 | Bulk | $1,645.70 | $8.23 | 57.6% | $9.69 | $32.92 |
| 1,000 | Retail | $7,659.60 | $7.66 | 59.5% | $9.02 | $30.64 |
| 1,000 | Bulk | $6,938.40 | $6.94 | 61.9% | $8.17 | $27.76 |
| 2,500 | Bulk | $16,594.22 | $6.64 | 62.9% | $7.81 | $26.56 |

The 1,000-seat bulk case includes $5,030.15 of variable costs, $338.25 of recurring prices and $1,570 of reserves. Underlying usage is about 813,992 research credits, 26,863 source minutes, 635 GB of private uploads and 171,200 phone parts. Expected cost by provider is shown below. Values use unrounded inputs, so displayed components can differ by cents.

| Item | Monthly allocation |
| --- | ---: |
| OpenRouter text models and card funding | $2,544.62 |
| Direct Gemini video and embeddings | $1,109.77 |
| ScrapeCreators | $809.11 |
| Tavily | $34.44 |
| Zernio, 200 connections | $418.00 |
| Convex overages | $114.22 |
| Convex, Vercel, Clerk, Apple membership and first phone line | $338.25 |
| Contact and extra line reserves | $1,020.00 |
| Additional variable and fixed reserves | $550.00 |

Holding that full workload fixed, **273 payers** cover the service budget and **926 payers** meet the 60% target. This answers how many of the same 1,000 people would need to pay. Shrinking the cohort also changes its costs. At 85% paying, the model leaves 57.8%. At 100% paying the remaining allowance for any extra cost is $559.10 per month. A complete phone invoice above **$1,839.10** breaches the target if everything else stays constant.

### Maximum service budget per paying member

For a 60% target, multiply the sticker price by 40% less the channel percentage, then deduct any fixed charge per payment. These are ceilings for the full monthly service allocation. The comparison assumes US domestic cards or standard auto-renewing subscription terms. Availability of a payment path in any given storefront requires separate review.

| Sticker price | Apple 30% | Apple 15% | Web card and Billing |
| ---: | ---: | ---: | ---: |
| $9.99 | $0.9990 | $2.4975 | $3.33636 |
| $14.99 | $1.4990 | $3.7475 | $5.15636 |
| $19.99 | $1.9990 | $4.9975 | $6.97636 |
| $24.99 | $2.4990 | $6.2475 | $8.79636 |
| $29.99 | $2.9990 | $7.4975 | $10.61636 |

Margin on gross equals billings minus channel fees and the service allocation, divided by gross billings. The service allocation includes variable usage, recurring commitments and the explicitly labeled reserves. `marginBeforeFixed` additionally shows contribution before fixed commitments, extra line capacity and fixed reserves. The minimum price for a target is service cost per payer plus the flat payment fee, divided by one minus the percentage fee and target. Round minimum prices **up** to whole cents. A zero or negative denominator gives no attainable price. Taxes, refunds, acquisition and other unpriced costs remain separate.

For the same 1,000-seat bulk workload at $29.99, the model yields 46.9% under standard first-year Apple terms, 61.9% at the lower Apple rate and 72.3% with the modeled web fees. These cases do not stack fees. At $19.99 the estimates are 35.3%, 50.3% and 60.2% respectively.

## Workload and risk

These are invented frequencies for stress testing. A creator may behave differently in their first week and their fourth. The phone rehearsal deliberately stresses permission and replay. It does not supply demand, token counts or a conversion rate for this model.

| Work per person per 30 days | Light | Typical | Heavy | Extreme |
| --- | ---: | ---: | ---: | ---: |
| Text questions | 20 | 60 | 250 | 900 |
| Ordinary public lookups per text | 1 | 2 | 3 | 4 |
| Own posts and public links | 6 + 2 | 14 + 6 | 40 + 25 | 90 + 90 |
| Draft requests × clips | 1 × 2 | 5 × 2 | 20 × 3 | 60 × 4 |
| Seconds per video outside the short draft group | 20 | 35 | 60 | 120 |
| Private MB per clip | 15 | 35 | 80 | 140 |
| New member catalogue videos, once | 4 | 12 | 25 | 40 |
| Web credits and manual Deals checks | 1 + 0 | 4 + 4 | 20 + 20 | 60 + 40 |
| Requested pitch drafts | 0 | 1 | 8 | 30 |
| Scout passes and proactive contacts | 8 + 1 | 18 + 4 | 28 + 10 | 30 + 15 |
| Monthly cost per seat at 1,000 homogeneous seats, bulk | $3.72 | $7.15 | $21.59 | $76.23 |
| Margin under the conditional 15% rate | 72.6% | 61.1% | 13.0% | −169.2% |

The mixed case is 50% light, 40% typical and 10% heavy. The tail case is 40% light, 35% typical, 20% heavy and 5% extreme. A small population uses expected shares including fractional demand. One account and one contact are assumed per seat. Utilization scales direct participation. Scheduled discovery and connected accounts persist even when some members are silent. Confirm actual eligibility, including app-only users, before extrapolating. The 50-seat rehearsal and this projection use different assumptions.

Changing one assumption at a time from the $6,938.40 comparison case gives these results.

| Change | Monthly service | Margin | What to investigate |
| --- | ---: | ---: | --- |
| Only half initiate work | $4,958.11 | 68.5% | Background reads for dormant accounts |
| Every person is new | $7,348.74 | 60.5% | Catalogue watch volume and extra lines for the peak day |
| All analytics accounts connect | $7,738.40 | 59.2% | Billed connections and disconnections |
| Permanent downloads for every available video | $7,253.05 | 60.8% | Credits charged per endpoint |
| Discounted writer rates persist | $5,684.01 | 66.0% | Actual route and promotion expiry |
| Billed repeat work rises from 5% to 25% | $7,631.46 | 59.6% | Failures with missing usage, timeout and fallback charges |
| Half of eligible public links can reuse a watch | $6,858.25 | 62.1% | Source validity and successful cache reuse |
| Three times the hosting usage assumptions | $7,410.73 | 60.3% | Egress, storage, actions and database I/O |
| $2 contact reserve instead of $0.50 | $8,438.40 | 56.9% | Written terms for the active contact pool |
| Proposed reduction in discretionary work | $6,264.29 | 64.1% | Effect on the usefulness and freshness of suggestions |

The adverse combination uses the tail mix, all distinct active handles, retail credits, 50% new, 75% connected, four times average peak load, 25% extra billed work, three times hosting, the $2 contact reserve and a 30% Apple fee. Estimated monthly service is $20,108.09. The 3.0% margin before acquisition becomes a **$5,115.09 shortfall** after allowing $12 each for 500 new accounts. In the comparison case, the same acquisition assumption costs $1,200 for 100 arrivals. No paid acquisition is assumed in the baseline. The actual cost of acquisition, churn and lifetime value remain unknown.

### What changed for this build

The following amounts are **already included** in the 1,000-seat bulk comparison when the feature is on. Each is a volume estimate. A provider attempt, a creator request and a delivered message can have very different counts.

| Feature | Planning assumption | Estimated monthly effect |
| --- | --- | ---: |
| [First shot](../../convex/onboarding/starter.ts) | 0.5 custom model calls per arrival, 1,200 input and 460 output tokens. Familiar options work locally. | $0.26 before funding fees |
| [Draft finish](../../convex/agent/finish.ts) | 5,500 of 11,000 clips are 12 seconds long. Four visual samples each second on those clips. | $77.26 more than the same clips at one frame per second |
| [Public examples](../../convex/agent/publicWatch.ts) | One fresh candidate per engaged scout day, across discovery and watchlists combined | $350.51 above the no-example case, including reads and hosting |
| Optional Deals ranking | Half the manual and opted-in scheduled checks need a small model, about 2,336 calls at 2,500 input and 500 total output tokens | $0.46 before funding fees |
| [Shared topic search](TOPIC_SEARCH.md) | Off by default. Up to eight exact public searches per deployment per rolling day if enabled. | $0 off or up to $1.92 at basic rates in 30 days |

**Drafts.** Only private `watch_finish` videos with a known duration up to 15 seconds get the higher frame rate. A shorter clip does not multiply its audio, uploads, prompt, outputs or watch count. A billed fallback inherits the same sampling request. `--shortShare=0.5 --shortSeconds=12 --finishFps=4 --finishOutput=850` sizes the default. With every draft set to 15 seconds and 3,200 output tokens, modeled service rises to $7,179.43. Count a follow-up that reuses the same draft card as a conversation only. Measure actual provider tokens and outcomes before extrapolating a frame count to a bill.

**First shots and Deals.** `--firstShotAttempts` is an average across arrivals. The separate onboarding allowance is retained for anyone who subsequently connects a catalogue. A 460-token answer budget plus reasoning permits 3,460 generated tokens. At that limit, 1,000 custom starts cost $27.75 at the planning rate. The Deals estimate also includes one choice at most per eligible check, only when verified candidates leave a useful question unresolved. Assume 25% opt into weekly checks, equivalent to 30/7 checks per month for participants, in addition to manual checks. `--choiceShare=0` removes ranking without removing the underlying checks. Pilot pitch templates incur no separate writing call. The forecast charges neither model route an automatic retry.

At the listed GLM rate, 90 choices per person over 30 days, each using 2,500 input tokens and the full 260 plus 3,000 output allowance, would cost $63.44 across 1,000 creators. That is a stress test for three daily choices. Only the service can enforce a frequency limit. With `--classifierFactor=6` for alternate small-model pricing on all primary decisions, the ordinary mixed service estimate is $7,108.25. These are estimates of model usage. They exclude any separate verification bandwidth beyond the hosting reserve.

**Shared search.** One [basic request](https://docs.tavily.com/documentation/api-credits) costs one credit at $0.008. With `--topicCount=8`, the calculator reserves the smaller of daily checks and eight credits per deployment, with no retry uplift. It applies any free allocation once across both general web usage and topic search. A warm topic cannot create a second creator charge. Cache resets, multiple deployments or an unexpected vendor tariff can exceed this estimate.

### Limits and proposed reductions

The [scout gate](../../convex/scout/gate.ts) considers [daily thresholds](../../convex/config/thresholds.ts) of $0.75, eight watches and 60 marginal credits. A catalogue read can watch up to [40 videos](../../convex/onboarding/watch.ts). Its dedicated watch counter does not consume the ordinary watch allowance, though attributed spend still matters. Only the older Partner subscription has a 40-research and 30-draft allowance. Pilot Deals checks and templates are modeled independently. Storyboard generation is off. Contact rules also restrict starts. These checks do **not** imply a $22.50 ceiling on total monthly service. Replies, shared reads, provider commitments and some failures can outlive that estimate.

The forecast keeps full stated demand visible and does not assume threshold savings. The hypothetical `--cadence=conserve` halves active watch and own-post checks to twice a day, limits searches to two daily slots, caps discretionary scout passes at eight a month and halves other background lookups. It preserves requested texts, draft work, linked examples, brand requests and new account catalogues. This option changes no runtime behavior. Verify quality and freshness before adopting any change. Never use a budget to ignore STOP or silently drop a request.

## Value of the shared research cache

Use a maximum of two public candidates per engaged scout day across both discovery and watchlists. A hit uses one of those slots. Estimate the number admitted **before** reuse. An exact match can avoid a new [source lookup](../../convex/agent/publicWatch.ts) for 15 minutes and a new observation for 24 hours. A creator arriving 20 minutes after another can therefore require a new metadata read and still use the existing observation. A changed author, video, snapshot, prompt or model invalidates reuse. The calculator assumes valid, playable sources and reserves for billed extra work. It adds one detail credit per fresh lookup, no transcript credits and no new message per example.

| Combined admissions per engaged day | Metadata hits | Observation hits | New lookups | New watches | Monthly service | Margin |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| None | — | — | 0 | 0 | $6,587.89 | 63.0% |
| One | 0% | 0% | 14,000 | 14,000 | $6,938.40 | 61.9% |
| Two | 0% | 0% | 28,000 | 28,000 | $7,288.92 | 60.7% |
| Two | 25% | 75% | 21,000 | 7,000 | $6,778.64 | 62.4% |

These 1,000-seat cases use `--scoutCandidates`, `--scoutMetadataReuse` and `--scoutObservationReuse`. Source counts precede retries. Enter reuse fractions measured across exact matching requests, including earlier requests from another creator or an explicit link. Charge the cold observation to its first request only. `--publicReuse` controls the observation hit fraction for explicit links. A shared account roster alone establishes no clip hit rate.

At 50,000 paid seats with topics enabled, one fresh candidate per engaged scout day and a 30% Apple fee, the mixed model estimates **$6.56 per seat and 48.1% margin**. The heavier mix estimates **$11.82 and 30.6%**. Both fall short of 60% under that fee assumption. This is an arithmetic sensitivity test. Carrier capacity, provider quotas, enterprise pricing and a real distribution of requests remain unverified.

The [scale fixture](../../scripts/beta/local/qaScale.ts.template) has 2,500 creators with four watchlist entries each. The [scheduler](../../convex/crons.ts) checks active handles every six hours. [Quiet accounts](../../convex/lib/discovery.ts) qualify for daily checks once previously sampled and silent for 21 days or missing a posting date. These calculations count successful demand for one public page per distinct handle at each eligible check. They exclude all other work and any retries.

| Handle overlap | One cold pass | Active + quiet handles | 30-day calls with quiet handles | All active | Quiet after day 21 | Retail / bulk usage with quiet handles |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| High | 41 | 36 + 5 | 4,470 | 4,920 | 4,785 | $8.40 / $4.44 |
| Low | 7,600 | 5,100 + 2,500 | 687,000 | 912,000 | 844,500 | $1,291.56 / $682.88 |
| None | 10,000 | 7,500 + 2,500 | 975,000 | 1,200,000 | 1,132,500 | $1,833.00 / $969.15 |

On the steady schedule a fully unshared roster already reduces its checks to 975,000 by polling the quiet quarter daily. High overlap therefore avoids 970,530 reads and low overlap avoids 288,000. This compares against one read per subscription at the same cadence. The figures do not attribute these savings to any particular code revision. They measure neither deployed throughput nor actual bills.

Separate monthly allowances cover four own-post polls per person per day and up to four daily keyword searches with no assumed sharing by default. The `--topicOverlap` option models exact term and market matches. Private follows, drafts, preferences and conclusions are never pooled. A public observation hit avoids only the video analysis. The model retains the source check. See [cache boundaries](CACHE.md) for TTLs, validation, stale handling and actual test results.

## Supplier assumptions and open quotes

Official prices reviewed December 17, 2026 UTC, with Gemini video and embedding rates, GLM, the primary writer and basic search rechecked December 18. Public lists can change and a signed agreement can differ. The calculations use expected use and explicit reserves. `settledCostUsd` and `settledMargin` remain null. A known zero, an unpriced failure and a prepaid purchase mean different things.

### Messaging and public research

- [Linq Business](https://linqapp.com/pricing) lists $260 a month with a dedicated line. Core messaging is contact-based with unlimited messages. The included contact count, definition of a billable contact, extra lines, attachments, minimums, taxes and enterprise terms for Maya are unverified. Linq’s [FAQ](https://docs.linqapp.com/channel/imessage/guides/resources/faq/) describes 30 messages per phone pair per minute and recommends staying below 7,000 total daily messages per line. The forecast uses a planning threshold of 5,000 daily parts per line at twice the busiest expected day. It estimates one inbound per question, link, edit or pairing, 1.4 outbound parts per answer or finding and two per greeting. This cannot test intra-minute bursts or carrier approval.
- The additional $0.50 per contact and $260 per line beyond the first are hypothetical reserves. `--phoneQuote` replaces the entire phone amount. If the actual provider changes, price that route separately. [Claw Agency](https://www.clawmessenger.com/agency) lists $199 monthly per line with 1,000 messages, $0.005 per extra message and $250 setup. Product deployment may require a [separate agreement](https://www.clawmessenger.com/pricing). The default forecast uses Linq only.
- [ScrapeCreators](https://scrapecreators.com/pricing) has non-expiring prepaid packs. Retail is $47 for 25,000 credits, or $0.00188 per credit. Bulk is $497 for 500,000, or **$0.000994**. Custom terms for million-credit volumes need a quote. No signup bonus is counted. Cash rounds up to full packs after `--openingCredits`. Monthly usage charges each consumed credit at the selected rate. At 50 paid seats, bulk reduces service by about $41 but raises first-month cash from $756 to $1,159 when starting with no balance.
- [Profile pages](https://docs.scrapecreators.com/v3/tiktok/profile/videos/) and [keyword searches](https://docs.scrapecreators.com/v1/tiktok/search/keyword/) are one credit. [Comment pages](https://docs.scrapecreators.com/v1/tiktok/video/comments/) may cost zero when empty. The [video endpoint](https://docs.scrapecreators.com/v2/tiktok/video/) lists one credit for a plain request and higher costs for permanent media downloads. The [adapter](../../convex/integrations/scrapeCreators/platforms/tiktok.ts) passes the URL. Use **one credit by default** for that request. The `--detailCredits=10` stress case assumes `download=true` with media available for every detail. Reconcile [endpoint estimates](../../convex/integrations/scrapeCreators/platforms/cross.ts) against the returned `credits_charged` and provider statements. The model prices one detail per linked, newly posted or catalogue video. It allows two extra ordinary reads per link or own post, three per onboarding and a profile-dependent research allowance. It does not routinely schedule expensive audience or paid transcript jobs.
- [Tavily](https://docs.tavily.com/documentation/api-credits) pay-as-you-go is $0.008 per credit. A basic search costs one. The published basic extraction rate is one per five successful URLs. The model reserves one per search or separate extract, matching [the app allowance](../../convex/agent/web.ts). Set `--tavilyIncluded=1000` only if that monthly free allowance remains available to the modeled workload.
- [Zernio Social](https://docs.zernio.com/pricing/social) charges progressively per connected account. The first two are free, then $6 through ten, $3 through 100 and $1 thereafter with no published cap. The [server estimate](../../convex/config/costs.ts) now also continues past 2,000. Tests compare both implementations through 10,000 accounts. Check the actual initial credit, parked connections and terms. The scenario uses one TikTok account per connected creator and no X or messaging charges from Zernio.

### Models and media

The [registry](../../convex/agent/registry.ts) selects the model. Production should use reported spend first. The rates here size a hypothetical request. Token prices below are USD per million input / output tokens and include reasoning in output.

| Route | Rate used | Sensitivity |
| --- | --- | --- |
| [OpenRouter Gemini 3.7 Flash](https://openrouter.ai/google/gemini-3.7-flash) and [3.6 Flash fallback](https://openrouter.ai/google/gemini-3.6-flash) | Listed $0.75 / $3.75 | Plan at twice the listed rate to remove a promotional discount. Use `--writerFactor=1` for the listed case. The OpenRouter change date is unconfirmed. |
| [GLM 5.3 Flash](https://openrouter.ai/z-ai/glm-5.3-flash) for small decisions | $0.042 / $0.184 | Model fallbacks split two thirds [DeepSeek V4 Flash](https://openrouter.ai/deepseek/deepseek-v4-flash) at $0.06986 / $0.1397 and one third [GPT OSS 120B](https://openrouter.ai/openai/gpt-oss-120b) at $0.03 / $0.15. Routing can change the actual bill. |
| [Direct Gemini 3.8 Flash](https://ai.google.dev/gemini-api/docs/pricing#gemini-3.8-flash) for detailed watches | $0.75 / $3.75 through December 31, 2026, then $1.50 / $7.50 | Apply the announced change by UTC service date, including within a staged month. |
| [Direct Gemini 3.1 Flash Lite](https://ai.google.dev/gemini-api/docs/pricing#gemini-3.1-flash-lite) for sampling and fallback | $0.25 / $1.50 with $0.50 audio input | Estimate 60% of initial catalogue work with Lite. Other watches default to detail. |
| [Gemini Embedding 2](https://ai.google.dev/gemini-api/docs/pricing#gemini-embedding-2) | $0.20 per million text tokens | Allow 500 tokens per text, linked post, edit, own post and catalogue item. Track actual token counts and unpriced attempts in the ledger. |

[OpenRouter’s Standard card fee](https://openrouter.ai/docs/faq) is 5.5% with a minimum of $0.80 per purchase. Assume one monthly funding transaction. A more expensive business plan, multiple small purchases, routing changes, unreported failures, tax and prompt caching need separate measurement. No token caching credit is assumed. [Google’s video guide](https://ai.google.dev/gemini-api/docs/video-understanding) motivates the sizing proxy of 66 low-resolution or 258 standard visual tokens per frame plus 32 audio tokens per second, with 650 prompt tokens and 500 or 850 output tokens per clip. Actual sampling, rescaling, audio and usage metadata vary.

A text reply is modeled at 10,500 input and 500 output tokens. Allow one rewrite in 213 of 661 cases, one tool follow-up in 15% and three small decisions per text. The [historical measurement](../CREATOR_COGS_MODEL.md) covered 3,905 development ledger rows from September 2026, mostly evaluation work. Its $0.00789 reply price and rewrite rate inform sizing. The model uses current routes and explicit token assumptions. Further parameters for recommendations, weekly work, Deals choices and cold starts are in [demand](../../scripts/beta/economics/model.mjs). The retry assumption charges the primary and budgets an extra fallback on 5% of ordinary calls, including extra paid lookup volume. Custom first shots, Deals ranking, approved topic searches and embeddings have separate volume assumptions. Real attempts can cost less or more.

### Payments, hosting and missing costs

- [Apple subscriptions](https://developer.apple.com/app-store/subscriptions/) normally pay 70% during a subscriber’s first paid year and 85% after a qualifying year, before the effect of applicable taxes. Approved [Small Business Program](https://developer.apple.com/app-store/small-business-program/) participants can receive 85% immediately. Confirm enrollment, associated accounts and the $1 million proceeds threshold. The calculator flags high annualized proceeds. An annualized projection cannot establish program eligibility. [Apple Developer enrollment](https://developer.apple.com/programs/enroll/) is $99 per year. Amortize $8.25 monthly and test whether the entire renewal is due.
- [Stripe US domestic cards](https://stripe.com/pricing) at 2.9% + $0.30 and [Stripe Billing](https://stripe.com/billing/subscriptions/pricing) at 0.7% give the web case. Currency conversion, international cards, taxes, disputes, refunds and any additional commercial terms are unknown.
- [Convex Professional](https://www.convex.dev/pricing) is modeled at $25 per developer per month in US East. The relevant included amounts and overage rates are in [inputs](../../scripts/beta/economics/inputs.mjs). Usage assumptions are provisional. Each public read contributes 12 function calls and 0.25 GB-seconds of action compute. Each direct conversation contributes 90 calls and eight GB-seconds. Each watch attempt adds 15 calls and ten GB-seconds. Storage allows 25 MB of database per seat and seven days of private file volume. Egress allows one outgoing copy per uploaded clip and 25 MB per seat. Database I/O depends on reads, conversations and research volume. Overages are calculated once, above shared quotas. Different regions, search indexes, repeated downloads, backups and co-located projects require actual usage reports.
- [Vercel Pro](https://vercel.com/pricing) at $20 per month and [Clerk Pro monthly](https://clerk.com/articles/clerk-pricing-explained) at $25 are assumed. No traffic overages, extra seats or authentication add-ons have been confirmed. Modelled populations stop at 50,000, the [published included retained-user count](https://clerk.com/pricing). The pilot cap remains 50.
- Reserve $50 fleet-wide for monitoring, CI, domain and email, and another $0.50 per seat for miscellaneous service variance. These estimates cannot account for unmeasured labor. Verify actual bills, provider commitments and all variable units. A local compose handoff assumes no background mailbox service. New Gmail API access, security reviews, relay servers, additional media generation, higher limits, paid support or a different message provider each require an updated quote.

## Evidence and monthly review

[Operator accounting](../../convex/core/opsReport.ts) reports a fixed set of purpose groups. These partition the same ledger as the vendor and cohort views. Never add the views together. A partial scan or an identified group below five suppresses the purpose breakdown. Cached prompt tokens are included in the input count. Attempted seconds include retries and exclude missing durations. `watch_public` combines shared link and discovery attempts. The ledger alone cannot measure hits, billed FPS or distinct watches. Use the [cache tests](CACHE.md) and aggregate cache outcomes for that comparison.

The [embedding client](../../convex/core/embeddings.ts) records each synchronous batch or individual attempt once, including failed and partial batches. Use [reported prompt tokens](https://aistudio.google.com/api-reference/embeddings) and the standard [text embedding rate](https://aistudio.google.com/docs/pricing#gemini-embedding-2). Missing or invalid counts stay unpriced. Daily spend includes embedding costs without incrementing writer or watch counters. Provider response bodies, inputs, keys and thrown error strings stay out of the embedding logs and ledger. A ledger write failure can still leave a gap, so reconcile vendor totals before making financial decisions.

Run [the unit tests](../../tests/beta/economics/economics.test.ts) and [the ledger comparison](../../tests/beta/economics/ledger.test.ts) after a rate or routing change. They compare the published bands, rounded pack boundaries, dated direct pricing, sizing, margins, channel math and sensitivity controls. They also insert the individual figures from an [eight-second development edit](PROGRESS.md) into an isolated database using the real expense mutation. Its watch estimate of $0.0022695 and two reported charges of $0.004245 and $0.0003931875 total **$0.0069076875**. A separate [public watch probe](CACHE.md) at 739 input and 298 output tokens reconciles to $0.00167175 at December rates. These are calibration checks on synthetic material.

Before relying on the forecast, complete the following review with aggregate data under the [operations rules](OPERATIONS.md).

1. Reconcile unpriced, reported and table-estimated events separately against actual account statements. Count failed work, distinct provider keys and every funded credit purchase. A provider-reported zero is different from missing usage. Escalate any persistent unknown rate or unaccounted paid operation.
2. Measure distinct shared reads once, separately from subscriber coverage and private operations. Record aggregate active accounts, connected accounts, billed contacts, messages, clips, seconds, upload bytes, stored GB, failed work and peak capacity. Compare typical and upper-tail workloads. Keep development, staged tests, pilot and paid populations separate.
3. Replace the named inputs and rerun with complete quotes. Compare remaining balance, projected cash, break-even payer count and next month’s recurring service costs. Keep the ranges visible when a contract is still unknown. Exclude addresses, identifiers, raw text, handles, uploaded content and individual usage trails from the calculator.

## Which model should write the texts?

**Decision on December 18.** Keep Gemini for the conversation and video review. Keep the lower-cost GLM route for classification, screening and critique. Do not substitute the cheapest writer when a reply is late. A working fallback must also understand the request, protect private details and respect a correction. Continue using the creator’s own judgment for sending a pitch and making an edit.

The [writer trial](../../tests/beta/writers.live.ts) used six fictional conversations split into two sets. Each writer received the same scenarios, with its own earlier answers in the conversation. They covered a lost draft, an ingredient correction, filming directions, keeping another person off camera, a replacement caption and exact copy. The comparison used the real prompt and delivery code, a simulated phone and controlled responses for other model roles. We read the actual delivered texts. No customer inputs, automatic judge, uploads, model training or self-hosted servers were involved.

| Served writer | Completed threads | Successful calls / attempts | Median successful call | Reported charges |
| --- | ---: | ---: | ---: | ---: |
| [Gemini 3.7 Flash](https://openrouter.ai/google/gemini-3.7-flash) | 6 / 6 | 14 / 14 | 4.32 s | $0.104110 |
| [GPT-OSS 120B](https://openrouter.ai/openai/gpt-oss-120b) | 6 / 6 | 14 / 14 | 1.79 s | $0.002744 |
| [GLM 5.3 Flash](https://openrouter.ai/z-ai/glm-5.3-flash) | 5 / 6 | 13 / 14 | 2.82 s | $0.004466 plus one unknown |
| [DeepSeek V4 Flash](https://openrouter.ai/deepseek/deepseek-v4-flash) | 5 / 6 | 11 / 12 | 4.29 s | $0.006692 plus one unknown |

A twenty-second timeout stopped each incomplete set. Missing charges stay unknown. Medians exclude those timeouts. These are individual model calls with observed supplier charges, before funding fees, routing overhead, other model roles and delivery. The samples are small, and model and host behavior can change.

- Gemini produced usable, concrete shots and respected the no-reply ending. It also repeated an opening from the saved project and promised a flawless result. The revised prompt favors visible action and paste-ready words. A repeat of the first set improved the opening but still overstated the outcome once. Check this with new examples.
- GPT-OSS was fast but repeated the same reassurance, mentioned an address after a request to remove it and returned four headings without the requested shots. It is worth testing on bounded structured tasks with verifiable outputs.
- GLM was economical and often warm. It falsely assured a creator that faces only appear in wide shots, then added framing and a question when asked for a caption alone. It cannot take over the writer role based on this sample.
- DeepSeek handled the correction and a difficult moment well. It sometimes gave extra instructions or markup when the creator needed a single line.

Every comparison used [OpenRouter provider controls](https://openrouter.ai/docs/guides/routing/provider-selection) with collection denied and [ZDR routing](https://openrouter.ai/docs/guides/features/zdr). Review account-level safety retention, upstream terms, caching and direct Google usage separately. These flags do not promise universal zero storage. Use fictional cases for future comparisons, even when a member has joined the optional study.

### What price could a switch support?

Only direct text work changes in this sensitivity test. Media, initial plans, reviews, research, the existing retry allowance and other model roles stay fixed. Selected turns pay for a full alternative pass. The model also pays a full original writer pass on the share needing a redo. The 20% redo rate is a planning assumption. Differences in actual prompt sizes, failures and support could erase the savings.

| Direct text work shifted to GLM | Projected staged free month | Per paid seat at 1,000 | Contribution at $24.99 and 15% commission |
| --- | ---: | ---: | ---: |
| None | $706.70 | $6.94 | 57.24% |
| 25% | $693.30 | $6.61 | 58.54% |
| 50% | $679.89 | $6.29 | 59.84% |
| 60% | $674.53 | $6.16 | 60.36% |

On the conservative rate card, the 25% option would save **$13.40 for the pilot**. Even a 50% shift falls short of the target at $24.99. At the listed promotional writer rate alone, the original mix models $5.68 per paid seat and 62.25% at $24.99. Keep the lower price under consideration until promotion timing and real costs are known. For the MVP, start with duplicate public research, idle accounts and unnecessary retries. No price or routing change is activated by these calculations.

```sh
node scripts/beta/economics/index.mjs --channel=pilot --textModel=glm --textShare=0.25 --textRedo=0.20
node scripts/beta/economics/index.mjs --people=1000 --price=24.99 --channel=apple15 --pack=bulk --textModel=glm --textShare=0.5
```

The two commands above are offline. To rerun paid trials separately, select one of `current`, `glm`, `gptoss` and `deepseek` with a test key. Each command allows at most one dollar in reserved charges and three fixed fictional threads. Treat search, video and review as separate experiments. Use fresh scenarios for the next release decision.

```sh
MAYA_WRITER_TRIAL=current npx vitest run --config tests/beta/live.config.ts tests/beta/writers.live.ts
MAYA_WRITER_SET=second MAYA_WRITER_TRIAL=current npx vitest run --config tests/beta/live.config.ts tests/beta/writers.live.ts
```

Review the [operator report](USAGE.md) weekly. It can show counts, cost coverage and scheduled shared reads while withholding small groups. It cannot score the quality of a private conversation. Use voluntary feedback and controlled trials to assess that.

### Metered development example · December 18

The 20-case [Expert Bench](EXPERT.md) run on harness 4 used separate, unpaired test accounts. Their recorded service entries totaled **$0.17820** before evaluation judges. This includes $0.13833 in model calls routed through OpenRouter outside the review steps, $0.01835 in reply checks, $0.01213 in direct Gemini usage and $0.00940 in other entries. The 40 additional grading calls recorded $0.01514. The four line items are rounded independently.

This is a trace of 98 service ledger entries for those test accounts. It excludes shared work without an account, carrier charges, fixed subscriptions and unrecorded costs. Some replies use deterministic code, public evidence can be cached and the cases are selected for evaluation. Do not turn that average into a monthly price. Reconcile real usage across the whole ledger and vendor statements as the pilot grows.
