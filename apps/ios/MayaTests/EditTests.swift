import XCTest
@testable import Maya

final class EditTests: XCTestCase {
  func testReadsAppContractWithoutRenumberingOrEstimatingMissingTimes() throws {
    let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "preview.list", withExtension: "json"))
    let records = try JSONDecoder().decode([EditRecord].self, from: Data(contentsOf: url))
    let record = try XCTUnwrap(records.first)
    XCTAssertNil(record.ideaId)
    XCTAssertEqual(record.guide.steps.map(\.clip), [3, 1, 3])
    XCTAssertEqual(record.guide.label, "Suggested order")
    XCTAssertTrue(record.guide.gaps?.contains("clip 2") == true)
    XCTAssertNil(record.guide.steps[1].range)
    XCTAssertEqual(record.guide.steps.first?.range, "Around 0:02.5–0:04")
  }

  func testDurationBoundaries() {
    func range(_ a: Double?, _ b: Double?) -> String? {
      EditRecord.Step(scene: "", why: "", clip: 1, start: a, end: b).range
    }
    XCTAssertEqual(range(59.9, 72), "Around 0:59.9–1:12")
    XCTAssertNil(range(1, nil))
    XCTAssertNil(range(7, 3))
    XCTAssertNil(range(0, 9000))
  }
}
