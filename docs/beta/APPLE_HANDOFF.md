# Maya iPhone beta handoff

**18 December 2026 · Build 0.1.0 (2104) · iOS 18+**

The signed development IPA can support a private smoke test on a [registered iPhone](https://developer.apple.com/documentation/xcode/distributing-apps-to-your-development-devices) covered by all three profiles with Developer Mode enabled. It cannot be distributed through TestFlight. No physical install, Apple validation, upload or review was established for this build.

## Before inviting creators

1. **Verify permission on the phone.** Build 2104 includes the separate AI permission. Before pairing, the Account menu now supports sign-out and deletion without an invitation. Using a fresh Clerk test identity on the simulator, the staging app showed paused admissions, required typing DELETE, returned to welcome and stayed signed out after relaunch. The identity was removed. A separate rehearsal used the local backend for invitation, consent and the Messages handoff. Check the [invitation](../../apps/ios/Maya/Features/Onboarding/PilotHandoff.swift) and [server](../../convex/onboarding/beta.ts) together. Decline should preserve the pass. Verify no personal data reaches Gemini or OpenRouter providers before opt-in or after withdrawal, including returning accounts and queued jobs. Keep the current policy and withdrawal accessible in Settings. TestFlight follows [Apple review guidelines 2.2 and 5.1](https://developer.apple.com/app-store/review/guidelines/#data-use-and-sharing).
2. **Check the SDK finding below.** Generate the new archive’s privacy report. Test sign-in, Messages pairing and return, Share, widget, sign-out and deletion on device against the intended staging environment using the [release checklist](IOS_RELEASE.md).
3. **Validate for distribution.** Confirm program membership, team permissions, App Store Connect app record and unused build number. Organizer supports [cloud signing](https://developer.apple.com/help/account/certificates/cloud-managed-certificates/) when no local distribution identity exists. Verify `ITSAppUsesNonExemptEncryption=false` against [Apple’s export questions](https://developer.apple.com/help/app-store-connect/manage-app-information/determine-and-upload-app-encryption-documentation/) including Convex’s linked Rustls and AWS-LC. [Validate and upload](https://developer.apple.com/documentation/xcode/distributing-your-app-for-beta-testing-and-releases) via App Store Connect. Avoid TestFlight Internal Only.
4. **Wait for processing and review.** Create an internal group first. Give reviewers working private sign-in, invitation and pairing instructions. Submit the first build for [external beta review](https://developer.apple.com/help/app-store-connect/test-a-beta-version/invite-external-testers/) with automatic notifications off. Confirm an actual TestFlight install before the [five-adult pilot](PLAN.md).

## Convex Swift

Build 2104 still links `_fstat`. None of six bundled privacy manifests covers that call. The [earlier trace](IOS_RELEASE.md#privacy-decisions) places it in Convex 0.8.1’s Rust backtrace code. Apple requires [the SDK’s own declaration](https://developer.apple.com/documentation/bundleresources/describing-use-of-required-reason-api). File scope is unproven, so adding [container reason C617.1](https://developer.apple.com/documentation/bundleresources/app-privacy-configuration/nsprivacyaccessedapitypes/nsprivacyaccessedapitypereasons?language=objc) to Maya would be unjustified.

Follow [issue 27](https://github.com/convex/convex-swift/issues/27) for a supported SDK declaration or removal of the call. Recheck the linked binary, manifests and [SDK packaging requirements](https://developer.apple.com/support/third-party-SDK-requirements/). The inspected 0.8.2 binary matched 0.8.1. I also checked the [0.9.0 package](https://github.com/get-convex/convex-swift/tree/0.9.0). Its source tree has no privacy manifest. Its iOS arm64 archive still references `_fstat` in Rust standard library and Tokio objects. A package upgrade alone provides no verified fix. This remains an unresolved submission risk. No Apple rejection was observed.

## Draft privacy answers

Compare the [creator notice](../../app/privacy/page.tsx) and actual vendor retention against [Apple’s definitions](https://developer.apple.com/app-store/app-privacy-details/). These are candidate product-page answers. Separate phone-only inputs from data collected through the app and extensions. Include partner retention beyond real-time processing.

| Data to verify                                                      | Likely Apple categories                                                   | Purpose and linkage                                     |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------- | ------------------------------------------------------- |
| Sign-in, pairing and adult confirmation                             | Name, Email Address, Phone Number, User ID, Other Data Types              | App Functionality, linked                               |
| Messages, clips, voice notes, projects and connected TikTok details | Emails or Text Messages, Photos or Videos, Audio Data, Other User Content | App Functionality and Product Personalization, linked   |
| Optional city, iPhone busy times and Google Calendar details        | Coarse Location, Other User Content, Other Data Types                     | App Functionality and Product Personalization, linked   |
| Optional 35-day study and responses                                 | Product Interaction, Other User Content                                   | Analytics, linked even with grouped reporting           |
| Authentication identifiers and operational errors                   | Device ID, Other Diagnostic Data if retained                              | App Functionality, verify linkage and any analytics use |

Clerk iOS 1.5.7 defaults to telemetry on development instances. Verify the [explicit opt-out](../../apps/ios/Maya/App/MayaApp.swift) on the signed device. Separately confirm retention of its vendor device ID header and check partner tracking practices before submitting answers.
