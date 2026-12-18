# How Maya learns during the beta

Maya keeps a history for each creator in Convex. She uses that history when composing a reply, ranking the next ideas and reviewing a week. This changes the context supplied to existing models. It does not train a new model on conversations. Messages is the conversation surface. The app lets someone act on projects, change preferences and review or remove evidence in You.

## What the creator should experience

Suppose two runners have similar audiences. Alex saves three voiceover ideas. Sam passes on three. Their next prompts should reflect opposite preferences even if both saw the same public example. If Alex says “No voiceovers, just hands from now on,” that instruction outranks the inferred pattern. If Alex unsaves two ideas, the old summary disappears immediately. A delayed job carrying the earlier summary cannot put it back.

| Evidence | Effect | Boundary |
| --- | --- | --- |
| A stated rule, reason, goal or preference | A sourced note or rule can inform the next reply. The current filming and messaging settings take priority. | A proposal is still a proposal. A goal does not authorize an action. Time passing cannot prove an event happened. |
| A save, reaction, pass, shot list request or explicit posting decision | Scores change in the same creator's ledger. The scout uses feature scores to reorder candidates. The reply prompt separates choices from outcomes. | A save can mean “later.” Silence contributes zero. A beta creator gets no new message just because a watched account has a low score. |
| A visible TikTok | Maya can use dated examples and caption patterns to understand the creator's work. | A similarly themed video does not automatically close a project or give Maya credit. A model match remains a private suggestion. |
| A confirmed project link and settled measurements | A separate set of scores records which formats performed above or below the creator's usual results. | A flop does not lower the creator's preference score. A paid boost cannot teach Maya what works organically. |

### Linking a post

A creator can mark a project posted even before analytics arrive. The six-hour readback can compare up to five eligible new videos per creator against ideas sent in the preceding 14 days. The screener sees candidate hooks, idea text and video evidence. Even its strongest judgment only saves a suggestion.

When the creator sends one matching TikTok link and asks about linking it to an idea, Maya can offer a short yes/no choice. An ordinary review request keeps its usual flow. Confirmation requires the current account, an available project, a visible post, a delivered menu for that exact pair and a current reply. No clears the suggestion. Yes attaches the post once. Explicitly supplying the exact post for a previously self-reported project can attach it later without a second vote. A user may have posted without supplying evidence sufficient to score the result.

## Timing and limits

- **On an action** — A save or heart weighs +1, a pass weighs −2 and reporting a post weighs +3. Positive feedback on an exploration idea counts double. Feature scores have a 45-day half-life. Summaries require at least two actions and an absolute score of one. A sufficiently negative account, topic, format or sound score needs at least three actions to suppress a matching candidate where that feature is used.
- **At 02:00 UTC** — A daily pass pages through old ideas in groups of 100. Unanswered ideas can expire after 72 hours. Saved ideas and active projects remain available. An expiry carries zero weight.
- **At 03:00 UTC** — Maintenance pages through the schedule in groups of 100. It estimates a preferred local reply hour from at least six eligible inbound texts over 28 days and drops the estimate when evidence thins out. Quiet hours still apply. Expired life plans may remain for 42 days marked as unconfirmed. A style sample needs five eligible posts over 30 days. Weekly snapshots are compared only across disjoint windows.
- **At 03:20 UTC** — A daily pass checks up to 60 recently posted ideas per eligible creator in pages of 40 creators. Both publication and the measurement need 48 hours to settle. Measurements must be at most seven days old. Verified reach is preferred where available. Otherwise Maya can use views. At least 1.5× normal or at most 0.6× normal can move performance scores once. The effect is capped. Missing, conflicting, future or ineligible data cannot establish a result.
- **At 09:00 UTC** — A daily check pages through 40 creators at a time. A normal profile rewrite requires new evidence and at least a week since the last rewrite. The writer sees at most 20 eligible choices from the latest 80 events, at least three actions across two ideas, the creator's niche and up to 40 current rules. The private note is capped at 600 characters. Source IDs, rules, profile version and memory generation are rechecked before storing it. A correction can invalidate the note immediately and trigger a new draft sooner.

## Access, corrections and limits

The screener handles possible memories and private post suggestions. The writer produces the short preference note. Model selection is in [the registry](../../convex/agent/registry.ts). Score updates and access checks run in code. Sharing public discovery results across creators does not authorize sharing personal histories. Keep quotes, private notes, calendar details, draft text, contact information and private analytics out of shared search terms and public opportunity caches.

App undo removes corresponding votes and saved search copies. Forgetting a source excludes matching messages and replies from recall, invalidates linked records and clears derived profile text. This leaves operational records such as calendar bookings intact. In-flight writes recheck the source or memory generation. Marking a boost retracts its organic result. Deleting a connected post or disconnecting TikTok removes corresponding links and performance evidence while preserving the creator's work and own choices. Connected data requires the current grant. Public profile evidence for a beta creator requires a matching handle.

For pilot creators, Today, Results, Analytics, post detail and new app links check the TikTok handle and video or photo ID before showing an imported post or its cover. New experiments and reach comparisons exclude removed posts. During account repair, matching public counts can remain visible. Private reports require the verified account ID. Disconnecting hides imports immediately and keeps the creator’s saved screenshots. [Owner visibility tests](../../tests/beta/ownerVisibility.test.ts) replay these changes across the app.

These checks do not prove a model will always interpret ambiguous language correctly. Old records lacking a traceable source and summaries created before the beta warrant inspection before importing historic accounts. Aggregate rebuilding on a correction reads that creator's ledger. A very long history will need a paged replay before a large rollout. A connected post remains unscored if no usable measurement arrives.

## Local verification

Run from the repository root.

```sh
node_modules/.bin/vitest run --minWorkers 1 --maxWorkers 1 --testTimeout 30000 tests/beta/learningWeeks.test.ts tests/beta/learningEvidence.test.ts tests/beta/ownerVisibility.test.ts convex/taste/__tests__ convex/scout/__tests__/matchPost.test.ts
```

[Learning over weeks](../../tests/beta/learningWeeks.test.ts) exercises authenticated app actions, Messages intake and menu delivery records, conflicting feedback over six weeks, late jobs, changed accounts and a 50-creator scheduling run. [Evidence removal](../../tests/beta/learningEvidence.test.ts) exercises scoped deletion and disconnect. These tests run actual Convex functions locally with simulated time and provider transport. They establish state transitions and prompt contents. They do not measure live provider reliability or the quality of real model replies.

The owner checks also run before assembling a post-specific Messages draft, computing a normal for a phone reply, gathering audience countries and saving a delayed transcript. A change of account, loss of the report grant, an unmatched video ID or a removal can withdraw that evidence between a tap and a retry. Reopening a paired Messages conversation uses a separate number-only handoff and attaches no saved content.
