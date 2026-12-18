# Creator program review

Checked 18 December 2026 UTC for Maya’s US adult beta. The catalog covers 20 public routes, including 11 additions. A passing check establishes that the reviewed language was present when checked. Selection, local availability, downstream forms, rates and payment remain unconfirmed for an individual creator.

## When a fee is available

Count a fee only when the selected track pays for a post or approved work regardless of sales. Only Twirl and Wobo explicitly allow a portfolio to stand in for an audience among these additions. Show those options before asking a new creator to grow a following.

| Official source | Who should see it | What to check before applying |
| --- | --- | --- |
| [Twirl](https://www.usetwirl.com/for-creators) | US product video makers with an intro, portfolio and basic editing skills. No follower minimum. | Signing up grants broad advertising and reuse rights. Expect a clean edit and a subtitled cut. Each campaign requires separate selection and approval. |
| [Wobo](https://www.wobo.ai/creators/) | Job search or career creators with at least two samples and a natural on-camera style. Pick the video creation track. | Wobo can publish clips on its channels and in ads. Confirm location, fee and usage before filming. Use fictional résumés in demos. |
| [Cogni](https://cogni.cards/creators) | US learners already sharing study content on short-form channels who are comfortable on camera. | The suggested schedule is 5–7 videos weekly. Check the workload, rate and rights. A general student profile alone is insufficient. |
| [Flipify](https://www.flipifyapp.com/creator-program) | Adult resellers with their own social account. Payment depends on verification of the published post. | [Program terms](https://www.flipifyapp.com/creator-programme-terms) limit applications to one per account. Review permissions for music and anyone on camera. Check payout minimums and local access. |
| [Tuxedo Action](https://tuxedoaction.com/pages/tuxedo-action-creator-program) | Active menswear creators with fashion video experience. Track B pays for approved work. Track A is gifting with possible commission. | Agree on deliverables, posting requirements and pay first. Check delivery and privacy before sharing measurements. |
| [Campspot](https://www.campspot.com/about/campspot-creators) | Adults who already booked through Campspot and actively post camping videos to a public TikTok or Instagram. | The beta has limited slots. Plan on 2–4 videos monthly and check marketing rights. Skip this if a prior booking is unconfirmed. Never suggest booking to qualify. |

## Referral, community and product options

Exclude these routes from a fees-only request. A potential bonus for an ad, access to gear or points for challenges does not establish a production fee.

| Official source | Fit and limits |
| --- | --- |
| [Pepper](https://partner.peppertheapp.com/) | Recipe creators can earn for sign-ups from a shared link without a follower minimum. The application asks for a shipping address. Check the [terms](https://partner.peppertheapp.com/terms) and privacy before sharing it. |
| [Varlo](https://www.varlo.com/pages/creators) | Endurance athletes of any audience size can earn sales commissions. A separate payment depends on Varlo selecting the clip for an ad. Check gear costs and usage rights. |
| [CORSAIR](https://www.corsair.com/us/en/s/creator-program) | Gaming creators, reviewers and streamers are assessed for different tiers. Commission may be available. Check platform, audience and competing brand restrictions. |
| [The INKEY List](https://www.theinkeylist.com/pages/the-inkey-collective) | US residents aged 18+ need a public TikTok, Instagram or YouTube account with at least 500 followers. Challenges earn points for rewards such as product vouchers. The program pays no commission. |
| [Nolan Interior](https://nolaninterior.com/pages/influencer-affiliate) | Home and interior creators can earn on referred sales. Confirm the rate, products, shipping and brief. |

## Original routes rechecked

| Official source | Evidence retained |
| --- | --- |
| [ReciMe](https://www.recime.app/ambassador-program) | Application without a follower minimum. Earnings depend on subscriptions. |
| [Coody](https://coody.us/pages/collaboration) | Audience description and a public creator inquiry contact. No active brief or fee established. |
| [soona Collective](https://soona.co/collective) | Studio styling applications require a portfolio. Check availability in Austin, Denver or Minneapolis. |
| [12th Tribe](https://www.12thtribe.com/pages/12th-tribe-community) | Gifted clothing. Public TikTok or Instagram and 3,000 followers on the most active platform. |
| [Ulta Beauty](https://www.ulta.com/company/affiliate) | Social creators apply through UB Creates. |
| [Therabody](https://www.therabody.com/pages/affiliates) | The influencer path includes individual social creators. |
| [Govee](https://us.govee.com/pages/content-creator) | Creator application and commission information. |
| [Razer](https://www.razer.com/creator-program) | Age 18+, competing program restrictions and a tier covering up to 5,000 followers. The number and tier direction must appear together. |
| [soona video work](https://support.soona.co/welcome-to-soona-ugc-creator-guide) | US creators can apply with 3–6 sample videos. Paid campaigns require separate applications after acceptance. |

## Verification and privacy

- The review used direct unauthenticated GETs to the exact program URLs above, with the same `probe` and `confirms` logic as [verification.ts](../../convex/partnerships/verification.ts). All 20 returned HTTP 200 HTML within seven seconds and 2,000,000 bytes, with no redirects. All required cues passed. Preserve the final slashes on Pepper and Wobo.
- `creator.program.v2` invalidates old results. A visible closure overrides positive text. Numeric checks protect against larger thresholds, and hidden or disabled controls, embedded code, attributes and stale templates cannot supply missing terms.
- The static check handles common hiding attributes, classes and inline styles. External styles and JavaScript are not evaluated. INKEY’s FAQ requires a preceding visible toggle linked to the answer. Twirl and Wobo use specific entrance animations that start at zero opacity. Recheck those three pages manually if the markup changes.
- The live check held bodies in memory only. No creator identifiers, search terms, email, cookies, credentials, forms or tracking parameters were sent. The audit records only public source links, review date, classification and results. Maya may share the boolean verification result by versioned program key. Keep creator evidence, eligibility, saves and outcome history private.
- Recheck the source when terms, eligibility or links change. Review the full relevant section, especially for programs with multiple tracks. Anchor the words before numeric limits to avoid a larger number matching by suffix. Update [the reviewed entries](../../convex/partnerships/reviewedRoutes.ts) and invalidate superseded cached evidence by changing `SOURCE_KIND`. Suppress a route while evidence is missing or intake has closed.
- Run `./node_modules/.bin/vitest run convex/partnerships/__tests__/{reviewedRoutes,sourceVerification}.test.ts` for offline checks. They exercise missing evidence, hidden text, intake closures and changed conditions. Run a fresh public check separately before shipping changes to a route.
