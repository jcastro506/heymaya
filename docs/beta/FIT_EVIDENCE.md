# What Maya can use to suggest a deal

The first check can help someone with zero followers. A creator who marks a product demo ready has a starting point for portfolio work. That choice says nothing about an audience, what the video looks like or how a brand will respond.

## Permission and timing

Build a fresh [Deals session](../../convex/partnerships/opportunityState.ts) from the authenticated owner in each transaction. Call [fitEvidence](../../convex/partnerships/fitEvidence.ts) only for a request they started or an enabled weekly check, including checks of an existing card. A single request works with the schedule off. Missing permission returns no evidence before loading example records.

Run the check again after a search or ranking call, and when someone opens a route, saves it or requests a draft. Compare the local revision before using an earlier choice. On a changed revision, discard the old assessment and evaluate the facts again. The account, plan, discovery settings, post grant, source expiry and user choices can all change while the request is in flight. Continue to check the source page, budget and current pass or hide decisions separately.

## What each signal means

| Signal | Permitted interpretation |
| --- | --- |
| Declared subject | The creator confirmed a topic containing a specific, positive cue. The food selection alone never establishes recipe experience. |
| Samples | Creator-authored projects marked ready or reported posted within 90 days, or recent verified videos. Linked work counts through its post. Identical titles count once. For unlinked work, take the larger group to avoid counting the same video twice. |
| Posted | This verified TikTok account has a qualifying video from the last 90 days. It needs a matching TikTok video ID, handle and grant, plus a public observation newer than seven days or a synced owner report no older than 48 hours. Observations must belong to the current grant. Exclude promotions, imported copies, removals, ambiguous duplicate IDs, photos and screenshots. |
| Public posts | Require the separate recent public observation. An account connection alone cannot establish that a video is public today. Check the public profile again before applying. |
| On camera | A qualifying title or caption explicitly describes talking to camera or a similar format. Treat this as a clue. Maya has not verified the finished footage. A filming preference can constrain the choice independently. |
| Audience | Only beauty or fashion requests that allow gifting read the most recent valid connected TikTok follower observation, newer than seven days. A malformed or conflicting latest count blocks the threshold. Views and public follower estimates cannot replace it. |
| Region | Only the country declaration in Deals gives a coarse region. Unknown remains unknown. Local time, nearby permission and search market say nothing about residency. |
| Past camping reservation | Require a direct first-person booking statement in the confirmed creator description. An outdoors interest, caption, hashtag, goal, message from a brand or search result cannot supply it. If that statement is absent, leave Campspot out. |

The subject vocabulary follows [the reviewed routes](ROUTES.md). It deliberately misses vague, speculative, hashtag-only or unsupported descriptions. A title is an indication of subject matter. Neither title nor caption establishes quality, licensing, an active application, confirmed availability or an agreed rate. Keep these checks visible in the opportunity itself.

## Data handling and limits

Each call reads at most one platform connection, 24 recent video rows, 12 active project rows, 12 reported project rows and 16 follower observations. Reads use owner-scoped indexes. Source records stay inside that transaction. No files are opened. No inbox, message history, private memory notes, GPS data, calendar, watchlist or other creator's results enter this collector. The helper writes nothing and makes no provider call.

Every example count saturates at three. Send the chooser only the permitted small subject codes, counts and relevant constraints. Keep the exact follower count, local revision, handles, IDs, locations, descriptions, project titles and captions away from providers. Use only the common topic when researching public programs. A shared cache may retain a public page check. It must never store someone's eligibility or recommendation.

Run `./node_modules/.bin/vitest run convex/partnerships/__tests__/fitEvidence.test.ts` for the offline [transaction tests](../../convex/partnerships/__tests__/fitEvidence.test.ts). These exercise actual project actions and local account fixtures. They do not verify a real provider authorization or current program terms.
