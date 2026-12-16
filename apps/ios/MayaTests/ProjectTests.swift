import XCTest
@testable import Maya

final class ProjectTests: XCTestCase {
  private func video(_ stage: String = "planned", at: Int = 100, blocker: String = "opening") throws -> Idea {
    let json = """
    {"id":"\(at)","status":"hearted","saved":true,"newForYou":false,"fitWhy":"My idea",
    "evidenceLinks":[],"messageText":"","version":{"from":"starter","hook":"My desk"},
    "shotList":"Show the mess.\\nChange one thing.\\nMatch the first frame.",
    "project":{"stage":"\(stage)","changedAt":\(at),"blocker":"\(blocker)"},
    "effort":{"camera":"hands","minutes":10,"atHome":true}}
    """
    return try JSONDecoder().decode(Idea.self, from: Data(json.utf8))
  }

  func testPicksActiveWorkAheadOfNewFindsAndParkedWork() throws {
    let rows = try [video("parked", at: 200), video("editing", at: 91), video("filmed", at: 95)]
    XCTAssertEqual(Idea.working(rows).map(\.id), ["95", "91"])
    XCTAssertFalse(IdeaFilter.new.includes(rows[1]))
    XCTAssertTrue(IdeaFilter.saved.includes(rows[0]))
    XCTAssertTrue(PracticalFilter.footage.includes(rows[1]))
    XCTAssertFalse(PracticalFilter.footage.includes(rows[0]))
  }

  func testUsesExplicitConstraintsAndBlocker() throws {
    let work = try video("editing", blocker: "confidence")
    XCTAssertEqual(work.nextAction, CreativeBlock.confidence.tip)
    XCTAssertTrue(PracticalFilter.noFace.includes(work))
    XCTAssertTrue(PracticalFilter.home.includes(work))
    XCTAssertTrue(PracticalFilter.short.includes(work))
    XCTAssertEqual(work.project?.step?.next?.1, .ready)
    XCTAssertEqual(work.shotList?.components(separatedBy: .newlines).count, 3)
    XCTAssertFalse(try video("futureState").inProgress)
  }
}
