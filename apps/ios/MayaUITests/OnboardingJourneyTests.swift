import XCTest

/// Fictional accounts only. The callback never opens a browser and the final
/// button only exercises the waiting state. No test presses Send in Messages.
@MainActor
final class OnboardingJourneyTests: XCTestCase {
  private let app = XCUIApplication()

  override func setUpWithError() throws {
    continueAfterFailure = false
  }

  private func start(_ connection: String = "disconnected", step: String = "connect", extra: [String] = []) {
    app.launchArguments = ["-MayaOnboarding", step, "-MayaTikTok", connection] +
      (step == "connect" ? [] : ["-MayaPilot"]) + extra
    app.launch()
  }

  private func photo(_ name: String) {
    let attachment = XCTAttachment(screenshot: app.screenshot())
    attachment.name = name
    attachment.lifetime = .keepAlways
    add(attachment)
  }

  private func tap(_ id: String, file: StaticString = #filePath, line: UInt = #line) {
    let button = app.buttons[id].firstMatch
    XCTAssertTrue(button.waitForExistence(timeout: 6), "Missing \(id)", file: file, line: line)
    for _ in 0..<4 where !button.isHittable { app.swipeUp() }
    XCTAssertTrue(button.isHittable, "Unreachable \(id)", file: file, line: line)
    button.tap()
  }

  func testWelcomeIntroducesTheAssistantOutsideChat() {
    app.launchArguments = ["-MayaFixtures", "-MayaWelcome"]
    app.launch()
    XCTAssertTrue(app.buttons["welcome.continue"].waitForExistence(timeout: 8))
    XCTAssertTrue(app.staticTexts["Your TikTok assistant"].exists)
    photo("welcome")
    XCTAssertFalse(app.textFields.firstMatch.exists)
  }

  private func toggle(_ id: String) {
    let control = app.switches[id].firstMatch
    XCTAssertTrue(control.waitForExistence(timeout: 3))
    if !control.isHittable { app.swipeUp() }
    control.coordinate(withNormalizedOffset: CGVector(dx: 0.92, dy: 0.5)).tap()
  }

  private func fillInvite(_ code: String = "PRACTICE") {
    let field = app.secureTextFields["onboarding.invite"]
    XCTAssertTrue(field.waitForExistence(timeout: 8))
    XCTAssertFalse(app.buttons["pair.open"].isEnabled)
    field.tap()
    field.typeText(code)
    XCTAssertFalse(app.buttons["pair.open"].isEnabled)
    toggle("onboarding.adult")
    XCTAssertTrue(app.keyboards.firstMatch.waitForNonExistence(timeout: 4))
    XCTAssertFalse(app.buttons["pair.open"].isEnabled)
    XCTAssertTrue(app.staticTexts["onboarding.aiDetails"].exists)
    toggle("onboarding.aiConsent")
    XCTAssertTrue(app.buttons["pair.open"].isEnabled)
  }

  func testDecliningAIKeepsTheInviteAndPreventsHandoff() {
    start(step: "plan")
    fillInvite()
    toggle("onboarding.aiConsent")
    XCTAssertFalse(app.buttons["pair.open"].isEnabled)
    XCTAssertTrue(app.secureTextFields["onboarding.invite"].exists)
    XCTAssertFalse(app.staticTexts["pair.pending"].exists)
  }

  func testFreshSignupGoesFromInviteToMessagesWithOneAction() {
    start(step: "name")
    XCTAssertTrue(app.secureTextFields["onboarding.invite"].waitForExistence(timeout: 8))
    photo("invite")
    XCTAssertFalse(app.textFields["First name"].exists)
    fillInvite()
    photo("invite-ready")
    tap("pair.open")
    XCTAssertTrue(app.staticTexts["pair.pending"].waitForExistence(timeout: 5))
    XCTAssertFalse(app.buttons["onboarding.starter"].exists)
    XCTAssertFalse(app.buttons["tiktok.connect"].exists)
    XCTAssertFalse(app.secureTextFields.firstMatch.exists)
    XCTAssertFalse(app.textViews.firstMatch.exists)
    XCTAssertFalse(app.tabBars.firstMatch.exists)
    photo("finish-in-messages")
    tap("pair.open")
    XCTAssertFalse(app.tabBars.firstMatch.exists)
  }

  func testNoCodeReentryAfterASuccessfulAdmissionAndFailedDraft() {
    start(step: "plan", extra: ["-MayaOfflinePair"])
    fillInvite()
    tap("pair.open")
    XCTAssertTrue(app.staticTexts["pair.problem"].waitForExistence(timeout: 5))
    XCTAssertFalse(app.secureTextFields.firstMatch.exists)
    XCTAssertFalse(app.staticTexts["pair.pending"].exists)
    XCTAssertTrue(app.buttons["pair.open"].isEnabled)
    photo("prepare-failed")
  }

  func testIncorrectInvitationCannotOpenMessages() {
    start(step: "plan")
    fillInvite("EXPIRED")
    tap("pair.open")
    XCTAssertTrue(app.staticTexts["pair.problem"].waitForExistence(timeout: 5))
    XCTAssertTrue(app.secureTextFields["onboarding.invite"].exists)
    XCTAssertFalse(app.staticTexts["pair.pending"].exists)
    photo("wrong-invitation")
  }

  func testPausedCreatorsCanCancelDeletionWithoutAnInvitation() {
    start(step: "name", extra: ["-MayaPaused"])
    let paused = app.staticTexts["Invitations are paused."]
    XCTAssertTrue(paused.waitForExistence(timeout: 8))
    tap("onboarding.account")
    XCTAssertTrue(app.buttons["Sign out"].waitForExistence(timeout: 4))
    tap("Delete account")
    let dialog = app.alerts.firstMatch
    XCTAssertTrue(dialog.waitForExistence(timeout: 5))
    let remove = dialog.buttons["Delete account"]
    XCTAssertFalse(remove.isEnabled)
    let field = dialog.textFields.firstMatch
    field.tap()
    field.typeText("DELE")
    XCTAssertFalse(remove.isEnabled)
    field.typeText("TE")
    XCTAssertTrue(remove.isEnabled)
    photo("account-confirmation")
    dialog.buttons["Cancel"].tap()
    XCTAssertTrue(paused.waitForExistence(timeout: 5))
    tap("onboarding.account")
    tap("Delete account")
    XCTAssertTrue(dialog.waitForExistence(timeout: 4))
    XCTAssertFalse(remove.isEnabled)
    dialog.buttons["Cancel"].tap()
    XCTAssertFalse(app.buttons["pair.open"].exists)
    XCTAssertFalse(app.tabBars.firstMatch.exists)
  }

  func testPausedInvitationsAndPreviouslyAdmittedCreators() {
    start(step: "name", extra: ["-MayaPaused"])
    XCTAssertTrue(app.staticTexts["Invitations are paused."].waitForExistence(timeout: 6))
    XCTAssertFalse(app.buttons["pair.open"].exists)
    XCTAssertFalse(app.secureTextFields.firstMatch.exists)
    start(step: "meet", extra: ["-MayaPaused", "-MayaPriorShot"])
    XCTAssertTrue(app.buttons["pair.open"].waitForExistence(timeout: 6))
    XCTAssertTrue(app.staticTexts["Film the ice hitting the glass."].exists)
    photo("existing-shot")
    tap("pair.open")
    XCTAssertTrue(app.staticTexts["pair.pending"].waitForExistence(timeout: 5))
  }

  func testBackgroundWhilePreparingRequiresANewTap() {
    start(step: "meet", extra: ["-MayaDelayedPair"])
    tap("pair.open")
    XCUIDevice.shared.press(.home)
    app.activate()
    XCTAssertTrue(app.buttons["pair.open"].waitForExistence(timeout: 6))
    let stale = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == true"),
                                         object: app.staticTexts["pair.pending"])
    XCTAssertEqual(XCTWaiter.wait(for: [stale], timeout: 3.2), .timedOut)
    XCTAssertTrue(app.buttons["pair.open"].isEnabled)
    tap("pair.open")
    XCTAssertTrue(app.staticTexts["pair.pending"].waitForExistence(timeout: 6))
  }

  func testLargeTextInviteShowsConsentAndAction() {
    start(step: "plan", extra: ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityL"])
    XCTAssertTrue(app.secureTextFields["onboarding.invite"].waitForExistence(timeout: 6))
    photo("invite-large-text")
    app.swipeUp()
    XCTAssertTrue(app.switches["onboarding.aiConsent"].firstMatch.exists)
    XCTAssertTrue(app.staticTexts["onboarding.aiDetails"].exists)
    let consent = app.staticTexts.containing(NSPredicate(format: "label CONTAINS 'Reply STOP'")).firstMatch
    XCTAssertTrue(consent.exists)
    XCTAssertTrue(app.buttons["pair.open"].exists)
    XCTAssertFalse(app.buttons["pair.open"].isEnabled)
    photo("invite-large-consent")
  }

  func testOptionalStarterOutsideTheNewInvitePath() {
    start()
    tap("onboarding.starter")
    let subject = app.descendants(matching: .any)["starter.subject"].firstMatch
    XCTAssertTrue(subject.waitForExistence(timeout: 5))
    XCTAssertFalse(app.buttons["Save my shoot"].isEnabled)
    photo("starter")
    subject.tap()
    subject.typeText("my blue mug")
    tap("Save my shoot")
    XCTAssertTrue(app.buttons["pair.open"].waitForExistence(timeout: 5))
    XCTAssertTrue(app.staticTexts["Finish in Messages."].exists)
    XCTAssertFalse(app.staticTexts["hey"].exists)
    XCTAssertFalse(app.textFields.firstMatch.exists)
    XCTAssertFalse(app.textViews.firstMatch.exists)
    tap("pair.open")
    XCTAssertTrue(app.staticTexts["pair.pending"].waitForExistence(timeout: 4))
  }

  func testReturningCreatorCanReconnectAndSkipWatchlist() {
    start("repair")
    XCTAssertTrue(app.buttons["tiktok.connect"].waitForExistence(timeout: 8))
    XCTAssertFalse(app.buttons["Continue with TikTok"].exists)
    photo("needs-repair")
    tap("tiktok.connect")
    XCTAssertTrue(app.buttons["Continue with TikTok"].waitForExistence(timeout: 5))
    photo("analytics-connected")
    tap("Continue with TikTok")
    tap("Skip for now")
    tap("Not now")
    tap("Not now")
    XCTAssertTrue(app.buttons["pair.open"].waitForExistence(timeout: 5))
    XCTAssertFalse(app.tabBars.firstMatch.exists)
  }

  func testAmbiguousAccountsRequireConfirmationAndCanCancel() {
    start("ambiguous")
    XCTAssertTrue(app.buttons["tiktok.disconnect"].waitForExistence(timeout: 8))
    XCTAssertFalse(app.buttons["Continue with TikTok"].exists)
    XCTAssertFalse(app.buttons["tiktok.connect"].exists)
    tap("tiktok.disconnect")
    XCTAssertTrue(app.alerts.firstMatch.waitForExistence(timeout: 5))
    tap("Keep connected")
    XCTAssertTrue(app.buttons["tiktok.disconnect"].exists)
    tap("tiktok.disconnect")
    let remove = app.alerts.buttons["Disconnect TikTok"].firstMatch
    XCTAssertTrue(remove.waitForExistence(timeout: 5))
    remove.tap()
    XCTAssertTrue(app.buttons["tiktok.connect"].waitForExistence(timeout: 5))
    XCTAssertFalse(app.buttons["Continue with TikTok"].exists)
  }

  func testDisconnectRetryAndNoFalseAchievement() {
    start("disconnecting")
    tap("tiktok.finish")
    XCTAssertTrue(app.buttons["tiktok.connect"].waitForExistence(timeout: 5))
    XCTAssertFalse(app.buttons["Continue with TikTok"].exists)
    XCTAssertTrue(app.buttons["onboarding.starter"].exists)
  }

  func testDelayedConnectionCanRetry() {
    start("waiting", extra: ["-MayaDelayedStart"])
    XCTAssertTrue(app.buttons["launch.retry"].waitForExistence(timeout: 15))
    photo("retry")
    tap("launch.retry")
    XCTAssertTrue(app.buttons["tiktok.recheck"].waitForExistence(timeout: 5))
    tap("tiktok.recheck")
    XCTAssertFalse(app.buttons["Continue with TikTok"].exists)
    tap("onboarding.starter")
    XCTAssertTrue(app.buttons["Save my shoot"].waitForExistence(timeout: 5))
  }

  func testLargeTextCanStartWithoutAnalytics() {
    start("unavailable", extra: ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityL"])
    XCTAssertTrue(app.buttons["onboarding.starter"].waitForExistence(timeout: 8))
    XCTAssertFalse(app.buttons["Continue with TikTok"].exists)
    photo("large-text")
    tap("onboarding.starter")
    tap("Go back")
    XCTAssertTrue(app.buttons["onboarding.starter"].waitForExistence(timeout: 5))
  }
}
