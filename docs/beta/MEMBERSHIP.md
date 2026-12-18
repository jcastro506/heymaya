# One membership at $19.99

Keep the invitation pilot free. Test one monthly membership with all features afterward. No purchase is enabled by this forecast and the pilot never converts automatically.

**At 1,000 paying creators, plan on $6,029 per month for the four suppliers.** From $19,990 billed, that leaves $13,961, or 69.8%. A month with much heavier use leaves $9,383, or 46.9%. There is no measured average for a paying cohort yet. Use the pilot to replace these assumptions.

This is a 30-day estimate in USD starting January 1, 2027. It covers model usage, Zernio, ScrapeCreators and Linq. Everything else is excluded, including payment fees, router funding, infrastructure, marketing and payroll. The remainder must cover those expenses before a profit can be determined. No live billing or creator records are used.

## What a month costs

Both columns assume every active member pays, 200 members connect a TikTok account, 100 are new and the writer costs twice its current listed rate. The 60% planning target allows $7,996 for these four suppliers.

| Monthly estimate | Mixed use | Heavier use |
| --- | ---: | ---: |
| Model calls, video review and embeddings | $3,521.73 | $7,246.60 |
| Zernio | $418.00 | $418.00 |
| ScrapeCreators usage | $809.11 | $1,142.62 |
| Linq estimate | $1,280.00 | $1,800.00 |
| **Total** | **$6,028.84** | **$10,607.22** |
| Per paying member | $6.03 | $10.61 |
| Left at $19.99 | $13,961.16 | $9,382.78 |
| Share left | 69.84% | 46.94% |
| Minimum price for 60% left | $15.08 | $26.52 |

The mixed month has 500 light, 400 typical and 100 heavy users. The heavier month has 400 light, 350 typical, 200 heavy and 50 extreme users. These are usage examples within a single plan.

| Per creator per month | Text questions | Private clips for feedback | Public links | New posts observed |
| --- | ---: | ---: | ---: | ---: |
| Light | 20 | 2 | 2 | 6 |
| Typical | 60 | 10 | 6 | 14 |
| Heavy | 250 | 60 | 25 | 40 |
| Extreme | 900 | 240 | 90 | 90 |

A mixed month has 59,000 questions and 11,000 private clips in 4,500 requests. Maya watches and suggests changes. The model includes no video rendering or publishing. It includes discovery, newly posted videos, first plans, scheduled follow-ups and a 5% retry provision. It assumes modest watchlist overlap, no reuse discount for video watches, and no prompt caching discount. Private footage is never pooled across creators. See [workload inputs](../../scripts/beta/economics/inputs.mjs) and [calculations](../../scripts/beta/economics/model.mjs).

## Separate a free phone test from the business plan

[Linq's free CLI line](https://linqapp.com/cli) supports personal testing with up to 20 unique contacts on a shared sender. An allowed contact must [message the number first](https://github.com/linq-team/linq-cli#contacts-shared-line). The [seven-day web sandbox](https://linqapp.com/pricing) is a separate offering. Neither the presence of a sender nor a sandbox banner establishes the entitlement on the other service.

For a two-contact developer test, the phone charge is $0. Under the same January workload assumptions, with both contacts new, no paid analytics connections and small credit packs, 30 days consume about $10.83 in model and research usage. Starting with no research credits would require $54.30 in total outlay, including a $47 pack. These are workload estimates. The free test has no revenue or margin.

Confirm the line and business terms with Linq before any creator rollout. A free pilot for creators can still cost Maya money. The business estimates below give no discount for testing capacity.

## Replace the phone estimate first

[Linq Business](https://linqapp.com/pricing) lists $260 a month and one dedicated line. Core messaging is contact-based with unlimited messages. Neither the final cost for 1,000 contacts nor the price of extra lines is confirmed. Until there is a quote, set aside $0.50 per active contact and $260 per additional line. This may overstate the bill if contacts are included or understate it if they cost more.

The mixed estimate includes $260 for the first line, $520 for two more and $500 for contacts. It projects 171,200 inbound and outbound message parts, with a peak of 11,994 in one day after doubling the busiest day. The heavier month peaks at 24,313. Planning for 5,000 per line gives three and five lines respectively. [Linq recommends up to 7,000 per day per line](https://docs.linqapp.com/channel/imessage/guides/resources/faq/). Line reputation and the pace of new conversations can constrain growth earlier. An estimate does not authorize adding lines, moving conversations or sending invitations.

Ask for the **total recurring monthly price** at those volumes, covering the contact allowance, overages, line count, minimums and any channel fees. Confirm what counts as a contact and whether existing relationships keep their number. A quote replaces the full estimate. If the mix changes enough to require more lines, get a matching quote.

| TikTok accounts linked | Zernio | Mixed margin | Heavier margin | Maximum monthly Linq bill for 60% in mixed use |
| ---: | ---: | ---: | ---: | ---: |
| 200 | $418 | 69.84% | 46.94% | $3,247.16 |
| 500 | $718 | 68.34% | 45.44% | $2,947.16 |
| 1,000 | $1,218 | 65.84% | 42.94% | $2,447.16 |

With everyone linked, a hypothetical $2 per contact plus three $260 lines would leave 58.33%. In the heavier month at 200 linked, the other three suppliers alone exceed the $7,996 target by $811.22.

## Other supplier assumptions

- **Models.** The mixed month includes $2,411.96 in routed calls, $1,101.47 in direct video review and $8.29 in embeddings, before rounding the total. [Google](https://ai.google.dev/gemini-api/docs/pricing#gemini-3.8-flash) lists $1.50 input and $7.50 output per million tokens for Gemini 3.8 Flash starting in January. [OpenRouter](https://openrouter.ai/google/gemini-3.7-flash) lists $0.75 and $3.75 for Gemini 3.7 Flash. Doubling the latter in the budget tests the end of the discount. At its listed rate, mixed use costs $4,839.84 across the four suppliers and leaves 75.79%. Small checks, video fallbacks and retries are included. Compare [quality and cost](ECONOMICS.md#which-model-should-write-the-texts) before changing the writer.
- **[Zernio](https://zernio.com/pricing).** Count connected social accounts separately from phone contacts. In one workspace the first two are free, the next eight cost $6 each, the next 90 cost $3 each, and additional accounts cost $1 each. Use actual monthly billable account counts and any negotiated terms.
- **[ScrapeCreators](https://scrapecreators.com/pricing).** At $497 for 500,000 credits, 813,992 credits cost about $809.11 by usage. Starting empty takes two packs and $994 in cash, leaving 186,008 credits. That takes the first month's four-supplier outlay to $6,213.73. Buying only $47 packs of 25,000 would leave 66.23% on consumption. The heavier month uses about 1.15 million credits. Check volume terms before purchasing.

Supplier pages checked December 18, 2026 UTC. Rates, discounts, endpoint weights and enterprise terms can change.

## What would make this lose money

At fixed mixed usage, 302 of the 1,000 active members must pay $19.99 to cover the four bills. With 750 paying, 59.79% remains. At heavier usage, 531 must pay to cover the bills. If everyone is heavy and connects analytics, the four bills exceed revenue by $112.66 even with all 1,000 paying. Do not promise unlimited high-volume review on the strength of the average.

| Paying members | Mixed cost with 20% linked | Planned lines | Share left |
| ---: | ---: | ---: | ---: |
| 50 | $555.18 | 1 | 44.45% |
| 200 | $1,374.19 | 1 | 65.63% |
| 1,000 | $6,028.84 | 3 | 69.84% |
| 10,000 | $56,653.65 | 24 | 71.66% |

The 50-paying example is separate from the free pilot. For the hypothetical free 5 → 15 → 50 rollout modeled from December 17, the same four suppliers cost about $546.47 with the small research packs, or $567.59 including whole-pack purchases from zero balance. The pilot earns $0. These figures assume healthy lines and all required approvals.

## What to measure before charging

1. Reconcile aggregate routed tokens, direct video and embedding usage, billable linked accounts, research credits consumed, line charges and contact counts against supplier statements. Separate consumption from cash purchases. Treat missing usage as unknown.
2. Compare total spend and the share concentrated in high-volume use against the mix above. Use minimum group sizes, coarse counts and the existing retention policy. Do not retain prompts, message bodies, handles, footage or phone numbers for pricing. The operator dashboard is a usage estimate. Supplier bills still need reconciliation.
3. Reforecast each week. If the four costs approach $8 per paying member, investigate duplicate reads, unnecessary retries and low-value background work first. Preserve replies, user control and requested video feedback. Test cheaper routing on unseen examples before changing live quality.
4. Check willingness to pay with people who posted and people who stopped. Confirm the Linq quote and a realistic usage distribution before enabling paid enrollment.

## Run the estimate locally

From the repository root, run any one command. Replace the illustrative phone quote with a monthly total for the selected cohort.

```sh
node scripts/beta/economics/membership.mjs
node scripts/beta/economics/membership.mjs --shared-test=2
node scripts/beta/economics/membership.mjs --profile=tail --zernioShare=1
node scripts/beta/economics/membership.mjs --phoneQuote=3000 --json
node scripts/beta/economics/membership.mjs --people=10000 --writerFactor=1
node scripts/beta/economics/membership.mjs --payerShare=0.75
node scripts/beta/economics/membership.mjs --help
```

The [offline calculator](../../scripts/beta/economics/membership.mjs) prices consumed credits, rounds required prices up to cents and checks that a quote cannot stack with line or contact reserves. Negative phone headroom means the target is out of reach even with free messaging. The [older operating budget](ECONOMICS.md) has a different scope.
