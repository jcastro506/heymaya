import XCTest

@MainActor
final class LibraryJourneyTests: XCTestCase {
  private let app = XCUIApplication()

  override func setUpWithError() throws { continueAfterFailure = false }

  private func open(_ tab: String, scene: String = "suggested", library: Bool = false, large: Bool = false) {
    app.launchArguments = ["-MayaFixtures", "-MayaVideo", scene]
    if library { app.launchArguments.append("-MayaLibrary") }
    if large { app.launchArguments += ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityL"] }
    app.launch()
    let choice = app.tabBars.buttons[tab].firstMatch
    XCTAssertTrue(choice.waitForExistence(timeout: 10))
    choice.tap()
  }

  private func capture(_ name: String) {
    let shot = XCTAttachment(screenshot: app.screenshot())
    shot.name = name
    shot.lifetime = .keepAlways
    add(shot)
  }

  @discardableResult
  private func button(_ key: String, file: StaticString = #filePath, line: UInt = #line) -> XCUIElement {
    let item = app.buttons[key].firstMatch
    if !item.exists {
      XCTAssertTrue(item.waitForExistence(timeout: 5), "Missing \(key)", file: file, line: line)
    }
    return item
  }

  private func tap(_ key: String, file: StaticString = #filePath, line: UInt = #line) {
    let item = button(key, file: file, line: line)
    if !item.isHittable { app.swipeUp() }
    item.tap()
  }

  func testWorkFilterAndSuggestion() {
    open("Ideas", library: true)
    button("ideas.video.morning")
    let suggestion = button("ideas.suggestion")
    XCTAssertFalse(suggestion.label.contains("Internal rationale"))
    capture("ideas-work")
    tap("ideas.filter")
    tap("ideas.filter.10 minutes")
    XCTAssertFalse(app.buttons["ideas.video.morning"].exists)
    capture("ideas-short")
    tap("ideas.suggestion")
    button("project.advance")
  }

  func testDecisionAndRestoration() {
    open("Ideas", library: true)
    tap("ideas.save")
    XCTAssertFalse(app.buttons["ideas.suggestion"].exists)
    tap("Saved")
    button("ideas.video.pick")
    capture("ideas-saved")
    tap("ideas.filter")
    tap("ideas.filter.I have footage")
    button("ideas.video.morning")
    XCTAssertFalse(app.buttons["ideas.video.pick"].exists)
    tap("History")
    button("ideas.video.toast")
    button("ideas.video.walk")
    capture("ideas-history")
    tap("ideas.video.walk")
    tap("project.restore")
    XCTAssertTrue(app.staticTexts["Back in your ideas"].waitForExistence(timeout: 5))
  }

  func testHorizontalPassDoesNotOpenTheBrief() {
    open("Ideas")
    let suggestion = button("ideas.suggestion")
    capture("ideas-suggestion")
    suggestion.swipeLeft()
    verifyDecision("Passed")
    capture("ideas-passed")
  }

  func testHorizontalSaveDoesNotOpenTheBrief() {
    open("Ideas")
    button("ideas.suggestion").swipeRight()
    verifyDecision("Saved")
  }

  private func verifyDecision(_ caption: String) {
    let status = app.descendants(matching: .any)["ideas.receipt"].firstMatch
    XCTAssertTrue(status.waitForExistence(timeout: 5))
    XCTAssertTrue(status.label.contains(caption))
    XCTAssertFalse(app.buttons["project.advance"].exists)
    XCTAssertFalse(app.buttons["ideas.suggestion"].exists)
  }

  func testVerticalScrollKeepsSuggestionAtLargeType() {
    open("Ideas", large: true)
    let card = button("ideas.suggestion")
    let start = card.frame.minY
    capture("ideas-large")
    card.swipeUp()
    XCTAssertTrue(card.exists)
    XCTAssertLessThan(card.frame.minY, start - 40)
    XCTAssertFalse(app.buttons["project.advance"].exists)
    XCTAssertFalse(app.descendants(matching: .any)["ideas.receipt"].firstMatch.exists)
    capture("ideas-large-actions")
  }

  func testTrendHasClearSaveOutcome() {
    open("Ideas", library: true)
    tap("Trends")
    let row = button("ideas.trend.sounds")
    XCTAssertFalse(row.label.contains("unverified trend claim"))
    capture("ideas-trends")
    tap("ideas.trend.sounds")
    button("ideas.saveTrend")
    capture("trend")
    tap("ideas.saveTrend")
    XCTAssertTrue(app.staticTexts["In your ideas"].waitForExistence(timeout: 5))
  }

  func testEmptyLibraryLeadsToRealClipSetup() {
    open("Ideas", scene: "new")
    button("ideas.edits")
    button("ideas.clips")
    capture("ideas-new")
    tap("ideas.clips")
    button("project.cancel")
  }

  func testAccountDefaultsAndMemoryHandoff() {
    open("You", library: true)
    button("you.filming")
    let watch = app.descendants(matching: .any)["you.watch.second"].firstMatch
    XCTAssertTrue(watch.waitForExistence(timeout: 4))
    XCTAssertTrue(watch.label.contains("Private account"))
    XCTAssertFalse(app.staticTexts["Internal persona summary"].exists)
    capture("you-linked")
    tap("you.filming")
    XCTAssertTrue(app.navigationBars["Filming & memory"].waitForExistence(timeout: 5))
  }

  func testNewCreatorCanFindPaceWithoutTikTok() {
    open("You", scene: "new")
    button("you.settings")
    button("you.tiktok")
    XCTAssertFalse(app.staticTexts["@you"].exists)
    capture("you-new")
    tap("you.messages")
    XCTAssertTrue(app.navigationBars["Messages"].waitForExistence(timeout: 5))
  }

  func testStoppedProfileRespectsLargeText() {
    open("You", scene: "blocked", large: true)
    let messages = button("you.messages")
    XCTAssertTrue(messages.label.contains("Texts paused"))
    capture("you-paused")
    tap("you.messages")
    XCTAssertTrue(app.navigationBars["Messages"].waitForExistence(timeout: 5))
  }
}
