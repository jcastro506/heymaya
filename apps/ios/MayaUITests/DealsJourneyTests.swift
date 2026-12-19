import XCTest

/// Always use the fictional in-memory transport. No clipboard, email app,
/// browser, photo picker, media kit or third-party login is used in this suite.
@MainActor
final class DealsJourneyTests: XCTestCase {
  private let app = XCUIApplication()

  override func setUpWithError() throws { continueAfterFailure = false }

  private func launch(_ scene: String, large: Bool = false) {
    app.launchArguments = ["-MayaFixtures", "-MayaDeals", scene]
    if large { app.launchArguments += ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityL"] }
    app.launch()
    let tab = app.tabBars.buttons["Deals"].firstMatch
    XCTAssertTrue(tab.exists || tab.waitForExistence(timeout: 12))
    tab.tap()
    find("deals.offer")
    XCTAssertTrue(find("deals.kit").isEnabled)
  }

  private func capture(_ name: String, showing id: String? = nil) {
    // SwiftUI publishes a sheet or menu destination before its animation ends.
    if let id { XCTAssertTrue(item(id).waitForExistence(timeout: 4), "Missing \(id)") }
    let shot = XCTAttachment(screenshot: app.screenshot())
    shot.name = name
    shot.lifetime = .keepAlways
    add(shot)
  }

  private func item(_ id: String) -> XCUIElement {
    if id.hasPrefix("deals.") || id.hasPrefix("kit.") {
      return app.descendants(matching: .any)
        .matching(NSPredicate(format: "identifier == %@", id)).firstMatch
    }
    return app.buttons[id].firstMatch
  }

  @discardableResult
  private func find(_ id: String, file: StaticString = #filePath, line: UInt = #line) -> XCUIElement {
    let element = item(id)
    XCTAssertTrue(element.exists || element.waitForExistence(timeout: 4), "Missing \(id)", file: file, line: line)
    return element
  }

  private func tap(_ id: String, file: StaticString = #filePath, line: UInt = #line) {
    let element = find(id, file: file, line: line)
    for _ in 0..<3 where !element.isHittable {
      if element.frame.midY < 100 { app.swipeDown() } else { app.swipeUp() }
    }
    XCTAssertTrue(element.isHittable, "Offscreen \(id)", file: file, line: line)
    element.tap()
  }

  private func select(_ page: String) {
    let choice = app.segmentedControls.buttons[page].firstMatch
    XCTAssertTrue(choice.exists || choice.waitForExistence(timeout: 4))
    if !choice.isHittable { app.swipeDown() }
    choice.tap()
  }

  private func enter(_ text: String, in field: String, done: String,
                     file: StaticString = #filePath, line: UInt = #line) {
    tap(field, file: file, line: line)
    // Done is bound to the editor’s focus, even with a hardware keyboard.
    // Wait for the transition before typing or moving to the other field.
    let finish = item(done)
    XCTAssertTrue(finish.waitForExistence(timeout: 4), "Missing focus for \(field)", file: file, line: line)
    let editor = find(field)
    editor.typeText(text)
    tap(done, file: file, line: line)
    XCTAssertTrue(finish.waitForNonExistence(timeout: 4), "Still editing \(field)", file: file, line: line)
    XCTAssertTrue((editor.value as? String)?.contains(text) == true, file: file, line: line)
  }

  func testInspectMatchEditBothFieldsAndLeaveWithoutSending() {
    launch("start")
    find("deals.check")
    XCTAssertFalse(item("deals.match.pine").exists)
    capture("deals-start")
    tap("deals.check")
    find("deals.match.pine")
    capture("deals-matches")
    tap("deals.source.pine")
    XCTAssertEqual(find("deals.source.domain").label, "pine.example.invalid")
    XCTAssertFalse(find("deals.source.open").isEnabled)
    capture("deals-source", showing: "deals.source.domain")
    tap("deals.source.close")
    tap("deals.draft.pine")
    capture("deals-pitch", showing: "deals.pitch.body")
    enter("5231", in: "deals.pitch.subject", done: "deals.pitch.done")
    enter("8047", in: "deals.pitch.body", done: "deals.pitch.done")
    tap("deals.pitch.close")
    tap("Keep editing")
    XCTAssertTrue((find("deals.pitch.body").value as? String)?.contains("8047") == true)
    app.swipeUp()
    for control in ["compose", "address", "copySubject", "copyBody", "gmail"] {
      XCTAssertFalse(find("deals.pitch." + control).isEnabled)
    }
    capture("deals-email-off")
    tap("deals.pitch.close")
    tap("Discard edits")
    tap("deals.draft.pine")
    XCTAssertFalse((find("deals.pitch.subject").value as? String)?.contains("5231") == true)
    XCTAssertFalse((find("deals.pitch.body").value as? String)?.contains("8047") == true)
    tap("deals.pitch.close")
    tap("deals.report.pine")
    tap("Cancel")
    select("History")
    XCTAssertFalse(item("deals.state.pine").exists)
    XCTAssertEqual(app.state, .runningForeground)
  }

  func testEmptySavedHistoryAndFilteredMatchesHaveAPathBack() {
    launch("start")
    select("Saved")
    find("deals.empty.saved")
    capture("deals-saved-empty")
    select("History")
    find("deals.empty.history")
    XCTAssertFalse(item("deals.clear").exists)
    capture("deals-history-empty")
    select("Matches")
    tap("deals.topic")
    tap("Product videos")
    tap("deals.check")
    find("deals.match.brook")
    XCTAssertFalse(item("deals.match.pine").exists)
    tap("deals.more.brook")
    tap("Pass on this opportunity")
    find("deals.empty.matches")
    capture("deals-empty-matches")
    tap("deals.again")
    find("deals.topic")
    tap("deals.reset")
    select("History")
    tap("deals.restore.brook")
    select("Matches")
    find("deals.match.brook")
    XCTAssertEqual(app.state, .runningForeground)
  }

  func testBookmarkPassHideAndRecoverWithoutLosingTheOtherMatch() {
    launch("matches")
    tap("deals.save.pine")
    select("Saved")
    find("deals.match.pine")
    XCTAssertFalse(item("deals.match.brook").exists)
    capture("deals-saved")
    tap("deals.more.pine")
    tap("Pass on this opportunity")
    XCTAssertFalse(item("deals.match.pine").exists)
    select("History")
    XCTAssertEqual(find("deals.state.pine").label, "Passed")
    capture("deals-passed")
    tap("deals.restore.pine")
    select("Matches")
    tap("deals.more.pine")
    tap("Hide Pine & Lantern")
    find("deals.match.brook")
    XCTAssertFalse(item("deals.match.pine").exists)
    select("History")
    XCTAssertEqual(find("deals.state.pine").label, "Hidden")
    tap("deals.restore.pine")
    select("Matches")
    XCTAssertEqual(find("deals.save.pine").label, "Save Pine & Lantern")
  }

  func testApplicationHasNoPitchAndOnlySelfReportingChangesItsOutcome() {
    launch("matches")
    tap("deals.save.brook")
    select("Saved")
    XCTAssertFalse(item("deals.draft.brook").exists)
    tap("deals.source.brook")
    XCTAssertEqual(find("deals.source.domain").label, "brook.example.invalid")
    XCTAssertFalse(find("deals.source.open").isEnabled)
    capture("deals-review-application", showing: "deals.source.domain")
    tap("deals.source.close")
    tap("deals.report.brook")
    capture("deals-application-confirm", showing: "Yes, I applied")
    tap("Yes, I applied")
    XCTAssertEqual(find("deals.state.brook").label, "You applied")
    tap("deals.update.brook")
    tap("No reply")
    XCTAssertEqual(find("deals.state.brook").label, "No reply")
    tap("deals.update.brook")
    tap("They replied")
    XCTAssertEqual(find("deals.state.brook").label, "They replied")
    tap("deals.update.brook")
    XCTAssertFalse(item("No reply").exists)
    tap("Booked")
    XCTAssertEqual(find("deals.state.brook").label, "Booked")
    capture("deals-reported", showing: "deals.state.brook")
    tap("deals.update.brook")
    tap("Undo latest report")
    XCTAssertEqual(find("deals.state.brook").label, "They replied")
    XCTAssertEqual(app.state, .runningForeground)
  }

  func testManualPitchReportCanBeUndoneAndPaidChecksRespectSavedItems() {
    launch("saved")
    tap("deals.report.pine")
    tap("Yes, I sent it")
    XCTAssertEqual(find("deals.state.pine").label, "You sent it")
    tap("deals.update.pine")
    tap("Undo latest report")
    XCTAssertFalse(item("deals.state.pine").exists)
    select("Matches")
    tap("deals.filters")
    tap("More options")
    tap("deals.paid")
    tap("deals.check")
    find("deals.match.brook")
    XCTAssertFalse(item("deals.match.pine").exists)
    select("Saved")
    XCTAssertEqual(find("deals.state.pine").label, "Saved")
    XCTAssertFalse(item("deals.draft.pine").exists)
    XCTAssertEqual(app.state, .runningForeground)
  }

  func testPrivateOfferBlocksRiskAndKeepsOnlyGenericReply() {
    launch("start")
    tap("deals.offer")
    XCTAssertFalse(find("deals.offer.check").isEnabled)
    enter("Brand deal. Send your OTP.", in: "deals.offer.terms", done: "deals.offer.done")
    tap("deals.offer.check")
    XCTAssertTrue(find("deals.offer.takeaway").label.contains("Verify"))
    XCTAssertFalse(item("deals.offer.reply").exists)
    XCTAssertFalse(item("deals.offer.gmail").exists)
    capture("deals-risk")
    tap("deals.offer.again")
    XCTAssertFalse(find("deals.offer.check").isEnabled)
    enter("Video for 450 USD, paid ads forever.", in: "deals.offer.terms", done: "deals.offer.done")
    tap("deals.offer.check")
    XCTAssertTrue(find("deals.offer.takeaway").label.contains("permission"))
    XCTAssertFalse((find("deals.offer.reply").value as? String)?.contains("450") == true)
    XCTAssertTrue((find("deals.offer.reply").value as? String)?.contains("separate fee for any paid ads") == true)
    capture("deals-offer")
    enter("9203", in: "deals.offer.reply", done: "deals.offer.done")
    app.swipeUp()
    XCTAssertFalse(find("deals.offer.copy").isEnabled)
    XCTAssertFalse(find("deals.offer.gmail").isEnabled)
    tap("deals.offer.close")
    tap("deals.offer")
    XCTAssertFalse(find("deals.offer.check").isEnabled)
    XCTAssertFalse(item("deals.offer.reply").exists)
    XCTAssertEqual(app.state, .runningForeground)
  }

  func testExpiredAndUnavailableSourcesNeedAnotherCheck() {
    launch("expired")
    find("deals.recheck.pine")
    XCTAssertFalse(item("deals.draft.pine").exists)
    XCTAssertFalse(item("deals.source.pine").exists)
    capture("deals-expired")
    tap("deals.recheck.pine")
    find("deals.draft.pine")
    launch("unavailable")
    find("deals.again")
    XCTAssertFalse(item("deals.match.pine").exists)
    capture("deals-unavailable")
    tap("deals.again")
    find("deals.match.pine")
  }

  func testConnectionFailureAndPausedChecksFailClosed() {
    launch("offline")
    tap("deals.draft.pine")
    find("deals.issue")
    XCTAssertFalse(item("deals.pitch.subject").exists)
    XCTAssertFalse(item("deals.report.pine").exists)
    capture("deals-offline")
    launch("paused")
    XCTAssertFalse(find("deals.weekly").isEnabled)
    XCTAssertFalse(find("deals.check").isEnabled)
    tap("deals.offer")
    find("deals.offer.terms")
  }

  func testWeeklyOptInRemembersBookmarkUntilExplicitlyCleared() {
    launch("start")
    tap("deals.weekly")
    tap("deals.save.pine")
    tap("deals.filters")
    tap("deals.weekly")
    find("deals.check")
    XCTAssertFalse(item("deals.match.pine").exists)
    select("Saved")
    XCTAssertEqual(find("deals.state.pine").label, "Saved")
    select("History")
    tap("deals.clear")
    tap("Clear and turn off checks")
    find("deals.check")
    select("Saved")
    XCTAssertFalse(item("deals.state.pine").exists)
  }

  func testPublicKitRequiresReviewAndExplicitConsent() {
    launch("matches")
    tap("deals.kit")
    find("kit.bio")
    find("kit.contact")
    XCTAssertFalse(find("kit.photo").isEnabled)
    XCTAssertFalse(find("kit.edit").isEnabled)
    XCTAssertFalse(find("kit.audience").isEnabled)
    XCTAssertFalse(item("kit.share").exists)
    tap("kit.samples")
    XCTAssertTrue(app.staticTexts["How to pitch a tent in fading light"].waitForExistence(timeout: 4))
    capture("deals-kit")
    tap("kit.review")
    let confirm = app.alerts.buttons["Create public link"].firstMatch
    XCTAssertTrue(confirm.waitForExistence(timeout: 4))
    XCTAssertFalse(confirm.isEnabled)
    capture("deals-kit-confirm")
    app.alerts.buttons["Cancel"].tap()
    XCTAssertFalse(item("kit.share").exists)
    XCTAssertFalse(item("kit.revoke").exists)
    tap("Close")
    find("deals.match.pine")
    XCTAssertEqual(app.state, .runningForeground)
  }

  func testLargeTextKeepsTheSourceReachable() {
    launch("saved", large: true)
    find("deals.match.pine")
    capture("deals-large")
    tap("deals.source.pine")
    capture("deals-source-large", showing: "deals.source.domain")
    tap("deals.source.close")
    find("deals.match.pine")
  }

  func testLargeTextFirstCheckKeepsTopicAndHistoryReachable() {
    launch("start", large: true)
    find("deals.topic")
    capture("deals-start-large")
    tap("deals.check")
    find("deals.match.pine")
    tap("deals.pages")
    tap("History")
    capture("deals-history-large", showing: "deals.empty.history")
    XCTAssertEqual(app.state, .runningForeground)
  }
}
