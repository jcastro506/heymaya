import XCTest
@testable import Maya

#if DEBUG
final class LibraryTests: XCTestCase {
  private func library(_ filter: PracticalFilter = .all, awaiting: Set<String> = []) throws -> IdeaLibrary {
    let rows = try XCTUnwrap(VideoFixture.suggested.decode("ui:ideas", as: [Idea].self, library: true))
    return IdeaLibrary(rows: rows, practical: filter, awaiting: awaiting)
  }

  func testSavedAndHistoryStaySeparateFromSuggestions() throws {
    let items = try library()
    XCTAssertEqual(items.suggestions.map(\.id), ["practice-latte"])
    XCTAssertEqual(items.work.map(\.id), ["morning"])
    XCTAssertEqual(items.saved.map(\.id), ["morning", "pick"])
    XCTAssertEqual(items.passed.map(\.id), ["walk"])
    XCTAssertEqual(items.posted.map(\.id), ["toast"])
    let pending = try library(awaiting: ["practice-latte"])
    XCTAssertTrue(pending.suggestions.isEmpty)
    XCTAssertEqual(try library().suggestions, items.suggestions)
  }

  func testFiltersRequireEvidenceForShootingConstraints() throws {
    let footage = try library(.footage)
    XCTAssertEqual(footage.work.map(\.id), ["morning"])
    XCTAssertEqual(footage.saved.map(\.id), ["morning"])
    XCTAssertTrue(footage.suggestions.isEmpty)
    for filter in [PracticalFilter.short, .home, .noFace] {
      let items = try library(filter)
      XCTAssertTrue(items.work.isEmpty)
      XCTAssertTrue(items.saved.isEmpty)
      XCTAssertEqual(items.suggestions.map(\.id), ["practice-latte"])
    }
  }

  func testUnlinkedAndOlderAccountsHaveNoInventedIdentityOrLimits() throws {
    let settings = try XCTUnwrap(VideoFixture.new.decode("ui:settings", as: CreatorSettings.self))
    XCTAssertNil(settings.linkedHandle)
    XCTAssertNil(settings.filming)
    XCTAssertEqual(settings.messageChoice, "Only when I ask")
    let style = Date.FormatStyle(time: .shortened, timeZone: QuietClock.zone)
    XCTAssertTrue(settings.messageDetail.contains(QuietClock.date("21:00").formatted(style)))
    XCTAssertTrue(settings.messageDetail.contains(QuietClock.date("08:00").formatted(style)))
    XCTAssertNil(FilmingDefaults().summary)
    XCTAssertNil(FilmingDefaults(camera: "unknown", minutes: 99).summary)
    XCTAssertEqual(FilmingDefaults(camera: "voice").summary, "Voiceover")
    XCTAssertEqual(FilmingDefaults(minutes: 30).summary, "Up to 30 min")
  }

  func testMessageOptOutAndPauseOverridePace() throws {
    let stopped = try XCTUnwrap(VideoFixture.blocked.decode("ui:settings", as: CreatorSettings.self))
    let paused = try XCTUnwrap(VideoFixture.parked.decode("ui:settings", as: CreatorSettings.self))
    XCTAssertEqual(stopped.messageChoice, "Texts paused")
    XCTAssertTrue(stopped.messageDetail.contains("RESUME"))
    XCTAssertEqual(paused.messageChoice, "Paused")
    XCTAssertFalse(paused.messageDetail.contains("RESUME"))
  }

  func testWatchlistDoesNotPromiseFutureChecks() {
    func status(_ state: String, at stamp: Double?) -> String {
      WatchedAccount(id: "sample", platform: "tiktok", handle: "practice", status: state,
                     baseline: nil, lastSampledAt: stamp).checkLabel
    }
    XCTAssertEqual(status("active", at: nil), "No check yet")
    XCTAssertEqual(status("active", at: Date.now.addingTimeInterval(3600).timeIntervalSince1970 * 1000), "No check yet")
    XCTAssertEqual(status("gone", at: 1), "Account unavailable")
    XCTAssertEqual(status("unknown", at: 1), "No recent check")
  }

  func testProfileUsesRealPreferencesAndWatchStatus() throws {
    let settings = try XCTUnwrap(VideoFixture.suggested.decode("ui:settings", as: CreatorSettings.self, library: true))
    let editor = try XCTUnwrap(VideoFixture.suggested.decode("core/preferences:creative", as: CreativeSettings.self, library: true))
    XCTAssertEqual(settings.linkedHandle, "@practice.bakes")
    XCTAssertEqual(settings.filming?.summary, "Hands only · Up to 10 min")
    XCTAssertEqual(editor.filming, settings.filming)
    let lane = try XCTUnwrap(VideoFixture.suggested.decode("ui:lane", as: Lane.self, library: true))
    XCTAssertEqual(lane.accounts.count, 2)
    XCTAssertTrue(lane.accounts.first?.checkLabel.hasPrefix("Last checked") == true)
    XCTAssertEqual(lane.accounts.last?.checkLabel, "Private account")
  }
}
#endif
