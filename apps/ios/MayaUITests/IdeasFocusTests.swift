import XCTest

/// Synthetic practice footage only. No contacts, camera library, TikTok or Messages access.
@MainActor
final class IdeasFocusTests: XCTestCase {
  private let app = XCUIApplication()

  override func setUpWithError() throws { continueAfterFailure = false }

  private func open(_ scene: String, library: Bool = false, large: Bool = false) {
    app.launchArguments = ["-MayaFixtures", "-MayaVideo", scene]
    if library { app.launchArguments.append("-MayaLibrary") }
    if large { app.launchArguments += ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityL"] }
    app.launch()
    let tab = app.tabBars.buttons["Ideas"].firstMatch
    XCTAssertTrue(tab.waitForExistence(timeout: 10))
    tab.tap()
  }

  @discardableResult
  private func row(_ key: String, file: StaticString = #filePath, line: UInt = #line) -> XCUIElement {
    let item = app.descendants(matching: .any)[key].firstMatch
    if !item.exists {
      XCTAssertTrue(item.waitForExistence(timeout: 5), "Missing \(key)", file: file, line: line)
    }
    return item
  }

  private func tap(_ key: String, file: StaticString = #filePath, line: UInt = #line) {
    let element = row(key, file: file, line: line)
    for _ in 0..<3 {
      if element.isHittable { break }
      app.swipeUp()
    }
    XCTAssertTrue(element.isHittable, "Can't reach \(key)", file: file, line: line)
    element.tap()
  }

  private func capture(_ name: String) {
    // SwiftUI exposes the destination before the navigation slide finishes.
    // Let the animation settle for review images only. Assertions use live elements.
    RunLoop.current.run(until: Date().addingTimeInterval(0.65))
    let shot = XCTAttachment(screenshot: app.screenshot())
    shot.name = "ideas-" + name
    shot.lifetime = .keepAlways
    add(shot)
  }

  func testFirstShotLeadsAndNotesWaitUntilRequested() {
    open("planned")
    tap("ideas.video.practice-latte")
    let shot = row("project.shot.1")
    XCTAssertTrue(shot.label.contains("Catch the first ice cube"))
    XCTAssertTrue(shot.isHittable)
    XCTAssertTrue(row("project.advance").label.contains("I filmed it"))
    XCTAssertFalse(app.staticTexts["Internal rationale"].exists)
    let tip = app.staticTexts["Cut on the clink. Skip the coffee machine."]
    XCTAssertFalse(tip.exists)
    capture("filming")
    tap("project.message")
    XCTAssertTrue(tip.waitForExistence(timeout: 5))
    capture("filming-notes")
    tap("project.advance")
    XCTAssertTrue(row("project.advance").label.contains("Start editing"))
    XCTAssertTrue(row("project.ask").label.contains("Messages"))
    XCTAssertFalse(shot.exists)
  }

  func testLinkedGuideShowsExactClipAndProtectsDeletion() {
    open("editing")
    tap("ideas.video.practice-latte")
    let link = row("project.edits")
    XCTAssertTrue(link.label.contains("Clip 2"))
    XCTAssertTrue(link.label.contains("0:00.2"))
    capture("linked-edit")
    tap("project.edits")
    XCTAssertTrue(row("edits.cut.1").label.contains("Milk curling"))
    XCTAssertTrue(row("edits.cut.2").label.contains("Clip 1"))
    XCTAssertTrue(row("edits.privacy").label.contains("7 days"))
    XCTAssertTrue(row("edits.privacy").label.contains("30 days"))
    capture("edit-order")
    tap("edits.delete")
    row("edits.confirmDelete")
    tap("edits.cancelDelete")
    row("edits.cut.1")
  }

  func testPostingStaysExplicitAndChecksPrivacy() {
    open("ready")
    tap("ideas.video.practice-latte")
    XCTAssertTrue(row("project.privacy").label.contains("addresses"))
    capture("ready")
    tap("project.posted")
    row("project.confirmPosted")
    tap("project.cancelPosted")
    row("project.posted")
    XCTAssertFalse(app.staticTexts["Marked as posted"].exists)
  }

  func testTrendLeadsWithFilmingInstructions() {
    open("suggested", library: true)
    tap("Trends")
    XCTAssertTrue(row("ideas.trend.sounds").label.contains("Tap a spoon"))
    tap("ideas.trend.sounds")
    XCTAssertTrue(row("trend.shot.1").label.contains("Tap a spoon"))
    XCTAssertTrue(row("ideas.saveTrend").isHittable)
    capture("trend-shot")
  }

  func testWorkingTitleKeepsTheDraftWhenInputNeedsCorrection() {
    open("new")
    tap("ideas.clips")
    let title = row("project.title")
    title.tap()
    title.typeText("B")
    let save = app.buttons["project.create"].firstMatch
    XCTAssertTrue(save.waitForExistence(timeout: 5))
    row("project.titleWarning")
    capture("clip-correction")
    XCTAssertFalse(save.isEnabled)
    title.typeText("akery walk")
    XCTAssertTrue(save.isEnabled)
    XCTAssertFalse(app.staticTexts["project.titleWarning"].exists)
    capture("clip-setup")
    tap("project.cancel")
    row("ideas.clips")
  }

  func testLargeTextKeepsOneReachableNextStep() {
    open("planned", large: true)
    tap("ideas.video.practice-latte")
    XCTAssertTrue(row("project.advance").isHittable)
    capture("large-type")
    tap("project.advance")
    XCTAssertTrue(row("project.advance").label.contains("Start editing"))
    XCTAssertFalse(app.buttons["project.posted"].exists)
  }
}
