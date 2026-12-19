# Deals for the invitation pilot

Reviewed December 19, 2026 UTC. This is the S7d implementation and rehearsal guide. [The beta plan](PLAN.md), [provider decisions](OPERATIONS.md) and [shared cache rules](CACHE.md) cover the rest of the product.

## What a creator can do

Deals starts with discovery off. Opening the tab, sharing an email or receiving a promotional mention does not authorize recurring discovery.

1. Choose one of eight content topics in Deals. A confirmed niche can preselect a topic. A creator can choose paid production only, or explicitly include in-person studio styling in Austin, Denver or Minneapolis. This does not request device location or infer where someone lives.
2. **Check once** runs a bounded search. **Check weekly** checks now and schedules one silent refresh in seven days. Results stay in Deals. The optional weekly job never starts a conversation or drafts a pitch. Direct answers use the existing reply path. A change of phone permission or channel invalidates pending work, including after resume.
3. Each match names the route, why it fits, the source domain, when it was checked, material unknowns and one next step. **Save** keeps a lead. **Pass** skips that program. **Hide** suppresses the brand across related programs. **Restore** makes it eligible for the next check. A creator can clear Deals preferences and history independently of the media kit, messages and external email.
4. A program form opens its official site. A confirmed creator contact can offer **Review a pitch**. The recipient comes from the reviewed page. The creator edits the subject and message locally. **Open email draft** asks the server to check the account, revision, fit and source again, then opens the device’s selected mail app. Gmail works when [set as the default mail app](https://support.google.com/a/users/answer/10179748?hl=en). The alternative is an empty Gmail window and individual copy controls. On iPhone, explicit clipboard copies are local to the device and expire after three minutes.
5. Only **I sent it** or **I applied** records the creator’s report. A composer request, a clipboard copy, opening a form and a handoff error supply no evidence of delivery. **They replied**, **Booked**, **Declined** and **No reply** are creator reports too. **Undo latest report** recovers from an accidental tap. There is no automatic follow-up.
6. **Review an offer privately** checks pasted text on the iPhone. The creator can edit a proposed reply and paste it into the original Gmail thread. Suspicious payment, login and credential requests receive a warning in place of a reply. The checker cannot verify a sender or interpret every contract. It advises verifying the brand via an independent channel, following [the FTC’s guidance for creators](https://consumer.ftc.gov/consumer-alerts/2024/03/influencers-spot-job-scam).

A creator can also text “find food brands,” “find paid video work,” “find me outdoor brands every week,” “weekly opportunities off,” “draft a pitch to Coody,” or “I sent it.” Ambiguous reports require choosing a specific match. The deterministic handler never takes settings, an address, a command or an outcome from an embedded offer. Recognized offers bypass link previews, tools and memory extraction. They remain private inbound chat messages subject to normal account retention. The iPhone-only check avoids transmitting pasted terms to Maya. Both paths use short checks for usage, ads, exclusivity, deliverables, payment and timing. They can miss unfamiliar wording. Paste a short excerpt and remove contact details.

## How Maya picks a match

The US pilot has [20 reviewed routes in TestFlight 2111 and 24 in the newer source](ROUTES.md). There is no universal follower threshold. A beginner can explore portfolio work from the first day. A completed product demo, for example, can support a more specific application. An audience requirement needs fresh evidence for that account. [Fit evidence](FIT_EVIDENCE.md) gives the exact rules. Maya never counts an unsent pitch or an idea as finished work.

The creator can optionally text “For Deals, I live in the US” or “For Deals, I live outside the US.” “Forget my region for Deals” clears that preference. A camper with a public example can say “For Deals, I booked through Campspot” or “Forget my Campspot booking.” A booking supplied this way counts for up to 90 days. These are direct statements by the creator. They do not start a search or activate weekly discovery. Neither a time zone nor an audience location is a residence.

1. Apply current access, exclusions, fee preferences, region, creative restrictions, evidence and previous decisions. Rank qualifying work above general interest. An optional [public Tavily search](TOPIC_SEARCH.md) can break a tie. It is off by default. An unfamiliar URL never becomes a match on its own.
2. Check up to five official routes, including expected terms and signs that applications have closed. There is no model in the zero-history or single-choice path.
3. When there are competing current options and at least one demonstrated skill, the [selection prompt](../../convex/partnerships/choice.ts) asks which available action fits that skill, payment goal and camera preference. The model sees a coarse evidence label, public terms, possible angle and progress category. It receives no clips, creator words, names, handle, contact details, counts or links to their work. It can repeat the matching route, evidence and action keys from one row or decline. It cannot author a new deal or invent a reason.
4. Re-read the creator’s permission, their evidence and the official receipts. Show up to three leading options and retain eligible work they started. An explicit decline suppresses new suggestions. Invalid output or an outage falls back to the checked ranking. An unchanged decision can be reused privately for a day. Opening a form or reviewing a pitch still needs current evidence.

## What counts as evidence

The original nine routes are listed below. The [catalog review](ROUTES.md) includes the eleven additional programs, four newer inboxes and the conditions attached to each. The general production route is available before the creator has an audience. Applying still requires work samples. A campaign buying distribution needs affirmative evidence of the requested audience. A recent follower count can support a numerical check alone. It cannot establish demographics, reach, eligibility or a job. No prospective rate, deadline or public email is synthesized from a brand name.

| Official page | Evidence and boundary |
| --- | --- |
| [soona creator guide](https://support.soona.co/welcome-to-soona-ugc-creator-guide) | US network application with 3–6 video samples. Accepted creators can apply to paid campaigns. There is no guaranteed assignment. |
| [soona talent collective](https://soona.co/collective) | Portfolio-based styling application and named studios. Restricted to an explicit studio choice. Local openings and booking dates remain unknown. |
| [ReciMe](https://www.recime.app/ambassador-program) | Food program with no minimum following. Earnings depend on subscriptions. |
| [Coody](https://coody.us/pages/collaboration) | Camping creator inquiries have a published email route with an audience description. **Cold inquiry** only. Maya asks whether a paid brief exists. |
| [12th Tribe](https://www.12thtribe.com/pages/12th-tribe-community) | Gifted fashion route requires a minimum of 3,000 followers on the most active account. Check a matching current connected TikTok snapshot at most seven days old, then remind the creator to verify the platform and public visibility. |
| [Ulta Beauty](https://www.ulta.com/company/affiliate) | UB Creates social creator affiliate application. Check eligibility and payout terms. |
| [Therabody](https://www.therabody.com/pages/affiliates) | Social creator affiliate application. Avoid health claims. |
| [Govee](https://us.govee.com/pages/content-creator) | Home and lighting creator commissions. Payout and usage terms need review. |
| [Razer](https://www.razer.com/creator-program) | Gaming creator community includes a small-account tier. The restrictions on competing programs matter. Check platforms, geography and other conditions. |

These nine pages passed anonymous HTML checks on the review date, totaling 6,330,222 response-body bytes in one sample. Direct access to some tourism sites returned 403 even where search results showed a form. Those pages were excluded. A page observation is evidence that the published route matched the expected wording at check time. An underlying application, contract, availability and acceptance have separate conditions. No form was submitted. Dates in Deals record the time of the last successful check.

A separate **On your watchlist** item may show a public mention from this creator’s active tracked accounts. A recent post labeled promotional can mention an unrelated account. The label never asserts who paid, creates a pitch address or unlocks a form. Removing an account removes that route into the current selection. Paid-only filtering suppresses these mentions.

## Data, cost and revocation

- **Public proof.** `convex/partnerships/programs.ts` is the reviewed allowlist. Each source has a fixed HTTPS URL and distinct page cues. `verification.ts` fetches only those URLs, without an identity, creator query, cookie or bearer token. It rejects redirects, unavailable or changed pages, non-HTML responses, closure language and responses over 2,000,000 bytes. Requests time out after seven seconds. No third-party HTML, contact scraping result or instruction enters a model. HTML matching is conservative and can miss new wording. Re-read the source, update the cues and bump `SOURCE_KIND` before changing a route, recipient or eligibility rule.
- **Reuse.** Up to five source reads per check use one shared `readCache` row per version and catalog key. The value is a boolean and the parameters are empty. A two-minute claim protects concurrent work. Successful checks expire after 24 hours, unavailable checks after 30 minutes. Unchanged healthy pages need at most one successful fetch per active source per day, apart from retries, evictions or abandoned claims. A cache hit never advances observation time. The weekly cadence chooses when to look again. Cards older than a day need a fresh check before the app offers an action.
- **Cost.** The general check and editable pitch need no paid search, Gmail or ScrapeCreators call. A personalized decision can invoke the registry classifier (default GLM 5.3 Flash) once, reserving one of three attempts per creator in a rolling 24 hours. Its usage is metered as `opportunity_choice`. An optional topic search has a separate shared cap. Hosting, HTTP transfer, database reads and any ordinary phone reply still have platform costs. A 50-creator synthetic cold run with half requesting food and half outdoors produced three outbound page reads for 100 program checks. Conversion and operating margin still require field data.
- **Private state.** `partnershipProfiles.data.discovery` is typed and owner-scoped. It stores structured preferences, a revision, request and permission markers, program keys and transition times. No pitch edits, pasted email body, address book, inbox content or credential enters this record. Existing owner export and deletion cover the profile. Do not count an available match as a view, an attempted handoff as a send, or a reported booking as verified revenue. Do not emit addresses, handles, messages, city choices or terms into telemetry.
- **Control.** The public mutation verifies Clerk identity, expected account, revision, current entitlement and selection. The chat path re-reads eligible owner messages, checks permission generation and rejects withdrawn or superseded messages. The scheduler rechecks due time and the current grant. Results are accepted only for the current request and are checked against the shared receipt inside the write. Revocation invalidates queued and late results. A request already in flight can still complete a public anonymous cache entry.
- **Gmail.** No pilot Gmail OAuth grant, mailbox connection, scope, read, thread search, send or background sync is required or enabled. [Apple’s mail link format](https://developer.apple.com/library/archive/featuredarticles/iPhoneURLScheme_Reference/MailLinks/MailLinks.html) passes an edited draft to the selected mail handler only after a tap. The Gmail website link carries no recipient or draft text. Browser copies follow the browser and OS clipboard settings. Marking sent remains manual even if a composer opened.
- **Existing paid accounts.** The older website draft code is time-limited and rechecked before mail handoff. Page previews never launch a composer. Explicit creator reports use `reportedSentAt`, separate from a provider receipt. The optional legacy Gmail grant requests identity and [Gmail send](https://developers.google.com/workspace/gmail/api/auth/scopes) only. Even a broader returned scope never enables reading for a new grant. Disconnect invalidates pending Gmail grants and draft approvals while preserving calendar grants. Older separately authorized legacy accounts remain subject to their own permissions. Pilot membership blocks that path at link, credential, action, scheduler and UI boundaries.

## Published inboxes and app compatibility

The app and backend have to agree on where a draft can go. Build 2111 recognizes Coody’s email route. The newer iPhone source checks each of five exact recipients and its official URL. A new app check or weekly opt-in uses `checkV2` or `weeklyV2` on the existing operation string. This enables the newer catalog for that creator’s subsequent searches, including Messages and any authorized weekly checks. Installing an app alone grants no permission. On a shared account, 2111 may see a newer card it cannot open until its own manual check restores the prior catalog. Switching catalogs invalidates pending results. Preserve the optional `inboxCatalog` field when rolling back a backend that has served the newer app, or migrate those profiles before restoring the old strict parser.

On December 19, three separate rehearsals used fictional creators. No email went out.

1. The [Coody and soona check](../../tests/beta/opportunity.live.ts) re-read the real collaboration and application pages. The creator could take an editable Coody draft through the final permission check. Another owner, an expired check, withdrawn fit evidence and an application without an email route failed the handoff.
2. The [inbox check](../../tests/beta/inboxes.live.ts) put five owners through selection, review and handoff permission. Four official page reads supplied the four new contacts. Another coffee creator reused the first public observation and kept a separate private record. Application pages were deliberately unavailable during this test. No model, inbox or delivery was involved.
3. The [choice check](../../tests/beta/ranking.live.ts) included three live pages and two actual GLM 5.3 Flash calls. With a general soona route available, the model selected Nudi for espresso and Suncore for a recipe sample. The reported total was $0.00012288. An unchanged repeat used the saved decision and public checks. Two examples cannot establish general match quality.

These checks establish a published invitation and an editable, correctly addressed draft. A creator still has to choose the example, add their details, review terms and send. Delivery, replies, acceptance and payment remain unverified.

## Rehearsal and remaining checks

From the repository root, run the offline scope with synthetic owners and mocked pages.

```sh
node_modules/.bin/vitest run app/m convex/partnerships convex/core/__tests__/iosCopy.test.ts convex/__tests__/uiOpportunities.test.ts convex/agent/__tests__/converse.test.ts convex/agent/__tests__/creatorAdvice.test.ts convex/core/__tests__/messages.test.ts
node_modules/.bin/tsc -p convex/tsconfig.json --noEmit
```

The local journey uses the same `opportunityRun.mjs` assertions as the offline suite. To check the current official pages through real Convex scheduling, start the disposable backend described in [CACHE.md](CACHE.md#running-a-disposable-backend). Use the temporary directory it prints as `DIR`. Never supply user credentials, real deployment configuration or a production phone line.

```sh
node scripts/beta/local-backend.mjs refresh "$DIR"
node scripts/beta/local-backend.mjs cli "$DIR" env set --from-file "$PWD/scripts/beta/local/defaults"
node scripts/beta/local/check-opportunities.mjs "$DIR" --official
```

The template runs only with the local fixture marker on loopback. It creates a synthetic unpaired owner, exercises direct chat and the app endpoints, verifies a handoff permission without opening a composer, records synthetic manual outcomes, checks weekly consent and revocation, and audits the absence of Gmail and contact activity. It reports unavailable source keys with exit code 2. Investigate a blocked, changed or closed page without bypassing the site’s controls.

The iOS preview uses `-MayaFixtures` and `Fixtures/preview.opportunities.json`. It offers an editable fictional email and disables external actions. `PilotDealsTests.swift` covers decoding, expiry, recipient and header validation, Unicode editing, oversized drafts, unsafe offers and uncertain handoff. Before creator release, try Gmail as the default and a different default mail app on a physical test iPhone. Check the recipient, edits, cancellation, switching accounts, stale receipts and the empty-Gmail copy path without sending. A simulator or a constructed link cannot prove the behavior of a signed-in third-party email app.
