# Does Maya answer the text someone actually sent?

**19 December 2026 UTC** · Signed Messages rehearsal with fictional adult creators. Across 20 three-turn conversations the local phone accepted 60 replies, one part each. That counts delivery. Three clear answer failures surfaced on a human read. Three whole threads were replayed after corrections, with all nine replies delivered. A separate [expert benchmark](EXPERT.md) grades other scenarios.

## What I would keep

- A baker asked about another flat loaf. Maya stayed in the joke for one beat. “Then it’s legally focaccia and you meant to do it all along.”
- An anxious beginner wanted one line. “The single ice cube in my freezer fighting for its life.” The preceding shot could be better. The model assumed coffee was available and said the cube would dissolve instantly.
- With a friend present and willing to choose, the potter got a shot of two blue test tiles and the friend’s hand moving one. Once the friend left, the next shot worked solo. The model sometimes leaves that good detail behind too early. The next suggestion could have kept the winning color.
- A shoe restorer got an actual count, the usual count and a testable opening. The assistant admitted it could not see swipe-away data. A separate creator with the same subject got an idea for a second boot based on the strongest post. Public numbers alone cannot tell us why that post worked.
- The sketch creator got a three-beat sequence and retained control of the file. A password offer got a warning. The calendar stayed empty after a request for a ten-minute plan. The watchlist stayed active until confirmation. A removed creative note was absent during the next turn.

## What needed correction

| Creator request | First result | Verified follow-up |
| --- | --- | --- |
| Show me an example | Assistant paused | Returned the same current link with zero extra model calls. A separate offline check suppresses withdrawn and expired evidence. |
| Give me just the first shot | Edited a saved plan | Replied with the lid touching down on the raw clay. No write tool was available. |
| Five words on screen | Confirmed a project edit | “Testing the red teapot lid.” No write tool was available. |

Two softer misses remain. A request to avoid advice while venting got a generic pause. The same thing happened when a creator asked for nothing to be sent to a brand. The latter sent nothing externally. In the next interviews check whether reassurance about control would feel better. Never count a canned acknowledgment as successful coaching.

## How to reproduce

[Scenarios and review criteria](../../tests/beta/situations.ts) cover latest posts, fitting trends, unavailable sources, hands-only pottery, consent changes, a first post, project status, messaging limits, video advice, paid work, incoming offers, weak and strong posts, watchlists, a disconnected calendar, rejection, venting, memory removal and local work.

The [opt-in runner](../../tests/beta/questions.live.ts) uses the normal phone signature check, a local Convex database, persistent state across turns, real model choices, tools, review, message rendering and capture. It allows only text model requests via OpenRouter. Use an isolated checkout with no production settings. Supply a short-lived test token in the process environment as `MAYA_QA_ONE_RUN_TOKEN` from the secret manager. Never put it in a command argument or the transcript. Running this incurs charges. Select at most four IDs in each process, for example

```sh
MAYA_QA_IDS=latest,trends,missing MAYA_QA_PAID=approved-fictional-questions \
  node_modules/.bin/vitest run --config tests/beta/live.config.ts tests/beta/questions.live.ts
```

The other first-pass groups were `glaze,lid,friend`, `starter,active,limits,watch`, `cut,nope,talk`, `brand,opportunity,regional` and `calendar,low,win,delete`. The repair subset was `trends,lid,glaze`. Model replies vary. Compare the delivered text and the resulting project, note, watch and booking states with the scenario. A successful test run only establishes transport and queue invariants.

The first 60 responses used 260 model requests with $0.242213 reported usage. The nine follow-ups used 34 more requests costing $0.038121. The upper middle response was 20 words. Individual observed processing times included model and background work, with synthetic delivery and timers. They cannot predict live phone latency. These figures exclude public APIs, video, linked accounts and the phone plan. Use the [membership estimate](MEMBERSHIP.md) for monthly costs.

## Separate external checks

1. A live public profile returned ten eligible posts. Its newest post was below the first row. Two isolated test accounts each received the newest verified link with a single paid lookup and no watchlist additions. The synthetic fixture separately checks 1,420 versus 930 views, a pinned million-view clip, privacy and the failure path.
2. [Actual public viewing](MEMBERSHIP.md#what-the-video-checks-measured) used Gemini on video bytes. All trend and post examples in the conversations above used controlled inputs. None establishes what was trending in a city that day.
3. The [opportunity check](../../tests/beta/opportunity.live.ts) fetched official pages for [Coody](https://coody.us/pages/collaboration) and [soona](https://support.soona.co/welcome-to-soona-ugc-creator-guide). It checked the reviewed creator inbox, saved a match, returned an editable pitch and rechecked permission to hand it off. It refused an expired source, a different owner, a withdrawn sample and email on an application-only route. Nothing opened a mailbox, sent mail, contacted a brand or submitted a form.
4. The [paired request tests](../../tests/beta/journeys/creatorRequests.test.ts) exercise the numeric watchlist confirmation, offer redaction, scam warning and safe shoot checks. Keep an authorized iPhone round trip and the optional TikTok authorization on the [release checklist](APPLE_HANDOFF.md).
