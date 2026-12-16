import XCTest
@testable import Maya

final class ExperimentTests: XCTestCase {
  func testHidesSparseUnevenAndDuplicateGroups() {
    func check(_ left: [String], _ right: [String]) -> Bool {
      let e = LengthExperiment(shorter: .init(label: "A", count: Double(left.count), median: 900, postIds: left, oldestRead: 10),
                               longer: .init(label: "B", count: Double(right.count), median: 400, postIds: right, oldestRead: 11),
                               change: "Cut setup", measure: "Views", caution: "Small sample")
      return e.hasEvidence
    }
    XCTAssertTrue(check(["1","2","3"],["4","5","6"]))
    XCTAssertFalse(check(["1","2","3"],["3","5","6"]))
    XCTAssertFalse(check(["1","2","3"],["4","5","6","7"]))
    XCTAssertFalse(check(["1","2"],["4","5"]))
  }
}
