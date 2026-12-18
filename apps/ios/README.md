# Maya for iOS

Native SwiftUI companion for projects, opportunities and settings. Creators talk to Maya in Messages. The app uses Clerk for sign-in and Convex for shared project state.

## Run it

```bash
cd apps/ios
xcodegen          # generates Maya.xcodeproj from project.yml (the project file is not committed)
open Maya.xcodeproj
```

Pick an iPhone simulator and press Run. Debug uses creator development. Release uses closed staging for the app, Share and widget. Both builds use Clerk’s test instance. Check the [staging configuration](../../docs/beta/STAGING.md) before testing.

> Build output goes to Xcode's DerivedData, outside Desktop. Building *inside* an
> iCloud-synced Desktop folder fails code signing with "resource fork, Finder information,
> or similar detritus not allowed".

## Tests

`MayaTests/ContractTests` decodes saved outputs of app-facing queries. Refresh fixtures with a synthetic development identity whenever a query changes. A failed decode can break the app.

## TestFlight (operator)

As of 18 December 2026, **0.1.0 (2111)** passed validation and Apple processing via the standard App Store Connect upload. Only **Team Maya** is assigned, with two existing internal testers and zero individual assignments. Enrollment remains closed. Physical installation is unconfirmed and no external review was submitted.

For future archives, use the existing **HeyMaya** record (`ai.heymaya.maya`) and private `Config/Local.xcconfig` for `MAYA_DEVELOPMENT_TEAM`. Follow the [archive checks](../../docs/beta/IOS_RELEASE.md) and [TestFlight handoff](../../docs/beta/APPLE_HANDOFF.md). Check automatic internal distribution before uploading.

On a physical iPhone, verify Clerk sign-in and paused access first. If login fails, check Clerk’s native app registration, callback and Convex integration. Before pairing, check [line health](../../docs/beta/OPERATIONS.md#closed-pilot). With authorized test access, the four actions after sign-in share one screen. Enter the code, confirm age, allow AI assistance and tap **Open Messages**. The creator separately taps **Send** in Messages. Confirm a reply and the return to Today.

## Test the creator journey

Generate the project again when a target or Swift file changes. Pick a dedicated iPhone simulator using `xcrun simctl list devices available`. With its identifier in `DEVICE`, run these from `apps/ios`, one at a time.

```bash
xcodegen
xcodebuild -project Maya.xcodeproj -scheme Maya -destination "platform=iOS Simulator,id=$DEVICE" -parallel-testing-enabled NO test
xcodebuild -project Maya.xcodeproj -scheme MayaJourneys -destination "platform=iOS Simulator,id=$DEVICE" -parallel-testing-enabled NO test
```

The separate MayaJourneys scheme drives SwiftUI through XCTest and attaches screenshots to the test result. VideoJourneyTests uses fictional debug content and exercises navigation, recording progress, interrupted work, Messages fallback, posting confirmation and large text. Changes reset on launch. These tests do not demonstrate a live phone send or a server write.
