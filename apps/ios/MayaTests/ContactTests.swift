import XCTest
@testable import Maya

final class ContactTests: XCTestCase {
  func testQuietTimeRoundTripDoesNotUsePhoneZone() {
    for value in ["00:00", "02:30", "08:05", "23:59"] {
      XCTAssertEqual(QuietClock.display(QuietClock.date(value)), value)
    }
  }

  func testEachAttentionChoiceHasADistinctExplanation() {
    XCTAssertEqual(ContactPace.allCases.map(\.rawValue), ["asked", "best", "few", "daily"])
    XCTAssertEqual(Set(ContactPace.allCases.map(\.detail)).count, 4)
  }
}
