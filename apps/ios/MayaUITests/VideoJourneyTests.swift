import XCTest

/// Offline creator journeys. Each launch starts from one synthetic query snapshot.
/// Local progress rehearses interactions in the current detail. Real writes, delivery
/// and cross-device updates are exercised separately against the service.
@MainActor
final class VideoJourneyTests: XCTestCase {
  private let app = XCUIApplication()

  override func setUpWithError() throws {
    continueAfterFailure = false
  }

  private func open(_ scene: String, largeText: Bool = false) {
    app.launchArguments = [
      "-MayaFixtures", "-MayaVideo", scene,
      "-UIPreferredContentSizeCategoryName", largeText ? "UICTContentSizeCategoryAccessibilityL" : "UICTContentSizeCategoryL"
    ]
    app.launch()
    XCTAssertTrue(app.buttons["today.add"].waitForExistence(timeout: 10))
  }

  private func capture(_ name: String) {
    let attachment = XCTAttachment(screenshot: app.screenshot())
    attachment.name = name
    attachment.lifetime = .keepAlways
    add(attachment)
  }

  @discardableResult
  private func button(_ id: String, file: StaticString = #filePath, line: UInt = #line) -> XCUIElement {
    let element = app.buttons[id].firstMatch
    XCTAssertTrue(element.waitForExistence(timeout: 5), "Missing \(id)", file: file, line: line)
    return element
  }

  private func tap(_ id: String, file: StaticString = #filePath, line: UInt = #line) {
    let element = button(id, file: file, line: line)
    if !element.isHittable { app.swipeUp() }
    element.tap()
  }

  func testFirstShootOrExistingClips() {
    open("new")
    XCTAssertTrue(button("today.messages").isHittable)
    XCTAssertLessThan(button("today.messages").frame.minY, button("today.start").frame.minY)
    XCTAssertFalse(app.buttons["today.video"].exists)
    capture("new")
    tap("today.clips")
    button("project.cancel")
    XCTAssertFalse(button("project.create").isEnabled)
    capture("clip-start")
    tap("project.cancel")
    tap("today.start")
    button("Go back")
    capture("starter")
  }

  func testReopenMessagesIsOptionalAndFailureDoesNotInventAProject() {
    open("new", largeText: true)
    tap("today.messages")
    XCTAssertTrue(app.alerts["Couldn’t open Messages"].waitForExistence(timeout: 6))
    app.alerts.buttons["OK"].tap()
    capture("new-large")
    XCTAssertFalse(app.buttons["today.video"].exists)
    tap("today.start")
    button("Go back")
  }

  func testAdvanceFromPlanToConfirmedPost() {
    open("planned")
    button("today.video")
    capture("planned")
    tap("today.video")
    XCTAssertTrue(button("project.advance").label.contains("I filmed it"))
    capture("detail")
    tap("project.advance")
    XCTAssertTrue(button("project.advance").label.contains("Start editing"))
    capture("detail-filmed")
    tap("project.advance")
    XCTAssertTrue(button("project.advance").label.contains("My cut is ready"))
    capture("detail-editing")
    tap("project.advance")
    button("project.posted")
    XCTAssertFalse(app.buttons["project.advance"].exists)
    capture("ready")
    tap("project.posted")
    button("project.confirmPosted")
    capture("posting-confirm")
    tap("project.confirmPosted")
    XCTAssertTrue(app.staticTexts["Marked as posted"].waitForExistence(timeout: 5))
  }

  func testExplicitlyLinkedEditOpensCutOrder() {
    open("editing")
    button("today.video")
    capture("editing")
    tap("today.video")
    button("project.edits")
    capture("edit-card")
    tap("project.edits")
    XCTAssertTrue(app.navigationBars["Edits"].waitForExistence(timeout: 5))
    XCTAssertTrue(app.staticTexts["Start with the swirl"].exists)
    capture("edit-guide")
  }

  func testClearingBlockerPreservesFilmedStage() {
    open("blocked")
    button("today.video")
    capture("blocked")
    tap("today.video")
    button("project.blocker")
    capture("blocked-detail")
    tap("project.blocker")
    button("project.blocker.clear")
    capture("blocker-menu")
    tap("project.blocker.clear")
    XCTAssertTrue(button("project.advance").label.contains("Start editing"))
    tap("project.more")
    button("project.posted")
    capture("more-actions")
  }

  func testSuggestionRequiresExplicitStart() {
    open("suggested")
    button("today.idea")
    XCTAssertFalse(app.buttons["today.video"].exists)
    capture("suggested")
    tap("today.idea")
    XCTAssertTrue(button("project.advance").label.contains("Make this video"))
    capture("suggested-detail")
    tap("project.advance")
    button("project.stage")
    XCTAssertTrue(button("project.advance").label.contains("I filmed it"))
  }

  func testOwnFootageKeepsTheRealStageAndSafeChatFallback() {
    open("own")
    tap("today.video")
    XCTAssertTrue(button("project.advance").label.contains("Start editing"))
    XCTAssertFalse(app.buttons["project.shots"].exists)
    tap("project.ask")
    XCTAssertTrue(app.alerts.firstMatch.waitForExistence(timeout: 5))
    XCTAssertTrue(app.staticTexts["Open Messages and text Maya about this video."].exists)
    capture("chat-fallback")
  }

  func testSetAsideRequiresAChoiceToResume() {
    open("parked")
    button("today.parked")
    XCTAssertFalse(app.buttons["today.video"].exists)
    capture("parked")
    tap("today.parked")
    XCTAssertTrue(button("project.advance").label.contains("Pick it back up"))
    tap("project.advance")
    XCTAssertTrue(button("project.advance").label.contains("I filmed it"))
  }

  func testProposedTimeLeavesProjectFirst() {
    open("proposed")
    button("today.video")
    let rows = app.descendants(matching: .any)
    XCTAssertTrue(rows["today.proposed"].firstMatch.waitForExistence(timeout: 5))
    XCTAssertFalse(rows["today.booked"].firstMatch.exists)
    capture("proposed")
  }

  func testOldNumbersBecomeHistory() {
    open("stale")
    button("today.history")
    XCTAssertFalse(app.staticTexts["YOUR WEEK"].exists)
    capture("stale")
  }

  func testLargeTextCanReachNextStep() {
    open("filmed", largeText: true)
    button("today.video")
    capture("type-large")
    tap("today.video")
    XCTAssertTrue(button("project.advance").label.contains("Start editing"))
    capture("type-large-detail")
  }
}
