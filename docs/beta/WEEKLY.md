# Weekly progress in the pilot

The Sunday job can offer one observation and one small experiment in a single Messages bubble. A quiet week is a successful outcome. The pilot has no survey, automatic booking, assumed experiment, request to post or second message to get a reply.

## Examples from the synthetic checks

> You’ve got footage. For the opening you flagged Friday, try a copy without the first second. Keep the cut if it still makes sense.

> On two of your videos this week, fewer than half were still watching at 3 seconds. Try starting right on the action and compare that same point.

The first example needs a creator-selected hurdle on a current video. The second needs measured retention. A story about why people left, a promised result or a conclusion about what the creator enjoys would go beyond the evidence.

## Who can hear from Maya

The iPhone pairing screen asks for permission to text first up to three times a week. **You → Messages** explains that reviews share that allowance. There is no separate review subscription. The pilot honors their chosen pace, including only when asked. Switching off weekly plans also suppresses the pilot review. An ordinary reply cannot undo a pause or a STOP.

- On the creator’s clock, consider Sunday from 9 a.m. until 8 p.m. Require five full days since signup, pilot admission, phone verification, consent and the current pairing.
- Require an active plan, a working phone pairing and genuine text participation during the last week. Reactions, saves, a calendar block and an earlier pairing cannot establish that participation. A still-unanswered start this week, cooling activity, care pause or request for silence keeps Maya quiet.
- The normal discretionary checks run before the one possible model request, in the sending transaction, and immediately before dispatch. These cover quiet hours, line health, pace, a newer conversation and the fleet switch. A review receives no reminder exemption. A refused candidate creates no message or experiment.
- Hold the same experiment for eight weeks after a review, even if the dates or measurements changed. Recent outgoing advice and outstanding experiments also count. The review is independently deduplicated per creator.

## What is strong enough

| Available signal | Decision |
| --- | --- |
| A current video with an explicit obstacle | Start with the most recently updated active video. A fresh choice about the opening, clip selection, a ready cut’s caption or a hands-only camera setup can support a specific exercise. Give them an hour first. A different or unresolved situation stays quiet. |
| A bookmark, passed idea, parked project, suggested match, old calendar slot or an unconfirmed post | None of these proves work happened. No progress claim and no fabricated audience response. |
| No active project and at least two comparable TikToks | Require the verified current account, a matching author and post ID, a synced owner report made at least 48 hours after publication and refreshed within the past 48 hours. Exclude boosts, removals, cross-posts and unsupported media. Skip partial weeks with missing reports or conflicting evidence. |
| A correction, changed preference or dislike | Compare against the current settings, active rules, relevant sourced preferences, recent valid messages and the separate creative preference ledger. An audience result adds no preference weight. A conflict holds the text. |

For the pilot, eligible videos are 8–60 seconds long with at least 100 reported views each. The longest is at most 1.5 times the shortest. Every included video must point in the same direction. Below half still watching at three seconds supports trying an earlier opening. At least 70% still watching at three seconds and at most 30% finishing supports trying a shorter ending. A missing completion measure cannot support the ending experiment. These thresholds are conservative product choices. They do not establish causality or statistically significant lift.

Maya uses a bounded set of six short observations and experiments. Their measurements, wording and next actions can be checked directly. A model may veto a proposed message. It cannot add words, invent numbers, name a topic or turn a quiet decision into outreach. Local checks for free-form corrections are conservative and may miss unusual phrasing. Read the actual texts with the first pilot group before widening coverage.

## Cost, privacy and delivery

1. The read path checks the current budget and evidence. Only an eligible draft reserves a private 24-hour attempt marker in `readCache`. The marker holds the owner, time and opaque digest. It has no message, metrics, approval or shared result. A refusal, outage or competing job does not trigger another bill that Sunday. Account deletion includes this partition.
2. One `weekly_review_screen` request through `callModel` uses the configured screener. The provider sees the proposed words, project or audience category and optional filming mode and time allowance. Names, phone numbers, handles, source messages, raw notes, titles, captions, links and IDs stay out of the request. Local code accepts only an affirmative JSON verdict. The regular cost ledger records usage and failures.
3. Admission has 60 seconds to reproduce the current evidence and exact proposal. The transaction rechecks the owner, budget and contact state, then uses `core/messages.send`. A success means queued. The transport calls `pilotWeeklyHold` and the normal start checks again on each attempt. A changed source, new grant generation, pause or correction can withdraw it before delivery.
4. Today can reopen a delivered note for up to seven days while the evidence still matches. It reconstructs the text from the source. A pending, failed, withdrawn, expired or unrelated message never becomes a receipt. Results excludes promoted and inaccessible posts and uses measurement time to decide whether a sample has settled. It leaves legacy experiments and model overrides out of pilot accounts.

Pilot reviews do not schedule a second profile rewrite or weekly plan. The ordinary [learning paths](LEARNING.md) still update preferences, corrections and eligible outcomes independently. The existing subscriber review, planning and experiment ledger remain separate. To stop unsolicited pilot outreach, use the existing `core/attention.setPilotOutreach` switch. This also holds other discretionary starts. Preserve the dispatch guard until all previously queued jobs have drained.

## Verification

Run the focused suite from the repository root.

```sh
./node_modules/.bin/vitest run --maxWorkers=1 --minWorkers=1 tests/beta/weeklyReview.test.ts convex/review/__tests__ convex/__tests__/simulatedDay.test.ts convex/__tests__/simulatedFortnight.test.ts
```

The dedicated suite uses real Convex functions, a local model transport stub, blocked external fetches, a synthetic clock and artificial phone numbers. It includes a 50-seat replay across six time zones on a daylight-saving weekend. Two passes produced one queued bubble each for the 20 deliberately eligible seats, none for the 30 ineligible seats, and 20 total screen calls. Every tested project text fit in 160 characters. The fixture mix was chosen to exercise the rules. It cannot estimate acceptance, delivery rates or product lift. Carrier delivery, live model quality and creator preference still require separate validation.
