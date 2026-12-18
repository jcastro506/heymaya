# iPhone Deals check

Maya conversations stay in Messages. The app shows matches, saves, creator-reported history, a private offer check and the creator’s media kit. Reviewing a source, drafting an email and reporting an outcome are separate actions.

## Browser handoff

- [PilotDeals.Match](../../apps/ios/Maya/Features/Opportunities/PilotDeals.swift) pins the 20 [reviewed routes](ROUTES.md) by key, source host, offer type and exact URL. Wobo and Pepper retain their final slash. A plain HTTPS URL must round-trip through URLComponents without credentials, port, query, fragment, dot segments or escapes.
- The user opens a review sheet before an explicit browser request. The initial page must still be fresh, and the server must acknowledge the next revision. The app cannot control subsequent navigation inside a browser.
- For an unsupported key or changed source, the card asks the creator to recheck or update. Pass, hide and weekly controls remain available. A valid site or a saved card is never treated as evidence of applying.
- Update the Swift list when a program is added or moves. [The parity test](../../convex/partnerships/__tests__/iosOfficialPages.test.ts) checks the list against Convex. An older installed beta will decline unfamiliar links.

## Offline journeys

The [UI suite](../../apps/ios/MayaUITests/DealsJourneyTests.swift) launches with `-MayaFixtures -MayaDeals` and uses fictional contacts. It exercises first use, topic selection, no results, verification failure, passed and hidden matches, saves, History, report and undo, private offer checks, pitch edits, cancellation, paused accounts, weekly opt-in and kit consent. Browser handoff, email, copying and public kit sharing stay disabled during the rehearsal.

The [native tests](../../apps/ios/MayaTests/DealsJourneyStateTests.swift) check the exact page for every route and reject altered URLs, wrong revisions and expired checks. A check that times out before returning results offers a retry. Older matches stay labeled as earlier results. The private offer check distinguishes brand payment terms in USD, GBP and EUR from an instruction to send money back. This on-device screening aid cannot establish an offer’s authenticity.

## Reproduce the checks

From the project root, run the catalog test with `./node_modules/.bin/vitest run convex/partnerships/__tests__/iosOfficialPages.test.ts --maxWorkers=1 --minWorkers=1`. For native checks, work in an isolated copy of `apps/ios`, run `xcodegen generate` and set `DEVICE` to a dedicated simulator identifier.

```sh
xcodebuild -project Maya.xcodeproj -scheme Maya -destination "platform=iOS Simulator,id=$DEVICE" -jobs 2 -parallel-testing-enabled NO test -only-testing:MayaTests/DealsJourneyStateTests -only-testing:MayaTests/PilotDealsTests -only-testing:MayaTests/ContractTests
xcodebuild -project Maya.xcodeproj -scheme MayaJourneys -destination "platform=iOS Simulator,id=$DEVICE" -jobs 2 -parallel-testing-enabled NO test -only-testing:MayaUITests/DealsJourneyTests
```

Review the XCTest screenshot attachments at default and accessibility sizes. Repeat on a compact screen. Simulator tests do not verify a real application, mailbox, provider or payment.

## Simulator results

On 18 December 2026 UTC all 12 fixture journeys passed on iPhone 16 and iPhone SE (3rd generation) simulators with iOS 18.2. Both runs included accessibility text sizes. Each retained 24 screenshots. The SE run included the shortened introduction and the final check recovery logic. The focused native suite passed all 41 tests on the SE. The four partnership suites passed all 148 tests, including catalog parity.
