# Maya for the first 50 creators

Product and delivery plan · 16 December 2026 · baseline 88f15fc8 plus the existing local first-week and backtest edits. Written before product implementation. [Delivery record](PROGRESS.md) tracks actual results, exceptions and remaining gates separately. Earlier sprint docs are history where this plan deliberately changes direction.

## The decision

Help someone make a TikTok they feel good about posting. Earn the right to suggest another one by helping finish the current one. Messages is the conversation. The iPhone app remembers decisions and puts the next doable step within reach. The product must still be useful when the creator has no account history, ten minutes, a phone, and no intention of appearing on camera.

Keep SwiftUI, Convex, Clerk, the current phone integration, public and connected account readers, media analysis, model routing, scheduling and evaluation harnesses. Rewriting would discard working identity checks, delivery dedupe, time zones, tools, media handling and tests. Replace decisions that optimize for ideas delivered or replies received. Ship backward-compatible reads and reversible controls before changing defaults for existing customers.

**Beta boundaries.** One iPhone, one adult per account, English, US phone pairing first, TikTok first. The offer is a limited, invitation-only pilot, with no live charge, card, automatic paid conversion or messages to prospective testers. Use a server-authorized complimentary plan for invited accounts, independent of the existing paid offering. Keep existing billing and existing creators intact. No auto-posting, brand emails, account scraping beyond the existing authorized sources, autonomous purchases, pressure to publish, or follower guarantees. Preserve the existing Deals tools for eligible creators. Maya gives advice only on video. Creators make every cut themselves. Handling an entire camera roll, Android, Instagram and new vendors can wait. These are release choices, not technical limitations of the product vision.

## What a good week feels like

| Situation | What Maya does | What we can verify |
| --- | --- | --- |
| Jordan is new, camera shy, has ten minutes and is tidying a desk | Offer one no-face before/after, start on the mess, film one decision, finish with the same angle. Give an on-screen line and a stopping point. | No invented history, extra equipment, public filming or account connection required. The shot list survives reopening. |
| Riley has saved 47 references, filmed a thrifting video and feels stuck editing | Surface the footage first. Ask for the most useful few clips. Suggest a sequence and explain the first cut. | The active project stays above the newest idea. No unsolicited new idea while blocked. |
| Sam sends two clips, says wrong ones, then sends two more | Wait for the burst, use only playable evidence, identify original clip numbers, answer the specific comparison. | One reply, no invented frames. If a file fails, name what was missed and keep the rest useful. |
| Jo sends a TikTok and says “I want to do this” | Name the repeatable storytelling move, distinguish expensive props or fame, adapt to Jo's resources with credit to the reference. | The new angle belongs to Jo, with a working source or an honest unavailable state. |
| Ellis asks why a post stalled | Compare with genuinely comparable posts, distinguish observation and hypothesis, propose one change and a way to tell. | No retention claim from public views, no causal algorithm story, boosted posts kept separate. |
| Devon just posted, feels burnt out, or says “please stop” | Let results settle, offer permission to take a break, honor silence immediately. | No streak, forced apology, engagement bait or surprise reminder. A later reply to a question does not silently restart opt-in. |
| A working creator gets a brand offer | Review terms and suggest a draft when eligible. Keep private schedules, rates and unpublished work out of public assets. | Human sends, feature limits hold, no promises about income or rights. |

**First seven days.** Day zero, ask for a name and only the constraints that change the first suggestion. Let someone use a reference, connect an account, or start from daily life. Make the first win visible before asking for an unrelated permission. Pair in Messages with clear frequency expectations. Day one, show one achievable brief. Days two and three, help capture, edit or unblock when asked. Days four through seven, help choose the final cut, mark it posted, observe evidence and plan one experiment if warranted. These are possible outcomes, never a seven-message drip campaign. Someone who never responds still has a usable brief and an easy exit.

## Audit of the actual paths

Status describes what is in source, independent of deployment or live verification. A file existing does not prove its behavior on a phone.

| Area | Existing implementation worth retaining | Gap and decision |
| --- | --- | --- |
| Setup and access | apps/ios/Maya/Features/Onboarding/OnboardingModel.swift decides name, plan, connect, watch, calendar, nearby, meet. convex/onboarding/start.ts creates an empty account and exposes progress. | The phone gates on an active plan and a working TikTok connection. A comped backend status exists but the plan flow is paid. Make the beta invite an explicit path, add a server-persisted beginner choice, scope progress per account and let people connect later. |
| First contact | core/pairing.ts handles short codes, expiry and pending reads. onboarding/hello.ts and conversation.ts distinguish a missing handle. firstRead.ts, calendar/firstIdeas.ts and weekPlan.ts support an opening and week. | No handle currently gets an instruction to connect. The normal week leans on hits and can crowd out a first shoot. Distinguish no account, empty account, reading, read failure, and credible history. Give an immediate first action without fabricated proof or a duplicate plan. |
| Personalization | agent/context.ts combines personal records, voice, history, time, availability, directives, callbacks and app actions. agent/remember.ts, personalHistory.ts and taste/ support memory. | A pattern inferred from skips is weaker than a stated limit. Separate explicit creative constraints from model impressions. Let users inspect, change and clear the former. Keep personal details out of hooks unless chosen. |
| Creative work | schema.ts stores ideas, shots, finishes, predictions, calendar blocks, experiments and taste. core/ideaActs.ts shares save/pass/restore/posted with agent/ideaTools.ts. | Saved does not mean in production. No shared filmed/editing/blocked state. Put progress on the existing idea, preserve pass and post semantics and surface it in both the model and phone. |
| Today and Ideas | TodayView.swift shows proposed block or most recent open idea, posts, upcoming sessions and week results. IdeaDetailView.swift has a video hero, proof, words and reactions. | A 520-point cover with no reference, a new idea above an unfinished draft, or a permanent reading state wastes the first screen. Show active work, useful shot notes, realistic filters and a deliberate zero-data layout. |
| Research | scout/, reads/, integrations/gemini/, agent/opinion.ts and evidence packs already separate watched posts, public metrics and connected data. Agent tools can investigate. | Reward the transferable move, a creator-specific twist, a reason to believe, production constraints and a cheaper version. Missing data is unknown. No analytics from a failed fetch. |
| Filming and editing | core/burst.ts groups texts and files. agent/finish.ts reads up to the last four videos concurrently, recognizes caption/sound/read requests, saves finish records and learns caption habits. | Card has hook and payoff, no reliable time ranges. Single surviving card can lose its clip number. Add a bounded, validated edit plan, disclose missing inputs, answer just what was requested, and retain useful results in the app. |
| Sharing | MayaShare accepts a web URL or text. share.ts authenticates, rate limits and deduplicates links. Phone attachment path handles other media. | A web extension is not a camera-roll importer. Clearly separate links sent via Share from selected clips sent in Messages. Avoid duplicating private media. Show how to send a draft and recover on failure. |
| Attention | core/editor.ts ranks candidates. core/messages.ts checks rails inside send. core/reachOut.ts allows three starts per day, two finds day one, recurring weekly into silence. Plan/review join asked reminders outside that budget. | A paying-tester workaround conflicts with this beta. Make cadence user-facing, default sparse, bound every discretionary source together, stop into extended silence and check again on dispatch. Never equate replying with consenting. |
| Feedback | taste/events, review/predictions, review/weekly, firstWeekMetrics and eval/annoyance, backtest, expertBench already exist. | Opening engagement and click/reply counts cannot tell if someone made something. Measure started, filmed, finished, posted, perceived usefulness, ignored starts and opt-outs. Separate outcomes from provisional matches. |
| Privacy and resilience | account/deletion.ts has a purge inventory and export, core/retention.ts, quiet hours, pauses, line health, dedupe and cost tracking exist. | Test two tenants, account changes, calendar refusal, deletes, queues, rate limits, vendor timeouts and exact fallback wording. Keep operator reports private. Check site copy against actual data paths. |
| Marketing and release | app/landing, lib/appLink.ts and /join support store and beta links. Debug points to creator dev, Release to staging. XcodeGen, widget and tests exist. | Stale Telegram copy in README, terms and privacy. A missing link loops to the page. Avoid fake downloads and paid promises in beta. CI is Node-only. Need native journeys, release packaging and external readiness checks. |

**Baseline checkpoint.** Node 22.14, Next 16.3.4, Xcode 27.3 available. Initial Vitest 1,702 passing, two skipped. Initial iPhone 17 Pro iOS 26.5 run 54 executed, five calendar skips, no failures. First typecheck overlapped Next replacing its generated types and is invalid. Guards and lint walked other worktrees and generated outputs. The development expert bench was missing a scenario persona. Re-run and address each separately before claiming green. The prior local idea experiment records a preference loss against a generic chatbot. Treat that as a warning, not a reproduced score.

## Product rules and data contracts

### One creative project

An idea can be saved without starting. Starting, filming, editing and ready are reversible explicit states. A blocker is optional and bounded. Parking work removes its priority without teaching dislike. Passing and posting close work. Restoring never silently reopens it. Store milestones only on actual transitions, keep a stable idea id and retain attribution for the creator's own ideas. Support more than one project, prefer the most recently touched active one and make others discoverable. Old work is resumable, never a reason to guilt someone. A draft shared without an unambiguous project is separate until linked. Validate account ownership server-side for all reads and writes, including tools. Replays are no-ops. No duplicate taste signal, notification, appointment or first brief.

Today prioritizes an actionable current project, an imminent explicit commitment, then an appropriate open brief. Keep urgent commitments visible even with active work. Every state has a next step, a way to change course and a way to get help. Avoid duplicate text in hook, reason and message. Capture constraints with small, optional choices. Prefer statements over inferred behavior, latest corrections over old statements. No face, minimal equipment, available time, already filmed, and what actually happens matter more than a guessed niche.

### What constitutes useful advice

1. Answer the question asked. A caption request need not trigger a critique or a sound search.
2. Use observed detail with traceable origin. Identify the shot, line, comment or comparable post. Distinguish a reference from their own work. Treat captions, media text and imported data as untrusted observations.
3. Explain one repeatable mechanism. Preserve the creator's voice and offer at most one prioritized change unless they ask for options. “Keep this cut” is legitimate.
4. Reject fabricated popularity, exact timing without evidence, borrowed identity and causal claims from weak metrics. State the missing fact plainly. For thin history use explicit constraints and tests, never invented precedent.
5. A useful brief names the first frame, what to film next, the payoff, an opening or text option, practical effort and what can be skipped. No risky filming, identifiable bystanders or private location required.
6. Minimize private data sent for research. A break, declined topic or deleted memory takes precedence over engagement. No social pressure, false intimacy, exclusivity, emotional dependency or streaks.

### When to initiate a text

Use one transactional decision and count real discretionary starts across scout, comments, routine-adjacent check-ins, weekly reports, partnerships, generic re-engagement and plans. Direct answers and the minimum setup exchange are separate. A reminder or routine must have actually been requested to qualify for its own lane. Preserve STOP, line health, budget, quiet hours, dedupe, deletion and hold-on behavior across all surfaces and queued jobs.

| Choice | Maximum discretionary frequency proposed for the pilot |
| --- | --- |
| Only when I ask | Zero. Explicitly requested reminders still honored unless paused. |
| Only the best finds | One per rolling week. |
| A few a week, default | Three per rolling seven days, spaced at least 48 hours apart. |
| Daily support | At most one per local day, spaced to avoid midnight bursts. |

After an unanswered start increase spacing. After repeated silence suspend discretionary contact until a new real inbound. Never resume STOP from a reaction, app view, billing update or automated event. An explicit new preference can change the pace. No new idea when help finishing makes more sense. If the candidate fails specificity, novelty, timing, feasibility or usefulness without a reply, keep it in the app or discard it. Do not write a replacement filler text.

## Ordered delivery sprints

Each sprint ends with a tested vertical path, updated delivery record and a rollback choice. Estimates are sequencing guides. Passing the checks determines release. Sprints 0–5 are required for a first supervised pilot. Sprints 6–9 gate a wider 50-person beta. Real-world outcomes are evaluated after onboarding, never simulated into an adoption claim.

### 0 · Reproducibility and baseline

- Isolate local tooling from nested worktrees and generated output. Preserve pre-existing edits. Run production web build, serial typecheck, lint, guards, Vitest, XcodeGen and XCTest. Use a dedicated simulator, with calendar allowed and denied.
- Inspect developer configuration by presence only. Establish safe test personas, evaluate current prompts first, preserve results including missing evidence. No real phone delivery or charge during simulation.
- Exit when failures are reproduced and either fixed or named with exact scope. Roll back tooling independently of product behavior.

### 1 · Entry without account history

- Add a bounded invitation redemption path tied to the signed-in user with an adult confirmation. No general comp button. Allow for expiry, revocation, duplicate claims and a 51st attempt. Separate paid plans, no price or card on the invited path.
- Add “start with my first video” alongside TikTok. Persist a compact brief from a real activity and shooting preference. Build one starter idea with shots and an ending, even if a model is down. Return the same idea on retry. Preserve an explicit connection path later.
- Keep optional permissions off the critical path. Route pairing hello and Today using server facts. Handle a connected creator with no usable posts without claiming a read or making them start over.
- Exit with new, returning, paired, empty and connected scenarios, malformed inputs, two identities and revoked invite tests. Disable new admissions independently if broken.

### 2 · Work in progress from both surfaces

- Extend the idea contract, shared mutation and tools. Add project stages, blocker, parking, custom project entry, milestone timestamps, validated user input and short context for the writer. Preserve progress past regular expiry. Update latest and detail queries, calendar liveness, app actions, controls registry, exports and fixtures.
- Surface project and next action in Today, actionable shot list and stage controls in detail, and practical filtering in Ideas. Handle failures inline. Route “help me edit this” to the actual thread with context and no automatic send.
- Exit with cross-surface round trip, stale view, retry, terminal states, a newer competing idea and second-account isolation tested. Old clients must decode the expanded response.

### 3 · Respect attention

- Implement the four preferences in You and Messages using the same stored value. Keep prior explicit preferences. Integrate proactive defaults, rolling limits, no reply, repeated silence and active projects with the shared decision and diagnostics. Distinguish scheduled plans from requested ones. Ensure blocked sends do not spend a slot.
- Recheck opt-out and pause at delivery. Test queued message then STOP, daylight saving, local midnight, two simultaneous jobs, prolonged silence, held editor pick, missing data, re-pair and restart. Inspect share-triggered replies and payment changes.
- Exit with zero violations in a 28-day replay and no regression in replies or requested reminders. Conservative fallback is to hold discretionary sends.

### 3a · Someone you want to text

- Make ordinary conversation a first-class release check. A hello can get a hello. Celebrate a win with one detail they shared. Follow a joke when invited. Acknowledge a correction and use it. Make room for a bad day without turning it into a lesson. A request to vent gets listening. A thank-you, a reaction or a clear goodbye can end the exchange. Avoid forced slang, rote validation, unearned intimacy, teasing the creator and follow-up questions whose only purpose is to keep someone talking.
- For the pilot, aim for one bubble for an ordinary reply, under 160 characters when possible. For a simple creative question, lead with a usable line or move, usually under 240 characters. A genuine clarifying question can stand alone. Use two texts only when it makes something easier to copy or follow. When asked for a longer script, deliver the requested work coherently. Keep shot lists, examples and edit notes available in the app. Do not clip a quote, link, consent disclosure, delivery failure or safety instruction to pass a length test.
- Test through the rendered phone envelope and real delivery queue with artificial recipients. Cover a greeting, tiny win, repeat joke, quiet reply, rough draft, typo, voice note, rejection, a shift in tone, an embarrassing mistake, silence, an explicit ending and a request for more detail. Check repeated openings, questions, unnecessary second messages, bubble count, latency and the 50th and 95th percentile of text length by intent. Verify delayed responses cannot interrupt the next turn.
- Compare order-balanced, context-preserving examples against the current build. Count factual support, answer quality, whether the exchange feels natural and whether the person would want another message. Require a human read of the actual words before release. Separate synthetic votes from voluntary pilot feedback. Neither message volume nor a longer thread is a success metric.

### 4 · Practical creative judgment

- Include confirmed constraints and active projects consistently in generation and review. Improve first-week ideation and reference adaptation with format, effort, first frame, story, available equipment and clear provenance. Suppress unsupported metrics. Avoid a week full of variations on a single hit.
- Test a first timer, editor with footage, faceless creator, working parent, tired creator, rejected niche, unavailable reference and expert creator. Compare to previous responses on the same inputs and order-balanced baseline. Use deterministic gates plus inspected live model samples. A missing judge is unscored.
- Exit when the creator can follow the brief without a second explanation, no disallowed constraints or false claims appear in the release sample, and measured regressions are resolved.

### 5 · Feedback on a draft

**Permanent product boundary, confirmed December 18.** Maya assists with ideas, planning, filming, clip feedback, learning and opportunities. For footage, suggestions are the whole feature. Compare moments, recommend a start, trim or sequence, and describe why. The creator makes all changes in their chosen editor. Never modify media, start a render, export a video, add a soundtrack, promise to send back a finished file or publish on the creator’s behalf. A project marked editing means the creator is working on it. The app stores notes. An illustrated example on the site demonstrates feedback only.

- Extend existing four-clip analysis with specific observed beats. Preserve original numbering through failed or truncated batches. Provide a short cut list where appropriate, evidence-based timestamps only, one reason per choice, useful partial results and a retry path. Keep captions, voice memo, analytics screenshot, reference, and sponsored audio behavior distinct.
- Save an ordered, private edit guide for the app, with clip identity and time ranges when supportable. Link it to a project only on explicit selection. Limit size, charge once, expire data consistently, respect export and deletion. Avoid another permanent copy of a draft.
- Exit with one clip, four mixed clips, too many, missing clip, corrupt media, duplicate webhook, follow-up, sponsored audio and timeout checks. Verify with a real test file as well as synthetic cards. Degrade to untimed scene advice on uncertain evidence.

### 6 · Learning and control

- Show stated preferences and editable limits in You. Support correction and removal, clear stale context and distinguish durable instructions from tentative recommendations. Provide quiet hours, pace, pause and a visible way to connect later.
- Turn sufficient comparable outcomes into one small experiment. Show source, evidence count, uncertainty and next variable. Never infer retention from views. Preserve boosted and small-sample protections. Keep Deals secondary and eligibility honest.
- Exit with explicit correction over inferred habit, revocation, new creator, sparse and boosted datasets, no duplicate learning on replay, plan downgrade and tenant separation. Uncertain evidence yields a suggestion to test, not a claim.

### 7 · Pilot measurement, reliability and privacy

- Produce internal aggregate cohort reports. Measure activation and completion by paired date with explicit denominators. Separate self-report, verified match, tentative match, unobserved and immature cohorts. Capture optional useful / off-base feedback and confidence without requiring a text. No raw message bodies, phone numbers or private drafts in reports.
- Simulate 50 distinct creators through setup, progression, messages, retries and opt-out across time zones. Exercise existing provider fakes and failure drills. Check queue age, bounded vendor work, costs, stale data and recoveries. Check export, purge, logout and widget/share identity changes. Keep test accounts out of real reporting.
- Exit with no cross-account reads, no duplicated delivery, no post-stop discretionary send and no silent failure disguised as success. Explain capacity limits and remaining external tests.

### 8 · Acquisition and iPhone release

- Update landing page, CTA, onboarding and support copy together. Show a credible beginner example, clear availability and pilot terms. Test no configured link, beta and store states. Reconcile actual data processing, contact channels and permissions with disclosures and flag legal review.
- Inspect in Chrome at mobile and desktop sizes, keyboard, reduced motion and failed network. Exercise native navigation, sign-in boundary, starter and established accounts, deep links, accessible type, errors, widget, share sheet and permissions. Build Release for device, check embedded endpoints, exclusions, extension identifiers, signatures and archive readiness.
- Exit with a tested distributable path or a specific external block, screenshots, reproducible scripts and changes isolated from production. A simulator run does not prove TestFlight distribution.

### 8a · Positioning and the invitation journey

**The first question is “Would Maya help someone like me?”** Lead with “Your TikTok assistant.” Make the first post explicit in the same view. A beginner without followers, a creator staring at a camera roll and someone returning after a break should all recognize a useful first conversation. Show what happens when they have ten minutes, a phone and a constraint. The word “assistant” must be backed by a decision she helps make.

1. Show one concrete exchange with available resources. Let someone try a cut, see what the viewer would see and hear Maya explain why she would cut there. Give a clear path for someone with an invitation. Preserve free, limited, 18+, iPhone and US number requirements before the handoff.
2. Follow the same video into Today. Show the recording order and the first edit, including what the creator can ignore or change. Explain how to come back to a parked project and how the creator controls reminders. Avoid pressure to post every day.
3. **Give personalized opportunities their own section.** Use a clearly illustrative example tied to that creator’s work. Explain the evidence for the fit, geography or audience restrictions, any missing eligibility detail, how to check the source, terms to clarify, and an editable introduction. Distinguish an open application, a cold approach, an existing offer and a guaranteed job. Never imply funding, inbox access, automatic outreach or a brand relationship. Show why a small audience can still make relevant work.
4. Answer the remaining objections in plain language. No prior posts needed, no automatic charge, what is optional, when a message may arrive, where to adjust it, who sees a draft and how to leave. Keep enrollment honest while closed, paused or invite-only. No invented endorsements, follower increases, seat counters or waitlists.
5. Test the first screen at narrow widths and large text, screen-reader and keyboard order, clarity without motion, the sample with JavaScript disabled, a bad install URL, closed access and the actual handoff. Capture mobile and desktop screenshots for review.

**Conversion evidence.** Before counting clicks, give new and returning creators five seconds with the first screen and ask them to explain the service, who it is for and what they would do next. Then ask them to find why an opportunity fits, name who sends the email, and return to a project. Aim for four of five in each small group to explain the core use unaided, and zero misunderstandings about posting, paying or sending on their behalf. Record confusion separately from preference. A simulated reader or a passing browser test cannot establish this.

Optional anonymous page views, sample interactions, access visits and install-link taps are event counts. Compare within the same access state. Repeated events and traffic mix prevent interpreting ratios as unique conversions. Separately measure admitted creators who open a first shoot, make progress and report a first post within seven days. Keep website and account data separate. For the 50-person pilot prioritize observed comprehension and drop-off over statistical claims. Later test one difference at a time with predeclared sample size, success measure and guardrails on mistaken signups, support, opt-outs and early abandonment. The old “Make a TikTok out of today” line is a useful alternative for comparison.

### 8b · Native app design and Maya identity

- Audit the actual phone screens for a brand-new creator, someone mid-edit and a returning creator. Make the current video and the next action primary. Reduce competing prompts. Keep a fast path to ask Maya, pick up saved work, learn from a post and find a suitable opportunity. Preserve account, accessibility, exit and recovery controls.
- Develop an original Maya symbol and wordmark to replace the temporary smiling sun. Compare at home-screen, notification, Messages contact, website, social preview and favicon sizes. Test silhouette, monochrome, light and dark backgrounds, legibility and recognition without text. Keep editable vector masters, export reproducibly and replace the assets across app, widget, share extension, web and optional contact artwork. Do not change a live messaging account during design.
- Apply a consistent visual hierarchy and vocabulary across introduction, Today, projects, shot lists, edit feedback, learning, Deals and settings. Check empty, active, loading, error and offline states. Verify dynamic type, touch targets, VoiceOver names, reduced motion, keyboard and return from links. Capture the shipped simulator build in both the new and active creator states. Keep prototype screens distinct from service-backed checks.
- Exit with the interaction tests and visual review recorded, no residual placeholder icon on user-facing paths and a named list of physical device checks still due.

### 9 · Staging, device proof and release decision

- Verify staged client and backend compatibility, deployment branch and isolation before any shared change. No blind pushes, production cutover, tester invitations or purchases. Run staging-only smoke with controlled test identities, authorized phone, connected TikTok, real attachment, calendar write, deletion and rejoin where available.
- Record exact revision, runtime, test mode, cases run and skipped, model samples, provider availability, per-vendor limits and unresolved defects. Dry-run recovery with new enrollment closed. Keep existing sessions, STOP, delete and requested replies working if proactivity is disabled.
- Exit only after the gates below. Package handoff for a supervised first group, then expand progressively.

## Release gates and pilot protocol

| Gate | Required evidence | Stop condition |
| --- | --- | --- |
| Engineering | Clean app build and serial typecheck, lint, guards, unit/contract suites and beta journey tests, explicit skips reviewed | Broken fresh install, startup crash, incompatible backend, missing extension |
| Trust | Multiple accounts, replay, STOP, quiet hours, deletion, opt-outs, user-controlled memory and no unintended charge | Any crossed identity, unsolicited after STOP, unauthorized external action or exposed private material |
| Creative quality | Real model, readable clips, evidence-linked edits, blind comparison and manual rubric on the same cases | Fabricated watch, data, cause, timecode, repeated unusable suggestions or pressure |
| Capacity | 50 synthetic identities and duplicate events, outage recovery, queue and spend review with actual provider limits | Unbounded sends, unbounded spend, stuck queue, unobserved failure |
| Physical device | Fresh TestFlight install, account creation, real phone pairing, round trip, pause, shared reference, clip, calendar denial and logout | No verified authorized phone or production-like environment, missing signing or distribution |
| Access | Restricted passes, adult acknowledgment, coherent landing/support, operator can stop new admissions and disable outreach | Open complimentary signup, unexpected checkout, no rollback path |

**Pilot proposal.** Start with five consenting adult testers, then 15 total after at least 48 hours without a trust or blocking issue. Move to 50 only after reviewing the first seven days of actual use. Include beginners with no history, quiet returners, creators with unfinished footage, frequent posters and a few working creators. Avoid selecting only the operator's friends or creators who already post daily. Stop expansion for a trust incident or repeat blocking failure. Do not text people to recover a metric.

**North star.** Among creators with a full observation week, how many published a Maya-assisted video they are glad they made? Report self-reported pride separately from confirmed publishing. Supporting measures include first brief opened, first filmed, draft to posted, days to first post, repeat publication over four weeks, unsolicited finds marked helpful, pauses, unwanted texts and effort saved. Show counts with denominators and missing responses. Use interviews to ask “what did you actually make?”, “where did you get stuck?” and “which text should she have skipped?” Reply volume is diagnostic. No claims of lift from a simulation or from a cohort without a comparison group.

**Definition of done.** A creator can go from invitation to useful work, use both surfaces, complete a video, change their mind, understand advice and leave safely. A beta operator can tell what failed and stop harm without reading private content. Mark implemented, locally tested, simulated, live-service tested and human-verified separately. Anything not actually exercised remains open.

## Expanded acceptance criteria · 16 December, 12:20 UTC

Josh asked to exercise Maya repeatedly under real conditions and to explore one all-feature membership. The vision and creative rules above still apply. The following work expands the scope before release.

### Rehearsals

- Use independent deterministic seeds and a clock we can advance. Exercise at least 1,000 synthetic creator journeys, in successive cohorts of 50, with retries, drop-offs, different time zones, late and duplicate events, optional permission refusal, quiet and high-volume creators. Each cohort must start clean and respect the admission cap. Use production decisions and persisted mutations wherever available. Count exact runs, days, contacts, errors and prevented contacts. Retain a reproducible counterexample for any failure.
- Separately exercise full conversations through signed webhook ingestion, queueing, routing, tools, persistence, delivery to a capturing transport and reads back in the app. Sample failed uploads, reply races and temporary outages. Include multiple people in flight. A model stub can validate plumbing. It cannot validate writing. Reserve live API calls for a smaller, inspected and bounded set with real responses, model, media, research and usage evidence. No real customer data needed.
- Test SwiftUI with navigable screens on the simulator, both calendar permission paths, text size and recoveries. Exercise integration through the actual client wherever possible. Distinguish mocks, local contracts, deployed development, staging and actual phones in reporting. Show representative examples of Maya doing the work and list anything the simulation cannot prove.
- Compare to the same 20 baseline cases. Report complete answers, tone, truth and their intersection. Use blind comparisons where possible. A partially helpful answer is a miss under the new quality measure. No automatic judge may turn an inaccessible source into evidence.
- Performance tests and vendor validation are separate. Local test throughput cannot estimate real vendor latency or prove production capacity. Avoid using external providers as a load test. Bound spend and block sends to real people.

### One membership and economics

- Give all invited adults access to the full product, including optional brand work. Keep Deals secondary and user-initiated. Show a single complimentary membership. No trial clock, payment detail, automatic charge or silent email connection. Keep previous paid plans, identifiers, webhooks and existing subscriptions intact.
- Model a single paid plan after beta using actual code paths, development spend, available vendor terms, and explicit assumptions where contracts are unknown. Test light, typical and heavy use, fixed costs, payment channel, utilization, failed work, acquisition-period costs and cost spikes. Include 50, 200 and 1,000 active accounts. Show the maximum budget at useful price points, price required for target margins and sensitivities. Make a recommendation with conditions that could change it. No price publication or billing changes during the free experiment.
- Add a private, aggregate measurement path so assumptions about repeated usage can be replaced after the pilot. Reduce wasted calls before cutting quality. Never silently drop an inbound when work is too expensive. Provide a useful fallback and a clear explanation.

## 7a · Shared public research and private decisions

Added December 16 after Josh requested a cache design for thousands of creators. This work precedes the cohort rehearsals. Implementation evidence belongs in [cache and scale](CACHE.md).

- Inventory each paid surface and the real request sent to the vendor. Join identical public reads across features, including watchlists, profile questions, setup and readback. Keep collection, following, connected accounts, unfinished footage, calendars, instructions, judgments, delivery and history private. Check isolation on replay, switching modes and deletion.
- Set explicit freshness by data type and job. Preserve the fetch timestamp through downstream calculations. Bound retry and storage. Run simultaneous requests, failed refresh, abandoned worker, late result, signed media refresh, duplicate history, deletion and recovery cases against the real cache code.
- Group creators only on a specific public research need. Check current watchlist membership, market and topic before applying a result. Use bounded pages for a long tail of unique accounts and for thousands of followers of one account. Avoid paying again or writing another observation to distribute one result. Keep creator-specific scoring, exclusions, evidence and text separate.
- Measure at least 10,000 simulated subscriptions and thousands of creators with high, low and zero overlap. Report raw requests, distinct reads, legitimate refreshes, failed attempts, actual mock vendor calls, estimated credits and costs, age and isolation. Verify a small shared read and video in an isolated service exercise where possible. A simulated saving is a sensitivity estimate until measured against a real cohort.

## Operating decisions for every sprint · December 16, evening

Additions requested before recruiting. These apply to existing features as well as new work. [Product operations](OPERATIONS.md) holds the decision table, including the observed website targets, the information needed to act on a lead, and the usage and cost evidence to collect.

### 7b · Model selection, suppliers and contribution margin

- Give each feature a named route, the contents it needs, owner of the data, provider, cost unit, escalation condition, timeout, fallback and control to disable it. A cheap deterministic decision comes first for consent, delivery, counters and budgets. Put difficult judgment through comparable blind tests on the same fixtures. Log the model actually used, including fallbacks and billed failures. Include minutes watched, private uploads, public lookups, messages, hosting, fees and recurring commitments.
- Fix gaps before measurement. An unpriced call is unknown. Distinguish estimates from settled amounts, personal from shared work, paid from complimentary accounts and a cache hit from a retry. Check against vendor statements or usage APIs where available. Alert on unpriced events, sustained errors, queue age and projected overruns without including content. Protect requested replies, STOP, deletion and export during cost controls.
- Deliver a repeatable forecast under one all-feature membership with sensitivity to adoption, acquisition, service overlap and long-tail cost. Show the monthly experiment budget and break-even points, separate from paid pricing. Test the forecast and reconcile sample workloads to the ledger.

### 7c · Useful product measurement with privacy

- Derive milestones from existing records first. Capture only missing events using a fixed list of event types and bounded values. Record retention, opt-out and deletion semantics. No arbitrary event properties. Never export a conversation, URL, body, keyword, raw timestamp trail, attachment or identifier to a tracking tool. Keep consent for optional usage separate from data required to work, bill or defend service.
- Build aggregate reports with explicit cohorts, missing data, minimum group size, repeat-safe denominators and revision labels. Verify absence of personal data, tenant isolation, deletion, opt-out, retry and production exclusion of tests. Include discovery, editing, publishing, repeat use, voluntary feedback on usefulness and pride, recoveries and optional opportunities. Avoid optimizing for number of messages.
- Complete signed transport and independent cohort rehearsals outlined above, using the reports to find failures. Distinguish metrics computed from fixtures from live evidence.

### 7d · Opportunity readiness and Gmail

- Evaluate actual fit and stated interest at every size. A new creator can be a fit for paid production work even without a following. An audience buy needs evidence of the requested audience. Distinguish an observed sponsor from an open brief. Do not manufacture openings, eligibility, rates, nearby events or addresses.
- Offer opt-in discovery in the app and chat, carry through frequency and quiet controls and show why, what is verified, what is missing, source freshness and the safest next action. Never require Gmail to see a fit. Support a pasted offer, draft review, Gmail handoff and manual outcome. Treat unknown delivery as unknown. Preserve the pilot’s human-send rule. Verify disconnect, stale jobs, duplicate activity, errors, account switches and revocation.
- Review the existing optional Gmail integration against actual scopes. Offer narrow data access only for a specific requested feature. No background inbox scan or automatic pitches. Keep legacy mail capabilities isolated. Use fictional mailboxes for tests, never a creator’s personal inbox.

### 8–9 · Website, app and release environments

- Explain Maya through a single credible example from idea to filming, edit and follow-up. Clearly distinguish the iPhone workspace and phone messages. Explain optional data, invitation status, price, who can participate and the additional permissions for calendar or brand work. Verify mobile and desktop, no forced redirects or empty conversion links.
- Verify remote branch heads against Vercel deployment IDs, aliases, app configuration, actual backend endpoints, data isolation and rollback. Use the dedicated development branch, test a clean checkout and review the diff against staging. Keep production separate and account for unrelated differences between staging and main. A website deployment cannot stand in for a backend release, signing test or phone round trip.

## December 17 · Explicit product decisions and additional acceptance tests

### 6a · Learn from the right things

- A creator’s direct correction outranks a pattern. Separate filming preferences from editing results and audience response. Reversing a save, restoring a passed idea, correcting a note or marking a post as promoted must change subsequent reads, including delayed writes. Silence cannot establish a preference. A calendar time passing cannot establish attendance.
- Require the same account, an eligible post and a settled observation before learning a result. Confirm uncertain links before claiming that an idea was posted. Repeat the evaluation after a retry, an account change and a disconnect. Check the actual text or structured context the next request consumes. Keep personal evidence out of shared research.
- Run real function tests across weeks for opposite tastes, similar audiences, corrections, forced retries, reversible signals and no history. Fail the run if a private example or earlier account survives its removal.

### 7e · An opportunity tied to something the creator made

- **Timing.** Check on demand at any stage. A creator who asks Maya to keep looking gets a quiet weekly review in Deals. A post, follower milestone, location update, email, sign-in or new sponsor sighting by itself is not permission to look or text. Re-evaluate evidence on each check. Re-check on an action, including after a profile change or revocation. Keep an empty week quiet.
- **Fit.** Distinguish selling a video from selling access to an audience. Prefer a specific public sample, a declared subject or the creator’s confirmed work over an inferred niche. Give beginners a real next step before they have numbers. If a route needs samples, audience, geography or exclusivity, say which requirements are known and which the creator must check. Identify affiliate pay, gifted product, an open paid brief and a cold inquiry separately.
- **Sources.** Verify the official creator page. Use narrowly scoped public research to increase coverage, with a per-topic cap, request coalescing, a freshness timestamp, a failure backoff and a cost receipt. Never pass a creator’s text, contact, private work, inbox, location or profile to a search engine. Treat a result or sponsorship mention as a lead only. A stale or closed application revokes the route. A new company, domain or contact needs direct evidence. An unknown pay rate stays unknown.
- **Judgment.** Give the chooser a bounded shortlist, goals, constraints, an eligible example and the earlier decisions for that account. Allow zero recommendations. Ask which single opportunity can use a demonstrated skill, why this creator now and what they can do next. Reject outside brands, invalid evidence references and unsupported claims. An unavailable model or search provider must never invent a match or stop a creator using their saved work.
- **Control.** Show the source and last check. The creator can pass, hide, save, undo and turn future checks off. Draft only by request. A user-owned email composer is the last step. Do not read mail, send, infer a response from a click or add guessed addresses. Test no following, exact thresholds, missing permission, stale post, mixed domains, malicious page content, source outage, changed fit, hidden brand, duplicate jobs and an empty result.

### 8c · One conversation, one iPhone workspace

- Keep conversation in Apple Messages. The companion app organizes the next shoot, notes, references, results and Deals. No simulated incoming chat, second composer or in-app typing indicator. A handoff leaves a draft for the creator to review and send. Email to a brand stays separate.
- Review actual iPhone screenshots. Use legible ink and brand purple on warm surfaces, generous space, a single primary action and restrained illustration. Test a compact phone, large Dynamic Type, reduced motion, long names, success, error and empty states. Retain the one-time invitation, consent and personal TikTok reassurance.
- Prove a signed-in restart, a blocked device connection, restored connectivity, an interrupted pairing, opt-out, withdrawal and a signed-out restart. Keep authentication, loopback phone simulation, provider traffic and physical device evidence distinct.

### 8d · Less to read, quicker to use

The first pass still asks creators to read too much. Start with the decision someone came to make. Test the result at a glance, then check that each detail is still reachable.

1. **First impression.** Identify Maya as the TikTok assistant in the headline. Use one sentence for the benefit and one clear action. Keep the invitation easy to find. Show the same small idea from a Messages exchange through the edit and the brand fit. Give the interactive example room. Drop duplicate sections and labels that repeat the headline.
2. **The public site.** Put the verified source, limits and pitch behind the example where relevant. Keep one dedicated section on brand opportunities. Show who can join and the free pilot terms before installation. Make joining, retrieving an invite, opening private links and finding support direct. Keep detailed legal and privacy material accessible. Preserve paused and private-only access.
3. **The iPhone.** Keep one strong action per screen. Start with the user's work, state and next step. Trim repeated headings, footers and hints, use the creator's actual shot or sample whenever available, and reveal secondary actions and history on demand. Review Welcome, invitation, connection, Today, Ideas, video, results, Deals, You and Settings. Keep every conversation in Messages.
4. **Control.** Keep errors, permission scope, irreversible effects, fees, unknown pay, who can see a link and who sends a draft visible at the decision. Preserve withdrawal, account switching, STOP, privacy and deletion. No feature becomes available only through a gesture, hover, motion or icon without a label.
5. **Proof.** Compare visible words, page length and screenshots under identical conditions. Count only visible text and report what changed. Review interaction cost as well as copy. Check keyboard navigation, focus, contrast, motion reduction, large text, small phones, iPad widths and desktop. Test the actual install and demo controls with and without JavaScript, plus native task completion after the edits. A compact page that hides a critical fact or breaks an existing flow fails.

### 8e · From invitation to the first useful text · December 18

This updates the default beta route in sprints 1, 8a, 8c and 8d. Keep their creative tools, safety checks and optional setup. Move the work of choosing a video into the conversation. The earlier app flow asked for a name, an invite, a choice about TikTok, then a subject or a watchlist before Messages. A new creator has not seen Maya help yet.

**Shortest path.** Welcome → sign in → one invitation screen → Messages → Today. After sign-in the creator enters a code, confirms they are 18 or older, chooses whether to allow the named AI providers to process their content, then taps the primary action. They press Send in Messages themselves. Authentication challenges and a decision about receiving texts must stay clear. No other questions, tutorial, feature carousel, notification request, tracking request or extra confirmation screen on a successful first visit.

1. **Welcome.** Keep the illustrated frame strip, the name, “Your TikTok assistant”, a short sentence about texting and one Continue button. Explain that new accounts need an invitation. Keep returning sign-in available.
2. **Invitation.** One secure pasteable code, adult confirmation, free beta terms, privacy, a separate default-off AI permission and the terms for texts. Say what the button will do. Keep message cadence, STOP and possible rates visible at that decision. Reuse the existing Clerk session and server invitation checks. No automatic clipboard read. The user opens a draft, never a send action. Never infer a preferred name from their email or make an unconfirmed name a gate.
3. **Handoff.** On a valid code, save the admission once and open a fresh draft for the matching account and Maya line. If the app goes into the background, switches accounts, loses its connection or receives a late response, never open Messages unexpectedly. An admitted creator who returns early lands on a compact retry screen, with no need for a second code. Explain that sending the unchanged text is required. A delayed receipt or a canceled draft cannot be treated as success. Keep signing out available. Preserve a prior first shot if they have one.
4. **First exchange.** Only confirmed pairing starts it. With no history, send one short, friendly opening that asks for one thing they can film and offers an example. Do not make them save a contact, link TikTok, choose a niche, answer a survey or wait for a profile analysis. A concrete reply should yield a filmable first move in Messages and a real three-shot plan in Today. Respect face, time and voice constraints. Save only the chosen subject, without inventing permanent preferences from a one-off request. A draft, link, other question, pause, refusal or uncertainty should take its own path. No invented project, fake engagement or forced second message. Handle a rapid second text before the greeting and repeat webhooks without conflicting replies. Preserve STOP, quiet controls and account isolation.
5. **Return.** A paired creator goes directly to Today, including after restarting. Show the active shoot first. If they haven’t picked one, offer a direct way back to Messages and an optional first shot list. Keep saved work accessible. Link TikTok when results are useful, review references when the creator wants them, request calendar access at scheduling, and keep Deals opt-in. No chat in the app. Preserve existing subscriber billing, connection repair and optional actions.
6. **Measure friction.** Compare the number of screens and deliberate actions between authentication and the draft. Measure actual pairing separately from opening Messages, time to a useful reply, project creation and first filming using existing private, aggregate evidence. Avoid storing draft contents, invitation codes, phone numbers, media or subject text in analytics. A tap or a delivered text alone is not success.
7. **Release checks.** Test clean sign-in, closed access, wrong/expired/reused code, underage gate, subscription preservation, double tap, offline retry, cancel, account change, background, relaunch, duplicate receipts, paused numbers and late replies. Exercise small phones, accessibility sizes, dark mode, reduced motion, keyboard focus and touch targets. Run signed simulated inbound messages through the real worker, confirm the same project in Today, then mark it filmed and resume. Review a representative first exchange for specificity and brevity. Keep delivery to a consented physical phone and an installed signed build separate from simulator evidence.

### Review with Josh · held for discussion

Walk through the actual screens from the first tap to a saved project. Decide together which steps, if any, need to move. Compare the page’s opening, edit example and Deals example with the tasks the pilot can deliver reliably. Decide which features to lead with and which to leave for later. Keep both decisions open while work continues on the assistant, verification and release checks.

### 4a · Watch the TikToks Maya finds · December 18

Build this into the beta before opening the first invitations. Watchlists, keyword discovery and public examples from outside the creator's niche must reach the idea writer as actual observations. Do the same for the creator’s own approved TikToks where applicable.

1. Use fresh public evidence and fit to shortlist videos. Check that the exact author and post match. Start with at most two external candidates per active Scout day. A title, comment, transcript, thumbnail, upload counter or another video using the sound cannot stand in for the watch.
2. Inspect the opening without giving the watcher performance numbers. Capture what changes in order, the ending and the role of sound or on-screen words when supported. Keep public observations neutral and reusable. Keep a creator's taste, available time, prior decisions and suggested version private.
3. Identify what a viewer would want to find out, where attention might wander and what answers the opening. Frame interpretation as a hypothesis. Transfer the device to a different subject the creator can film. Cut the recommendation if nothing survives that test. Never copy a joke, invent supplies, claim a guaranteed response, or ask for several decisions.
4. Rehearse the production path from a watched account and a search. Compare against a text-only baseline in both orders. Review the footage and ideas for factual grounding, creator fit and an ending someone might wait for. Record misses. A model comparison is an early check. Creator feedback in the first five tests remains the real proof.

### 9a · One plan, cost and voluntary measurement · December 18

1. **Before the first invite**, keep the free adult pilot separate from the paid catalog. Require an affirmative choice before using third-party AI. Keep the progress study optional. Test withdrawal, STOP and account changes separately. Use the [operator guide](USAGE.md) to distinguish operations from product research.
2. **At 5 and 15 seats**, check safety, delivery, source freshness and reported spend. Suppressed cells are unknown. A creator can give direct feedback without allowing ongoing analytics. Never fill gaps by inspecting private conversations.
3. **At 50 seats**, measure repeat creation and fourth-week returns among eligible volunteers, then compare all-member service cost with optional feedback. No extrapolation from five people. Count all admitted seats when allocating costs. Confirm phone charges, payment fees and margin before making an offer.
4. **Before charging**, compare one full membership at $24.99 and $29.99 with the value people report and actual willingness to buy. Keep people who stopped posting in the research. Avoid an automatic paid conversion. Repeat the [model comparison](ECONOMICS.md#which-model-should-write-the-texts) on unseen fictional scenarios after changing any route or privacy setting.
