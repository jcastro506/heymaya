# Creator journey rehearsal

This is the offline release check for the [pilot plan](PLAN.md). It exercises the same Convex mutations and queries used by the app and the same signed webhook, job scheduler and delivery code used by the phone channel. Every creator, question, clip and provider response is synthetic. A pass establishes that the tested decisions hold under those inputs. Creator satisfaction, writing quality, conversion and physical delivery still need live checks.

## Run it

From the repository root with the lockfile dependencies installed, run the full rehearsal with one command.

```sh
node scripts/beta/journeys.mjs
```

The [runner](../../scripts/beta/journeys.mjs) executes 20 separate processes, one at a time, then a separate set of signed phone tests. It streams progress to stderr, emits a single aggregate JSON report to stdout on success and exits nonzero on failure. The report contains counts, fixed categories and test seeds. To keep a report, redirect stdout to a local file. No backend startup, sign-in, credentials, ports or deployed services are needed.

The fast check runs ten creators for six days and all signed phone tests. It is also included by the existing Vitest test pattern.

```sh
node_modules/.bin/vitest run tests/beta/journeys --maxWorkers=1 --minWorkers=1
```

To replay cohort 7 or isolate one of the signed races, use the relevant command below. Cohort indices run from 0 through 19. A single cohort run still performs its full 28 days and the independent transport suite.

```sh
node scripts/beta/journeys.mjs --cohort=7
node_modules/.bin/vitest run tests/beta/journeys/transport.test.ts -t 'delayed delivery'
```

A failing run indicates the affected test or cohort. Per-creator failures identify a synthetic seat and day where possible. Reproduce the failing path before changing the expected result. Keep a failing case as a regression test. Run the fast check and the complete rehearsal again after changes to enrollment, delivery, retention, expenses or contact rules.

## What runs

- [world.ts](../../tests/beta/journeys/world.ts) creates an in-memory database with the real schema and transaction limits, authenticated test identities, a virtual clock and a capturing HTTP transport. Outbound fetches only have scripted responses. Unrecognized network calls fail the audit even when a product handler catches the exception. The runner restricts the process environment. The tests override provider configuration, use fictional 555 numbers and invalid domains, and never open an external connection.
- [cohort.ts](../../tests/beta/journeys/cohort.ts) scripts the outside events. The cohort seed is `170127 + 1009 × cohort`. Each creator has an independent stream seeded with `53 × seed + seat`. The exercise keeps production cryptography for invitation codes, pairing tokens and webhook signatures. Their values are excluded from reports.
- [cohort.test.ts](../../tests/beta/journeys/cohort.test.ts) exercises each seat in a shared database for its cohort. It advances the clock through 28 calendar days starting October 19, 2026 or March 1, 2027, alternating daylight saving transitions. New York, Chicago, Denver, Phoenix, Los Angeles and Honolulu use local quiet hours. The test also checks daily, a few times a week, best-only and on-request pacing.
- [firstText.test.ts](../../tests/beta/journeys/firstText.test.ts) follows the first signed reply. A clear subject can start a three-shot project. Replaying an envelope must produce neither a duplicate plan nor a second reply. Someone still thinking can get an example. Declines, an immediate STOP and an intervening question are separate cases.
- [transport.test.ts](../../tests/beta/journeys/transport.test.ts) runs independent signed conversations with fresh databases. These include a 50-person burst with a four-turn limit. Each test captures provider attempts and distinct accepted keys separately. An acceptance is the simulated provider's HTTP acknowledgement. Actual device delivery requires separate evidence.

All 50 invitations in each full cohort go to distinct accounts. The scenarios cover a creator who does not get started, app-only use, a silent creator, a return after parking a project, an app pause, a phone opt-out, steady use, weekend filming, frequent questions and a calendar decision. Five people per cohort follow each profile, with variation in camera preference, available time, subject, pace, zone, dates, questions and replay. Their actions are scripted to exercise the product. Treat the profile mix as a coverage plan.

Before setup the tests refuse missing adult acknowledgement, reject reuse of another person's invitation and guard access to the starter. They replay admission, setup and post actions, close enrollment without interrupting existing accounts, and check the 51st seat before and after a deletion. They inspect signed-out reads, another person's project, stale edits, parked work, manual bookings and the transition from a shot list to filmed, editing, ready and self-reported posting. Calendar fixtures exercise the server consent and decline paths. Device permission prompts and calendar writes are separate.

The harness supplies prospective findings to the real message admission function every day, including quiet-hour attempts, concurrent submissions and retries. This deliberately raises the pressure on the contact rules. The tests check that active work blocks competing discovery, two ignored messages suppress further contact, paced sends respect the recipient's local date and the operator's switch also works after a message is queued. The final audit independently reconstructs cadence from persisted messages and cross-checks recipient, acceptance key, terminal job state and named holds. Each cohort exports one account page by page, checks ownership and redaction, erases another account after STOP and verifies its neighbor remains accessible.

## Cases worth examining

| Situation | Evidence checked |
| --- | --- |
| Two texts arrive in one burst while someone else names a foreign project | The real conversation tool moves only the sender's project to editing. Each creator gets one reply. The second account cannot read or change the first project. |
| A creator sends three clips. The middle transfer fails and the last arrives first | The synthetic observations yield a cut from clip 3 at 3–5 seconds to clip 1 at 0–2 seconds. Clip 2 stays unavailable. The saved guide links to the correct project. Two watches enter the cost ledger, including reasoning tokens. The simulated nightly sweep leaves two source files at day six, removes both by day eight and deletes the guide at the thirty-day expiry. |
| The first export exceeds the size limit | No download or watch occurs. The failure is visible. A smaller replacement yields one edit guide. A transfer completing after STOP leaves no stored video or guide. |
| A provider is overloaded, rate-limits a send or accepts it but loses the response | Each retry reuses the original key. The capturing service records three distinct acceptances over six attempts. An asynchronous failure can arrive early or name the first bubble of a longer message. It clears the success marker and records a delivery error. |
| The writer fails for two people while a third is asking for help | A third creator still receives a reply. One retry recovers the first question. The other reaches a visible terminal failure after two attempts and sends one failure notice. A new question works after recovery. Failed model calls remain separately visible with unknown costs. |
| A pairing callback repeats, or STOP races a queued message, a delayed RESUME or a multipart delivery | Duplicate callbacks do not create another greeting or STOP receipt. No later bubble leaves after permission changes. A newer STOP beats a queued RESUME. The creator can explicitly return without an old provider failure revoking that new consent. |
| All 50 creators ask at once, with ten redeliveries | All questions enter before dispatch. No more than four simulated writer calls run together. Every account gets one answer and every job finishes. |

## Regression history

Signed replays exposed a duplicate pairing error, a stale RESUME reopening a stopped conversation, a deletion farewell that bypassed STOP and a missing failure callback for the first bubble of a multipart send. Each path now has a regression test. The test clock also had to stop jumping to the next delayed task while an upload or writer was still in flight. Otherwise a simulated retry could run before the test had a chance to restore the provider.

## Final review at dispatch · December 18

Revision 4 ran on a clean snapshot of 154a22a9. All 20 cohorts, 35 opening checks and 16 phone and failure checks passed. Each cohort injects weekly review candidates without a matching weekly assessment. Every one of the 868 reviews that reached the dispatcher was withdrawn. The separate weekly worker tests cover supported reviews, including a change of mind after the job starts.

| Result over 28,000 creator-days | Count |
| --- | --- |
| Accounts and work | 1,000 accounts, 800 paired, 599 phone plans and 301 app plans. 800 marked filmed and 600 reported a first post |
| Inbound | 4,678 signed events, 739 duplicate events, 3,939 unique inbound rows |
| Proactive | 36,066 proposals, 32,639 held before scheduling, 3,427 queued. 977 withdrawn before delivery including the 868 reviews. 2,450 delivered. All 3,427 attempted replays of queued proposals were blocked |
| Transport | 800 setup texts, 3,039 direct replies, 100 STOP receipts, 6,429 accepted message parts across categories |
| Isolation | 1,800 foreign requests and 800 stale edits blocked, 20 exports over 540 pages, 20 isolated purges |
| Jobs | 10,345 settled jobs, 16,732 observed scheduled tasks, no failures or unexpected network calls |

The number of proposals reaching the queue can increase when an earlier message is withdrawn. The simulated timing, behavior and consent choices were scripted. These totals are checks on decisions, not a forecast of how often creators want to hear from Maya.

## Both ways to a first shoot · December 18

Revision 3 ran in an isolated snapshot with the signed opening and the optional in-app starter. All 20 cohorts, 29 first-exchange cases and 16 additional phone and outage checks passed. Six more language cases passed in the subsequent integrated suite. The 1,000 accounts include deliberately unpaired, app-only and early exit fixtures. The runner starts some plans before pairing to retain coverage of earlier accounts. The current iPhone invitation goes to Messages first.

| What ran | Observed across the 20 cohorts |
| --- | --- |
| Entry | 28,000 creator-days, 800 paired, 200 unpaired, 1,000 missing adult confirmations rejected, 40 excess seat claims rejected |
| First plans | 599 started from a text, 301 in the app, 900 repeated creation attempts, 800 filmed, 800 editing |
| Scripted posting | 600 first reports, 302 within a week, 300 second reports, 900 post retries |
| Ownership | 1,800 cross-account requests blocked, 800 stale edits blocked, 40 signed-out checks |
| Phone | 4,678 signed events, 739 duplicates and 3,939 incoming rows. 800 greetings, 3,039 direct responses and 6,624 accepted parts across all message types |
| Permission | 100 app pauses, 100 STOPs with one receipt each, 40 explicit resumptions, 60 calendar declines, 40 requested reminders |
| Proactive messages | 36,066 candidates, 33,277 held at admission, 144 held before dispatch, 2,645 accepted. Another 2,789 duplicate starts suppressed |
| Operations | 9,707 finished jobs, 16,732 scheduled tasks observed, zero failed jobs, zero unexpected network calls. 20 exports over 540 pages and 20 isolated purges |

The runner accounts for greetings separately from answers to subsequent texts. A project started by phone must reappear under the same account in the app. Each route has to survive a repeat request. No carrier, real account, real publishing or paid provider traffic is involved.

## Previous run

The revision 2 working-tree run on December 17, 2026 UTC used Node 22.14.0, Vitest 3.2.7 and convex-test 0.0.56. It included the phone receipt changes in `2a43fb92`. All 20 cohorts and 16 additional signed tests passed. The following counts cover the cohorts alone.

| Coverage | Count |
| --- | --- |
| People | 1,000 accounts across 28,000 creator-days, 800 paired, 200 unpaired |
| Access | 1,000 missing adult acknowledgements rejected, 40 attempts beyond the seat cap blocked, 20 closed-invite checks |
| Project state | 900 starters opened, 800 filmed, 800 editing, 100 parked and resumed |
| Scripted posts | 600 first self-reports, including 302 by day seven, plus 300 second self-reports. No duplicate posting effects in 900 retries |
| Ownership | 1,800 blocked foreign project reads or writes, 800 stale edits refused, 40 signed-out reads refused |
| Inbound | 3,885 signed events including 545 replays, 3,340 stored inbound rows |
| Discretionary | 36,066 candidate submissions, 33,277 held at admission, 144 withdrawn at dispatch, 2,645 accepted |
| Retry | 2,500 competing submissions, 2,789 additional replays of admitted candidates suppressed |
| Permission | 100 app pauses, 100 STOPs, 100 STOP receipts, 40 explicit resumptions |
| Calendar | 60 declined, 40 consented reminders |
| Outbound | 800 greetings, 2,440 direct responses, including replies to control commands. Across all outbound categories the transport accepted 6,825 individual parts |
| Before account cleanup | 8,509 finished jobs, 20,878 scheduled tasks observed, no unhandled network calls or failed jobs |
| Leaving | 20 ownership-checked exports over 520 pages, 20 isolated purges without another message |

Candidate counts exclude replies, setup, explicit reminders and the additional replay of each admitted candidate. Transport attempts count individual bubbles. One logical message may contain several. The separate outage tests intentionally create failed jobs and delivery failures and check that they stay visible.

An earlier run over the same seeds returned identical counts for signed events, published reports, proactive attempts, admission holds, dispatch holds, accepted messages and completed jobs. The repeat added stronger checks for permission, profile distribution across time zones and individual bubble receipts. With the updated timer, the maximum simulated job age changed from 120,002 ms to 16,590 ms. This reflects test scheduling. It says nothing about production latency.

## What remains outside this check

- Convex Test serializes transactions in memory. The harness advances scheduled functions and explicitly drains delivery jobs. Worker timing, contention in a deployed database, physical phone delays and carrier rate limits require staging or device tests. The reported maximum job age uses the virtual clock. It varies with the event loop and cannot establish a latency target.
- The app side uses authenticated backend calls. Native sign-in and logout, widgets, the share extension, accessibility, installation, permission dialogs, real calendar writes and TestFlight need separate verification.
- The candidate text, model responses and video observations are fixtures. The movie header is sufficient for duration checks. The exercise cannot evaluate real video interpretation, model judgment, the value of a discovery, a full scout run, live social data, inbox access or cached provider freshness. See the [cache checks](CACHE.md) and [operator plan](OPERATIONS.md).
- The ordinary cohort writer uses the repository fake model, which bypasses provider billing. Zero cost events in that report mean no paid calls were exercised. The separate transport tests exercise known watch estimates and unknown failed calls. Production margin needs real usage and provider reconciliation.
- The results are aggregate fixture counts. Self-reports have no verified TikTok match. No pride, retention, conversion or causal lift can be inferred. Follow the staged pilot and human review gates in the [plan](PLAN.md) before expanding access.
