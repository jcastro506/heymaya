import XCTest

/// Synthetic creators only. Never touches a calendar, asks for permission or opens a provider.
@MainActor
final class SettingsJourneyTests: XCTestCase {
  private let app = XCUIApplication()

  override func setUpWithError() throws { continueAfterFailure = false }

  private func open(scene: String = "suggested", library: Bool = true, access: String? = nil, large: Bool = false) {
    app.launchArguments = ["-MayaFixtures", "-MayaVideo", scene]
    if library { app.launchArguments.append("-MayaLibrary") }
    if let access { app.launchArguments += ["-MayaTikTok", access] }
    if large { app.launchArguments += ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityL"] }
    app.launch()
    let tab = app.tabBars.buttons["You"].firstMatch
    XCTAssertTrue(tab.waitForExistence(timeout: 10))
    tab.tap()
  }

  @discardableResult
  private func button(_ id: String, file: StaticString = #filePath, line: UInt = #line) -> XCUIElement {
    let item = app.buttons[id].firstMatch
    if !item.exists {
      XCTAssertTrue(item.waitForExistence(timeout: 5), "Missing \(id)", file: file, line: line)
    }
    return item
  }

  private func capture(_ name: String) {
    let shot = XCTAttachment(screenshot: app.screenshot())
    shot.name = name
    shot.lifetime = .keepAlways
    add(shot)
  }

  func testPrivacyNamesProvidersAndLetsMeWithdraw() {
    open()
    button("you.settings").tap()
    button("settings.privacy").tap()
    let details = app.staticTexts["privacy.details"]
    XCTAssertTrue(details.waitForExistence(timeout: 5))
    XCTAssertTrue(details.label.contains("Gemini") && details.label.contains("OpenRouter"))
    let control = app.switches["privacy.permission"].firstMatch
    XCTAssertTrue(control.waitForExistence(timeout: 5))
    XCTAssertEqual(control.value as? String, "1")
    for value in ["0", "1"] {
      control.coordinate(withNormalizedOffset: CGVector(dx: 0.92, dy: 0.5)).tap()
      let saved = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value == %@", value), object: control)
      XCTAssertEqual(XCTWaiter.wait(for: [saved], timeout: 5), .completed)
    }
    capture("assistant-privacy")
  }

  func testCalendarScopeThenCancelWithoutGrant() {
    open()
    button("you.settings").tap()
    XCTAssertTrue(button("settings.tiktok").label.contains("@practice.bakes"))
    XCTAssertFalse(app.buttons["Connect Google Calendar"].exists)
    capture("settings-linked")
    button("settings.calendar").tap()
    let google = button("calendar.google.connect")
    let phone = button("calendar.phone.choose")
    let googleScope = app.staticTexts["calendar.google.scope"]
    let phoneScope = app.staticTexts["calendar.phone.scope"]
    XCTAssertTrue(googleScope.label.contains("event titles"))
    XCTAssertTrue(phoneScope.label.contains("21 days"))
    XCTAssertLessThan(googleScope.frame.maxY, google.frame.midY)
    XCTAssertLessThan(phoneScope.frame.maxY, phone.frame.midY)
    capture("calendar-access")
    phone.tap()
    let request = button("calendar.choice.request")
    XCTAssertTrue(app.staticTexts["calendar.choice.scope"].label.contains("stay on your phone"))
    XCTAssertFalse(app.buttons["calendar.choice.confirm"].exists)
    request.tap()
    XCTAssertFalse(button("calendar.choice.confirm").isEnabled)
    button("Cancel").tap()
    XCTAssertTrue(phone.waitForExistence(timeout: 5))
    XCTAssertFalse(app.buttons["Disconnect iPhone calendar"].exists)
  }

  func testPacePauseAndQuietHours() {
    open(scene: "new", library: false)
    button("you.messages").tap()
    XCTAssertTrue(app.navigationBars["Messages"].waitForExistence(timeout: 5))
    XCTAssertTrue(button("messages.pace.asked").isSelected)
    capture("messages-pace")
    button("messages.pace.few").tap()
    XCTAssertTrue(button("messages.pace.few").isSelected)
    button("messages.pause").tap()
    XCTAssertTrue(button("messages.pause").label.hasPrefix("Resume"))
    button("messages.pause").tap()
    XCTAssertTrue(button("messages.pause").label.hasPrefix("Pause"))
    button("messages.quietHours").tap()
    XCTAssertTrue(app.navigationBars["Quiet hours"].waitForExistence(timeout: 5))
    capture("quiet-hours")
    button("Cancel").tap()
  }

  func testOptOutAndRepairInLargeType() {
    open(scene: "blocked", access: "repair", large: true)
    XCTAssertTrue(button("you.messages").label.contains("RESUME"))
    XCTAssertFalse(app.staticTexts["you.watchTip"].exists)
    capture("you-accessibility")
    button("you.settings").tap()
    XCTAssertTrue(app.navigationBars["Settings"].waitForExistence(timeout: 5))
    XCTAssertTrue(button("settings.tiktok").label.contains("Reconnect"))
    capture("settings-accessibility")
    button("settings.messages").tap()
    XCTAssertTrue(app.staticTexts["messages.optedOut"].waitForExistence(timeout: 5))
    XCTAssertTrue(app.staticTexts["messages.optedOut"].label.contains("RESUME"))
    XCTAssertFalse(app.buttons["messages.pause"].exists)
    capture("messages-accessibility")
  }

  func testUnlinkedCreatorCanInspectTikTokBeforeConnecting() {
    open(scene: "new", library: false)
    let tip = app.staticTexts["you.watchTip"]
    XCTAssertTrue(tip.waitForExistence(timeout: 5))
    XCTAssertTrue(tip.label.contains("watch") && tip.label.contains("@handle"))
    button("you.tiktok").tap()
    button("tiktok.connect")
    XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "Maya never posts")).firstMatch.exists)
    XCTAssertFalse(app.buttons["tiktok.disconnect"].exists)
    capture("tiktok-consent")
  }

  func testNoPostingAccessAssumedDuringDisconnect() {
    open(access: "disconnecting")
    button("you.settings").tap()
    let link = button("settings.tiktok")
    XCTAssertTrue(link.label.contains("Finish disconnecting"))
    XCTAssertFalse(link.label.contains("@practice.bakes"))
    link.tap()
    button("tiktok.finish")
    XCTAssertFalse(app.buttons["tiktok.connect"].exists)
  }

  func testTikTokWithdrawalExplainsWhatStaysAndCanBeCanceled() {
    open()
    button("you.settings").tap()
    button("settings.tiktok").tap()
    button("tiktok.disconnect").tap()
    let confirm = app.alerts["Disconnect TikTok?"]
    XCTAssertTrue(confirm.waitForExistence(timeout: 5))
    XCTAssertTrue(confirm.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "Your TikTok posts stay")).firstMatch.exists)
    confirm.buttons["Keep connected"].tap()
    button("tiktok.disconnect")
    XCTAssertFalse(app.buttons["tiktok.connect"].exists)
  }

  func testLargeFilmingChoiceShowsTheCurrentLimit() {
    open(large: true)
    button("you.filming").tap()
    let camera = button("filming.camera")
    let duration = button("filming.time")
    XCTAssertTrue((camera.label + (camera.value as? String ?? "")).contains("Hands only"))
    XCTAssertTrue((duration.label + (duration.value as? String ?? "")).contains("10 min"))
    capture("filming-accessibility")
    camera.tap()
    button("Voiceover, no face").tap()
    button("filming.save")
    capture("filming-change-accessibility")
  }

  func testFilmingAndExplicitMemoryRemoval() {
    open()
    button("you.filming").tap()
    button("memory.add")
    XCTAssertFalse(app.textFields["memory.instruction"].exists)
    capture("filming-memory")
    button("filming.time").tap()
    button("Up to 30 min").tap()
    button("filming.save").tap()
    XCTAssertTrue(app.staticTexts["Filming settings saved"].waitForExistence(timeout: 5))
    button("memory.add").tap()
    let field = app.descendants(matching: .any)["memory.instruction"].firstMatch
    XCTAssertTrue(field.waitForExistence(timeout: 5))
    XCTAssertFalse(button("memory.save").isEnabled)
    field.tap()
    field.typeText("Keep my street private.")
    button("memory.save").tap()
    let note = app.staticTexts["Keep my street private."]
    XCTAssertTrue(note.waitForExistence(timeout: 5))
    XCTAssertTrue(field.waitForNonExistence(timeout: 5))
    XCTAssertTrue(app.keyboards.firstMatch.waitForNonExistence(timeout: 5))
    let remove = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH %@", "memory.remove.")).firstMatch
    let confirmation = app.alerts["Remove this memory?"]
    remove.tap()
    XCTAssertTrue(confirmation.waitForExistence(timeout: 5))
    XCTAssertTrue(confirmation.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "from the same message")).firstMatch.exists)
    XCTAssertTrue(confirmation.buttons["Remove from memory"].exists)
    confirmation.buttons["Cancel"].tap()
    XCTAssertTrue(confirmation.waitForNonExistence(timeout: 5))
    XCTAssertTrue(note.exists)
    remove.tap()
    XCTAssertTrue(confirmation.waitForExistence(timeout: 5))
    confirmation.buttons["Remove from memory"].tap()
    XCTAssertTrue(confirmation.waitForNonExistence(timeout: 5))
    XCTAssertTrue(note.waitForNonExistence(timeout: 5))
    XCTAssertTrue(app.staticTexts["No saved instructions or notes yet."].waitForExistence(timeout: 5))
  }
}
