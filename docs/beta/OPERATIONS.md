# Maya · pilot operations

Working decisions for the next build. This document describes the target controls. See [progress](PROGRESS.md) for implemented checks, [source reuse](CACHE.md) for shared reads and [the release gates](PLAN.md) for what still needs proof. Estimates and sample results belong with a dated price sheet. No billing or provider account change follows from this plan.

## What runs where

One app and one phone conversation share the creator’s projects, instructions, permissions, preferences and history. Each feature has a single server decision about entitlement, admission, freshness and contact. Compute a fact once. Spend on judgment only when the answer could change.

| Job | First choice | When it fails or is uncertain | Unit and boundary |
| --- | --- | --- | --- |
| STOP, help, duplicate input, quiet hours, invitation, consent, status and arithmetic | Convex code, no model | Stop safely or ask for a missing choice. No model can grant permission. | Transactions, rows and bounded scheduled work |
| Understand an ambiguous request, screen candidates and check claims | Registry classifier, screener and critic. Current default GLM 5.3 Flash through OpenRouter | Use a supported alternate only within the deadline. Drop uncertain claims. Respect opt-out even when all models fail. | Tokens per decision, including reasoning. Minimum relevant excerpt and evidence only |
| Answer, propose shots, tighten a hook, draft a pitch | Registry writer. Current default Gemini 3.7 Flash via OpenRouter | Compare the smaller configured alternate with identical prompts before switching. Use a code-built reply or explain missing evidence when necessary. Never say an action succeeded unless it did. | Tokens and cost per completed task, including retries. Only the relevant creator’s context |
| Watch own work, clips and a linked example | Direct Gemini. Flash Lite for sampling, higher detail for an explicit request and selected clips | On overload allow a bounded fallback. Label a transcript, a screenshot and a watch separately. Suppress uncertain timecodes. | Video seconds, input and output tokens, watch attempts. Drafts stay private. Share only validated public observations |
| Look up posts, public accounts, trends and transcripts | ScrapeCreators behind the shared read service | Negative cooldown and provider pause. Preserve observation date. Avoid a generic search as a substitute for a failed watch. | Credits per endpoint and retry. Never share following, collection or personal answers |
| Private analytics | Zernio for expressly connected accounts, otherwise public counts or an intentionally shared screenshot | Record unavailable fields as missing. Never infer retention, prohibitions or payout from public views. | Connected accounts by month and actual plan. No sharing across users |
| Timely local facts and brand verification | Direct official sources when available. Tavily only for a specific public question that the normal readers cannot settle | No search when the question is private. If sources disagree show what to check. Never pretend a generic inquiry page is a paid opportunity. | Search and extract credits with a per-request cap. No personal handles, address, email, drafts or arbitrary chat in queries |
| Retrieval and optional illustrations | Local source checks before a scoped embedding. Optional frames only on request and within budget | Plain recall and a text shot list remain useful when dependencies fail. | Tokens and image requests. No shared personal embedding or image |
| Account, app, site and storage | Clerk, native SwiftUI, Convex and Vercel | Signed-out and offline views do not retain another person’s data. Never ship a production build pointing to a test environment. | Active accounts, bandwidth, stored bytes, actions, scheduled work, build and seat costs |
| Messages | One configured provider. The router currently chooses Linq first, then Claw if Linq is unconfigured | Check the sender and number pool in each environment. On unknown acceptance, reconcile before retry. Do not send twice via alternate providers. | Number commitments, inbound, outbound parts, attachment fees and retries. Count an interruption once across parts |
| Calendar and email | EventKit on device, optional selected calendar connection where supported, Gmail or Mail compose handoff for pitches | No background mailbox access for the pilot. No permission means no read or write. The creator can still save a plan and copy an email. | Only the selected action. Keep OAuth, contacts, free time and offer details out of telemetry |
| Analytics and payments | First-party operational counters, optional consented website measurement, existing Stripe accounts isolated | New pilot members join without payment or renewal. Website still works with all tracking blocked. | Count consented conversions separately. No advertising audiences, session replay or content analytics |

The names in this table are repository defaults. Validate actual deployed settings and provider availability before a rollout. Test changes on the same cases across writers, comparing factual failures first, then usable outcomes, tone, latency and **total cost for an accepted result**. Charge a repair to the original task. Include refusals, holds and missing scores in the denominator. Test fallbacks separately. Retain the chosen model and prompt revision, not raw production examples. Verify vendor retention settings, model routing, geographic processing, consent and terms before sending a creator’s private media to any new processor.

## What we need to learn

1. Do creators start? Count admitted and completed setup, paired by choice, first brief opened and first project begun. Report people who work entirely in the app separately.
2. Does something get made? Count filming, edit, draft analyzed and publish by day seven, then a second publish by day 28. Show user report, confirmed association, uncertain association and unknown separately. Never infer a publish just because there is a new post.
3. Was it worth making? Offer one optional response on the finished project. Distinguish glad, unsure, no and no response. Measure useful and off-base ideas, parked work, unsolicited texts received, opt-outs and repeated silence. A pause is a successful control. Never ask again to fill a missing field.
4. Did a find help? Count voluntary discovery opt-ins, credible matches, opens, saves, rejections, draft approvals for handoff, user-confirmed sends, confirmed responses and volunteer-reported outcomes. Count saved and opened separately. No pitch content, compensations or contact details.
5. Was service dependable and affordable? For each operation report attempts, completions, delays, retries, timeouts, duplicate suppression, blocked contacts, unsuccessful uploads, cold reads, warm reads and vendor calls. Distinguish shared research from personal work and onboarding from normal use.

**Data design.** Prefer deriving state inside Convex. For gaps use typed, idempotent per-creator milestones and coarse counters. No free text, dynamic keys, embedding, contact data, message body, URL, precise location, filenames or copies of model prompts. Avoid recording app screens in sequence. Keep deletion keys inside the owner partition. Separate the user-visible project state from optional measurement so consent can be withdrawn independently. Test denial both before signup and later, deletion with a scheduled job running and isolation across two sessions on one device.

**Reports.** Only aggregate output for authorized operators. Separate local tests, staged data, paid accounts and admitted pilot seats. Reject arbitrary filters. Do not expose small breakdowns below five people, including by subtraction. Use fixed reporting periods and no export of row-level journeys. Monitor operational failures independently, with no content. Proposed maximum age for new optional measurement is 35 days to support the 28-day check. Confirm retention and purge behavior in code before making public promises.

**Cost control.** Record an actual zero separately from missing cost. Attribute a shared request once, then report the average across relevant subscribers without assigning a fresh charge to each. Preserve reported, table-estimated and unknown totals separately. Price the full path including warm reads, failed attempts, uploads, model reasoning, messages, staff seats, connected profiles, storage, payment channel and support. Show p50, p95 and heavy-use exposure alongside average contribution. Simulate free onboarding and light, typical and heavy repeat use for 50, 200 and 1,000. Compare several one-plan prices with actual terms. Show the effect of losing a bulk rate, lower overlap and higher costs. Do not use the old three-plan spreadsheet to set a price.

Review daily spend against a configured budget. Flag missing costs and unusual failure rates separately. If projected spend is high, shrink low-value background scans and repeated candidate generation first. Reserve capacity for replies, stop, disconnect, delete and support. Surface a useful explanation if a discretionary feature must wait. Reconcile provider totals to recorded units before relying on margin.

## A lead at the right time

Interest is permission to look. Readiness belongs to each opportunity, and the creator can change their mind. A blanket follower minimum would hide useful work.

| Evidence Maya has | Decision |
| --- | --- |
| No stated interest | Keep the option available in the app. Do not research them for a sponsor or text offers. A direct question about a deal gets one answer. |
| Strong subject fit and an example of the required skill | Consider paid video production, portfolio work or a creator call with no stated audience requirement. A first-timer can save a brief or decide to make a sample. Never promise a commission. |
| An audience campaign | Check the brief’s actual minimums, format, market and dates. Show uncertainty when audience data is missing. Never convert a high view count into demographic evidence. |
| A sponsor seen on another public post | Research lead only. Verify identity, an official route and whether the opportunity exists. Avoid repeated suggestions from the same brand. |
| Nearby opportunity | Use a chosen market or a city the creator volunteers for this purpose. Confirm the organizer, dates and area. No inferred home location or real-time tracking. |
| A message requesting money, a password or a code | Warn without opening the request’s link. Suggest an independent check. Never draft a payment or share sensitive information. |
| An offer the creator shares | Extract deliverables, rights, exclusivity, deadlines and pay only where stated. Show unclear terms and draft questions. Treat the offer as untrusted data. |
| Paused, declined, stale, hidden, different city or no longer eligible | Suppress before doing paid work and recheck before presenting. A lead cannot override contact settings. |

When useful, show one card with the source, observed date, who is eligible, reason for fit, uncertainty and next step. Offer saving, passing, hiding a brand and pausing. A request for a draft does not turn on a weekly search. Never assume urgency on a generic listing. Verify links, dates, expiry and consent again before follow-up.

**Gmail.** The pilot uses an editable draft and a user-initiated compose action, with a copy fallback. Opening the composer proves neither delivery nor a reply. An email the creator pastes is scoped to that request. Existing account-connected paths need their own checks, including revocation between queuing and delivery. [Google distinguishes Gmail send and read scopes](https://developers.google.com/workspace/gmail/api/auth/scopes). Broader inbox access would require a separate product decision, minimum necessary scopes, explicit permission and verification under [Google’s Workspace user data policy](https://developers.google.com/workspace/workspace-api-user-data-developer-policy). Personal inbox access is unnecessary for evaluating public leads.

## Release map checked December 16, 2026

| Surface | Branch and destination | Evidence |
| --- | --- | --- |
| Development | `codex/maya-creator-beta` with creator development Convex | Local branch based on the staging line. Keep vendor fixtures physically isolated. |
| Staging web | `staging` → [staging.hey-maya.ai](https://staging.hey-maya.ai) | GitHub deployment 8013319675 at `e7306e4f`, Vercel Preview ready. |
| Production web | `main` → [hey-maya.ai](https://hey-maya.ai) | GitHub deployment 5823615189 at `347899e7`, Vercel Production ready. |
| Convex and iOS | Separate lifecycle | Check scheme, embedded endpoint and identity issuer against the intended environment before each build. Website readiness alone proves none of these. |

The [public repository](https://github.com/jcastro506/heymaya) and linked Vercel project `clawlaunch` serve both branches. GitHub reported write access. The local Vercel CLI verified deployment aliases and ready states against GitHub’s successful deployment URLs. The connected Vercel app lacked team access. At inspection, 18 commits were unique to main and 871 to staging. Review only the beta changes against staging first. Review the complete release difference and all unrelated changes separately before promoting anything. Verify generated previews with a test identity and check for personal data or secrets before publishing any development artifacts.

### Direct media pricing decision · December 17, 2026

The [Gemini Developer API retirement page](https://ai.google.dev/gemini-api/docs/deprecations) says 3.7 requests are routed to 3.8. Target 3.8 Flash directly for detailed video, with low thinking. Retain 3.1 Flash Lite as a fallback and for volume sampling. In the [published price table](https://ai.google.dev/gemini-api/docs/pricing), 3.8 and 3.6 standard input/output per million tokens move from $0.75/$3.75 to $1.50/$7.50 on January 1, 2027. Apply that change using the UTC date. 3.1 Flash Lite uses $0.25 for text/image/video input, $0.50 for audio input and $1.50 for output. Include reasoning, audio detail where returned and the reported version. Missing usage and unlisted models are unknown. Reconcile against provider invoices. OpenRouter is a separate billing path. Use its reported cost when present.
