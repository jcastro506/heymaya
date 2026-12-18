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
    app.launchArguments = ["-MayaOnboarding", step, "-MayaPilot", "-MayaTikTok", connection] + extra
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

  func testFirstFilmFromInvitationStaysInSetupUntilAPhoneReply() {
    start(step: "plan")
    let field = app.secureTextFields["onboarding.invite"]
    XCTAssertTrue(field.waitForExistence(timeout: 8))
    XCTAssertFalse(app.buttons["Join the pilot"].isEnabled)
    photo("invite")
    field.tap()
    field.typeText("PRACTICE")
    XCTAssertFalse(app.buttons["Join the pilot"].isEnabled)
    let adult = app.switches["onboarding.adult"].firstMatch
    XCTAssertTrue(adult.waitForExistence(timeout: 3))
    adult.coordinate(withNormalizedOffset: CGVector(dx: 0.92, dy: 0.5)).tap()
    tap("Join the pilot")
    XCTAssertTrue(app.buttons["onboarding.starter"].waitForExistence(timeout: 5))
    XCTAssertTrue(app.keyboards.firstMatch.waitForNonExistence(timeout: 3))
    photo("choose-a-start")
    tap("onboarding.starter")
    XCTAssertFalse(app.buttons["Save my shoot"].isEnabled)
    photo("starter")
    let subject = app.descendants(matching: .any)["starter.subject"].firstMatch
    XCTAssertTrue(subject.waitForExistence(timeout: 5))
    subject.tap()
    subject.typeText("my blue mug")
    tap("Save my shoot")
    XCTAssertTrue(app.buttons["pair.open"].waitForExistence(timeout: 5))
    XCTAssertTrue(app.staticTexts["Finish in Messages."].exists)
    XCTAssertFalse(app.staticTexts["hey"].exists)
    XCTAssertFalse(app.textFields.firstMatch.exists)
    XCTAssertFalse(app.textViews.firstMatch.exists)
    photo("finish-in-messages")
    tap("pair.open")
    XCTAssertTrue(app.staticTexts["pair.pending"].waitForExistence(timeout: 4))
    XCTAssertFalse(app.tabBars.firstMatch.exists)
    XCTAssertTrue(app.buttons["pair.open"].isEnabled)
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
