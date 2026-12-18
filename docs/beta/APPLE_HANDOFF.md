# Maya iPhone beta handoff

**18 December 2026 · Build 0.1.0 (2111) · iOS 18+**

**Closed staging.** Build 2111 passed Xcode validation and completed Apple processing after a standard [App Store Connect upload](https://developer.apple.com/documentation/xcode/distributing-your-app-for-beta-testing-and-releases). TestFlight lists **Team Maya** only, with two existing internal testers and zero individually assigned testers. No external beta review was submitted, enrollment stayed closed and no physical installation has been confirmed.

**Sign-in evidence.** A fresh Clerk test login in the simulator reached paused admissions on staging with the 2111 sources and updated Clerk SDK. Account deletion without a pass required typing DELETE. The app stayed signed out after relaunch. A separate check found no remaining test identity. A local rehearsal used a simulated carrier for pairing. The simulator runs a separately compiled app.

## Before inviting creators

1. **Install 2111 from TestFlight** on an authorized iPhone. Verify staging sign-in, paused access, sign-out, deletion and relaunch. The separate development IPA supports [registered devices](https://developer.apple.com/documentation/xcode/distributing-apps-to-your-development-devices) only.
2. **Check [line health](OPERATIONS.md#closed-pilot)** before any live pairing. With controlled test access, verify that declining AI assistance preserves the pass. Check the [invitation](../../apps/ios/Maya/Features/Onboarding/PilotHandoff.swift) and [server consent](../../convex/onboarding/beta.ts) together, including withdrawal and queued jobs. Send the draft in Messages and confirm a real reply and return to Today. Test a clip, Share, widget refresh, calendar denial, STOP and sign-out across all three bundles.
3. **Review the [release checklist](IOS_RELEASE.md)** and SDK finding below. Verify [export compliance](https://developer.apple.com/help/app-store-connect/manage-app-information/determine-and-upload-app-encryption-documentation/) including Rustls and AWS-LC. For future uploads, match **HeyMaya** (`ai.heymaya.maya`), increment the build number and check the internal group’s automatic distribution setting first.
4. **Request [external beta review](https://developer.apple.com/help/app-store-connect/test-a-beta-version/invite-external-testers/)** with working private sign-in, invitation and pairing instructions. Keep automatic notifications off. Confirm approval before the [five-adult pilot](PLAN.md).

## Convex Swift

Build 2111 still links `_fstat`. None of six bundled privacy manifests covers that call. The [earlier trace](IOS_RELEASE.md#privacy-decisions) places it in Convex 0.8.1’s Rust backtrace code. Apple requires [the SDK’s own declaration](https://developer.apple.com/documentation/bundleresources/describing-use-of-required-reason-api). File scope is unproven, so adding [container reason C617.1](https://developer.apple.com/documentation/bundleresources/app-privacy-configuration/nsprivacyaccessedapitypes/nsprivacyaccessedapitypereasons?language=objc) to Maya would be unjustified.

Follow [issue 27](https://github.com/convex/convex-swift/issues/27) for a supported SDK declaration or removal of the call. Recheck the linked binary, manifests and [SDK packaging requirements](https://developer.apple.com/support/third-party-SDK-requirements/). The inspected 0.8.2 binary matched 0.8.1. I also checked the [0.9.0 package](https://github.com/get-convex/convex-swift/tree/0.9.0). Its source tree has no privacy manifest. Its iOS arm64 archive still references `_fstat` in Rust standard library and Tokio objects. A package upgrade alone provides no verified fix. Both builds passed validation without a visible SDK warning. This remains an open documentation question for privacy review.

## Collection report for 2111

Build 2104 had five missing keys in the privacy report. In 2111, the app, Share, Widget, ClerkKit, ClerkKitUI and PhoneNumberKit each supply a collection array. Organizer reported 11 distinct types, all declared linked and none declared for tracking. Here is how to read the first-party entries.

| Target | What goes to Maya | What stays separate |
| --- | --- | --- |
| [App](../../apps/ios/Privacy/Maya/PrivacyInfo.xcprivacy) | Account details, confirmation and settings, optional city and media-kit photo, calendar availability, creative work and interactions | The 35-day study is optional. It uses account-linked activity flags and answers. Private drafts and voice notes reach Maya through Messages. |
| [Share](../../apps/ios/Privacy/MayaShare/PrivacyInfo.xcprivacy) | The selected post link becomes an inbound message. The optional study counts activity without copying the link. | Surrounding text, query parameters and fragments are stripped in the sheet. The creator can send additional context in Messages. |
| [Widget](../../apps/ios/Privacy/MayaWidget/PrivacyInfo.xcprivacy) | A temporary credential authorizes a read of existing data. The request creates no first-party activity record. | An empty array assumes request credentials are discarded after serving the request. Confirm hosting and log retention with providers. |

The [upstream Clerk release](https://github.com/clerk/clerk-ios/releases/tag/1.7.3) includes [the manifest corrections](https://github.com/clerk/clerk-ios/pull/770) and [removal of the native device ID header](https://github.com/clerk/clerk-ios/pull/793). The vendor declares contact, profile, coarse location, identifier and diagnostic categories. The [app disables Clerk telemetry](../../apps/ios/Maya/App/MayaApp.swift). Verify actual collection on a physical device before completing store answers.

## Draft privacy answers

Compare the [creator notice](../../app/privacy/page.tsx) and actual vendor retention against [Apple’s definitions](https://developer.apple.com/app-store/app-privacy-details/). These are candidate product-page answers. Separate phone-only inputs from data collected through the app and extensions. Include partner retention beyond real-time processing.

| Data to verify                                                      | Likely Apple categories                                                   | Purpose and linkage                                     |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------- | ------------------------------------------------------- |
| Sign-in, pairing and adult confirmation                             | Name, Email Address, Phone Number, User ID, Other Data Types              | App Functionality, linked                               |
| Messages, clips, voice notes, projects and connected TikTok details | Emails or Text Messages, Photos or Videos, Audio Data, Other User Content | App Functionality and Product Personalization, linked   |
| Optional city, iPhone busy times and Google Calendar details        | Coarse Location, Other User Content, Other Data Types                     | App Functionality and Product Personalization, linked   |
| Optional 35-day study and responses                                 | Product Interaction, Other User Content                                   | Analytics, linked even with grouped reporting           |
| Authentication identifiers and operational errors                   | Device ID, Other Diagnostic Data if retained                              | App Functionality, verify linkage and any analytics use |
