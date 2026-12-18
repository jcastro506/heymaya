# iPhone Release preflight

**18 December 2026 UTC.** The latest signed archive is **0.1.0 (2111)** from the app sources at `04b08d6e`. Strict signature and bundle checks passed for Maya, Share and Widget in the archive and the exported development IPA. All three use closed staging. Xcode Organizer validated this build and produced a report covering 11 distinct data types without the five earlier errors. See the [distribution handoff](APPLE_HANDOFF.md) for remaining physical checks and the separate SDK question.

## Earlier archive comparison

The baseline used a clean export of `987096de`. A second clean export added only the [XcodeGen resource entries](../../apps/ios/project.yml) and the two manifest files below. Both used Xcode 27.3, XcodeGen 2.44.1, the existing private signing configuration and separate local package caches. No developer account settings, registrations or profiles changed. No simulator, physical device, upload or invitation was involved.

| Local check         | Observed result                                                                                                                                                                                                                                                                                                 |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| App and extensions  | One iPhone app, one Share extension and one WidgetKit extension. The share activation rules accept text or a single web URL. All three executables are arm64, iOS 18.0 minimum, version 0.1.0, build 2082. All three symbol files match their binaries.                                                         |
| Signing             | Apple Development. Strict signature checks passed for each bundle and recursively for the app. All three embedded profiles were in date, matched their signed app IDs and team, allowed the signed entitlements and shared at least one eligible device. Debugging was permitted by these development profiles. |
| App Group and links | All three share the expected App Group. Only the app has the two expected associated domains. The [association route](../../app/.well-known/apple-app-site-association/route.ts) relies on deployment configuration. A local signature cannot establish what a live domain serves.                              |
| Environment         | All three bundles use the HTTPS staging endpoint configured in [Release](../../apps/ios/Config/Release.xcconfig), distinct from Debug. Only the app has Clerk configuration. Its test instance is shared with Debug. Verify the intended identity environment and callback settings before inviting anyone.     |
| Resources           | The three source icon variants are opaque 1024 × 1024 images. The app includes its primary icon, calendar and location explanations. No test bundles, fixture JSON or local configuration files were packaged. The one JSON resource is PhoneNumberKit metadata.                                                |
| Privacy files       | Baseline had three SDK manifests. The second archive had six valid plists, with one new file at the root of each executable bundle. The existing SDK manifests belong to ClerkKit, ClerkKitUI and PhoneNumberKit.                                                                                               |

Xcode rejected manual export with the three Xcode-managed profiles. Retaining the archive's automatic signing style succeeded with existing local profiles. The extracted IPA passed ZIP integrity and strict signing checks. Each embedded profile was byte-for-byte identical to its archive counterpart. All three executable UUIDs, versions, identifiers, entitlements, endpoints and first-party privacy files matched. The package is a development install candidate for devices covered by those profiles.

## Privacy decisions

Apple requires a reason in each bundle whose executable uses a [required reason API](https://developer.apple.com/documentation/bundleresources/describing-use-of-required-reason-api). All three binaries import UserDefaults. The manifests use Apple's [UserDefaults reasons](https://developer.apple.com/documentation/bundleresources/app-privacy-configuration/nsprivacyaccessedapitypes/nsprivacyaccessedapitype).

- [Maya](../../apps/ios/Privacy/Maya/PrivacyInfo.xcprivacy) uses `CA92.1` for private preferences such as [calendar consent](../../apps/ios/Maya/Core/CalendarSync.swift) and [onboarding progress](../../apps/ios/Maya/Features/Onboarding/OnboardingModel.swift). It also uses `1C8F.1` for the App Group.
- [Share](../../apps/ios/Privacy/MayaShare/PrivacyInfo.xcprivacy) and [Widget](../../apps/ios/Privacy/MayaWidget/PrivacyInfo.xcprivacy) both use `1C8F.1`. [ShareStore](../../apps/ios/Shared/ShareAccess.swift) keeps the active grant marker in group defaults and the grant itself in the device keychain. Each extension has its own data declaration.

**Open SDK issue.** The app imports `_fstat`, an Apple file timestamp API. The Release link map and dSYM locate its single linked call in Rust's Unix file metadata code inside `libconvexmobile.a` from Convex Swift 0.8.1. Neither extension imports it. That package contains no privacy manifest. A follow-up inspection of the signed archive located the call through the link map, disassembly and dSYM in Rust's `std::backtrace_rs::symbolize::gimli::mmap` during file-size lookup. The linked framework in 0.8.2 was identical in the inspected copy. [Convex Swift issue 27](https://github.com/convex/convex-swift/issues/27) remains relevant. This does not establish what paths may be accessed in every build. There has been no observed store rejection. Get an SDK version with an accurate declaration or resolve the call with the maintainer, then repeat the archive check. Do not infer a container-only purpose from a symbol. Apple describes [separate reporting by SDKs](https://developer.apple.com/documentation/bundleresources/privacy-manifest-files).

**Collection report.** Build 2104 passed Validate App, then reported five missing `NSPrivacyCollectedDataTypes` keys in Generate Privacy Report. Build 2111 declares separate uses for the three executables and uses [Clerk’s upstream fix](https://github.com/clerk/clerk-ios/pull/770). Its six manifests match across the archive and development IPA. Check the [compiled resources](../../apps/ios/MayaTests/PrivacyManifestTests.swift) and open the new Organizer report for each candidate. [Apple’s manifests](https://developer.apple.com/documentation/bundleresources/describing-data-use-in-privacy-manifests) describe declared data practices. Review actual service retention and the [App Store questionnaire](https://developer.apple.com/app-store/app-privacy-details/) separately.

## Reproduce locally

Run from the repository root after committing the resource changes. Set `CACHED_PACKAGES` to a complete local Xcode `SourcePackages` directory. Build 2111 used Convex Swift 0.8.1, Clerk iOS 1.7.3, Clerk Convex 0.1.0, Nuke 13.2.0 and PhoneNumberKit 5.0.11. The generated project and its resolved package file are outside version control. Check resolved versions on each release.

The scheme reads the commit count from Git and falls back to build 1 in a source export. Pass the count from the pinned checkout explicitly and compare it with the last uploaded build before distribution. Keep archives, profiles, local configuration and raw logs private.

```sh
set -eu
umask 077
revision=$(git rev-parse --verify HEAD)
build=$(git rev-list --count "$revision")
work=$(mktemp -d "${TMPDIR:-/tmp}/maya-release.XXXXXXXX")
mkdir "$work/src" "$work/dd"
git archive "$revision" apps/ios | tar -xf - -C "$work/src"
cp apps/ios/Config/Local.xcconfig "$work/src/apps/ios/Config/"
cp -cR "${CACHED_PACKAGES:?Set CACHED_PACKAGES}" "$work/dd/SourcePackages"
cd "$work/src/apps/ios"
xcodegen generate
xcodebuild -project Maya.xcodeproj -scheme Maya -configuration Release \
  -sdk iphoneos -destination generic/platform=iOS -jobs 2 \
  -disableAutomaticPackageResolution -skipPackageUpdates \
  -derivedDataPath "$work/dd" -archivePath "$work/Maya.xcarchive" \
  CURRENT_PROJECT_VERSION="$build" LD_GENERATE_MAP_FILE=YES archive \
  > "$work/build.log" 2>&1
app="$work/Maya.xcarchive/Products/Applications/Maya.app"
codesign --verify --deep --strict "$app"
for bundle in "$app" "$app/PlugIns/MayaShare.appex" "$app/PlugIns/MayaWidget.appex"
do
  codesign --verify --strict "$bundle"
  plutil -lint "$bundle/PrivacyInfo.xcprivacy"
  plutil -extract NSPrivacyCollectedDataTypes xml1 -o - "$bundle/PrivacyInfo.xcprivacy" >/dev/null
  test "$(plutil -extract CFBundleVersion raw "$bundle/Info.plist")" = "$build"
done
```

For a local development export, keep the archive’s signing style and disable uploads. This selection applies to the existing development profiles. No provisioning updates are requested.

```sh
python3 - "$work" <<'PY'
import pathlib, plistlib, sys
options = dict(method="debugging", destination="export", signingStyle="automatic",
               uploadSymbols=False, manageAppVersionAndBuildNumber=False,
               generateAppStoreInformation=False)
(pathlib.Path(sys.argv[1]) / "LocalExport.plist").write_bytes(plistlib.dumps(options))
PY
xcodebuild -exportArchive -archivePath "$work/Maya.xcarchive" \
  -exportOptionsPlist "$work/LocalExport.plist" -exportPath "$work/device" \
  -jobs 2 > "$work/export.log" 2>&1
ditto -x -k "$work/device/Maya.ipa" "$work/unpacked"
payload="$work/unpacked/Payload/Maya.app"
codesign --verify --deep --strict "$payload"
for target in . PlugIns/MayaShare.appex PlugIns/MayaWidget.appex
do
  cmp "$app/$target/embedded.mobileprovision" "$payload/$target/embedded.mobileprovision"
  plutil -lint "$payload/$target/PrivacyInfo.xcprivacy"
done
```

## Before 50 creators

1. Resolve the SDK and collection review above. Confirm the selected backend and identity environment, live associated-domain responses and sign-in callbacks agree.
2. On an [eligible development device](https://developer.apple.com/documentation/xcode/distributing-apps-to-your-development-devices), test clean install and upgrade, initial sign-in, Messages handoff and return, sharing a TikTok URL, widget refresh, sign-out, account switch and revocation. Check that old data disappears across the app and extensions.
3. Verify the app record, build number, distribution signing and export compliance. Use [Xcode validation](https://developer.apple.com/documentation/xcode/distributing-your-app-for-beta-testing-and-releases) before distribution. A successful local archive does not establish acceptance.
4. Use [external TestFlight testing](https://developer.apple.com/help/app-store-connect/test-a-beta-version/testflight-overview/) for creators outside the development team. Confirm processing, required beta review and a working TestFlight install before expanding the cohort.
