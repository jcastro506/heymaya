import XCTest
@testable import Maya

final class IdeasPresentationTests: XCTestCase {
  private func idea(id: String = "cup", status: String = "sent", saved: Bool = true,
                    hook: String = "The first pour", text: String = "", message: String = "") throws -> Idea {
    let row: [String: Any] = [
      "id": id, "status": status, "saved": saved, "newForYou": false, "sentAt": 1,
      "fitWhy": "Internal reason", "evidenceLinks": [], "messageText": message,
      "version": ["hook": hook, "onScreenText": text, "lengthSec": 12.5, "sound": "The kettle"] as [String: Any]
    ]
    return try JSONDecoder().decode(Idea.self, from: JSONSerialization.data(withJSONObject: row))
  }

  func testSavedWorkTakesPrecedenceWithoutChangingItsState() throws {
    let saved = try idea()
    let fresh = try idea(id: "fresh", saved: false)
    var parked = try idea(id: "parked")
    parked.project = ProjectState(stage: "parked", changedAt: 80, blocker: nil)
    let shelf = IdeaLibrary(rows: [fresh, parked, saved], practical: .all)
    XCTAssertEqual(shelf.lead, [saved])
    XCTAssertEqual(shelf.leadTitle, "Saved")
    XCTAssertEqual(shelf.suggestions, [fresh])
    XCTAssertEqual(shelf.saved, [parked, saved])
    XCTAssertEqual(IdeaLibrary(rows: [saved], practical: .all).lead, [saved])
    XCTAssertTrue(IdeaLibrary(rows: [parked], practical: .all).lead.isEmpty)
    XCTAssertTrue(IdeaLibrary(rows: [saved], practical: .short).lead.isEmpty)
    var active = try idea(id: "active")
    active.project = ProjectState(stage: "editing", changedAt: 40, blocker: nil)
    XCTAssertEqual(IdeaLibrary(rows: [fresh, saved, active], practical: .all).lead, [active])
  }

  func testNextShotAndTimingSurviveAnIdenticalHookAndOnScreenText() throws {
    var row = try idea(text: " The first pour ", message: "Hold the steam.\n---\nKeep the sound.")
    row.shotList = "1. Hold the steam.\n2. Cut to the mug.\n3. Show the swirl.\nKeep the sound."
    row.effort = ShootEffort(minutes: 8, camera: "hands", atHome: true)
    XCTAssertEqual(row.libraryDetail, "Hold the steam.")
    let details = row.briefExtras
    XCTAssertNil(details.onScreen)
    XCTAssertEqual(details.notes, ["Keep the sound."])
    XCTAssertEqual(details.duration, BriefExtras.durationLabel(12.5))
    XCTAssertEqual(details.sound, "The kettle")
    XCTAssertEqual(try idea(text: "Not another coffee").briefExtras.onScreen, "Not another coffee")
  }

  func testClosedAndParkedWorkDoNotPromptAnOldTask() throws {
    for status in ["passed", "expired", "posted", "sent"] {
      var row = try idea(status: status)
      row.shotList = "Show the pour."
      row.project = ProjectState(stage: status == "sent" ? "parked" : "planned", changedAt: 5, blocker: nil)
      XCTAssertNil(row.libraryDetail)
    }
    var open = try idea()
    open.shotList = "Show the pour."
    open.project = ProjectState(stage: "filmed", changedAt: 5, blocker: "opening")
    XCTAssertEqual(open.libraryDetail, CreativeBlock.opening.label)
  }

  func testNotesDoNotRedisplayInternalReasonsOrBareURLs() throws {
    XCTAssertTrue(try idea(message: "Internal reason for this idea").briefExtras.notes.isEmpty)
    XCTAssertTrue(try idea(message: "https://example.invalid/a").briefExtras.notes.isEmpty)
    let copy = try idea(message: "The first pour\n---\nLook for the glint.")
    XCTAssertEqual(copy.briefExtras.notes, ["Look for the glint."])
  }

  func testMissingAndInvalidTimingNeverBecomesAFakeTimestampOrShortShoot() throws {
    let step = EditRecord.Step(scene: "Pour", why: "Hold the sound.", clip: 2, start: 0.2, end: 1.4)
    XCTAssertEqual(step.sourceLabel(count: 2), "Clip 2 · Around 0:00.2–0:01.4")
    XCTAssertEqual(step.sourceLabel(count: 1), "Around 0:00.2–0:01.4")
    let unknown = EditRecord.Step(scene: "Pour", why: "Hold", clip: 1.25, start: 0.2, end: 0.21)
    XCTAssertNil(unknown.sourceLabel(count: 2))
    var row = try idea()
    for n in [0.0, -2, .infinity, .nan] {
      row.effort = ShootEffort(minutes: n, camera: "hands", atHome: true)
      XCTAssertFalse(PracticalFilter.short.includes(row))
      XCTAssertEqual(row.effort?.summary, "Hands only")
      XCTAssertNil(BriefExtras.durationLabel(n))
    }
  }

  func testPastingATitleMatchesTheServiceLimits() {
    XCTAssertEqual(VideoTitle("  Coffee    break  ").text, "Coffee break")
    XCTAssertNil(VideoTitle("Coffee 🌿").warning)
    XCTAssertNil(VideoTitle(String(repeating: "🌿", count: 70)).warning)
    XCTAssertNotNil(VideoTitle(String(repeating: "🌿", count: 71)).warning)
    for invalid in [" ", "x", "Pitch HTTPS://example.invalid", "Two\nlines", "Tap <here>", "A\u{202e}B"] {
      XCTAssertNotNil(VideoTitle(invalid).warning, invalid.debugDescription)
    }
  }

  #if DEBUG
  func testTrendPreviewUsesTheActualOpeningBeat() throws {
    let trends = try XCTUnwrap(VideoFixture.suggested.decode("ui:trends", as: [Trend].self, library: true))
    let trend = try XCTUnwrap(trends.first)
    XCTAssertEqual(trend.preview, "Tap a spoon on the counter.")
    XCTAssertEqual(trend.formatText, "Cut on each sound. Use a tap, a pour and a clink.")
    XCTAssertEqual(trend.shots.count, 3)
  }
  #endif
}
