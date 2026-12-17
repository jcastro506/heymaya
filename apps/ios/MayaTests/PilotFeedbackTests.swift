import Foundation
import XCTest
@testable import Maya

final class PilotFeedbackTests: XCTestCase {
  private func load(_ enabled: Bool = true, until: String = "2000") throws -> PilotStudy {
    let object = """
      {"owner":"account-a","revision":4,"version":1,"enabled":\(enabled),"until":\(until),"hasPost":true,"useful":"off","feeling":"unsure"}
      """
    return try JSONDecoder().decode(PilotStudy.self, from: Data(object.utf8))
  }

  func testNeverTreatDisabledOrExpiredGrantsAsActive() throws {
    let now = Date(timeIntervalSince1970: 1)
    XCTAssertTrue(try load().active(at: now))
    XCTAssertFalse(try load(false).active(at: now))
    XCTAssertFalse(try load(until: "null").active(at: now))
    XCTAssertFalse(try load().active(at: Date(timeIntervalSince1970: 2)))
    XCTAssertFalse(try load().active(at: Date(timeIntervalSince1970: 3)))
  }

  func testOnlySendTheChangedAnswerAndItsSignedInAccountVersion() throws {
    let study = try load()
    XCTAssertTrue(study.selected(.off))
    XCTAssertTrue(study.selected(.unsure))
    XCTAssertFalse(study.selected(.no))
    let correction = study.update(.no)
    XCTAssertEqual(Set(correction.keys), ["owner","version","revision","feeling"])
    XCTAssertEqual(correction["feeling"] as? String, "no")
    XCTAssertEqual(correction["owner"] as? String, "account-a")
    XCTAssertEqual(correction["version"] as? Double, 1)
    XCTAssertEqual(correction["revision"] as? Double, 4)
    XCTAssertEqual(study.update(.unsure)["feeling"] as? String, "clear")
    XCTAssertEqual(study.update(.off)["useful"] as? String, "clear")
    XCTAssertEqual(study.update(.helpful)["useful"] as? String, "helpful")
  }

  func testAcceptTheOffStateBeforeAnyStudy() throws {
    let raw = #"{"owner":"a","revision":0,"version":1,"enabled":false,"until":null,"hasPost":false,"useful":null,"feeling":null}"#
    let state = try JSONDecoder().decode(PilotStudy.self,from: Data(raw.utf8))
    XCTAssertFalse(state.hasPost)
    XCTAssertEqual(state.lease.count, 3)
    for option in PilotStudy.Response.allCases { XCTAssertFalse(state.selected(option)) }
  }
}
