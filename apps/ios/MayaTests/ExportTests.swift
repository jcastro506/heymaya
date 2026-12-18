import XCTest
@testable import Maya

final class ExportTests: XCTestCase {
  let profile = ExportPage(account: "owner-key", json: #"{"section":"profile","records":[{"name":"Q"}]}"#, next: "secret-cursor")
  let ideas = ExportPage(account: "owner-key", json: #"{"section":"ideas","records":[{"title":"A \"good\" turn ✨"}]}"#, next: nil)

  func testCompleteFileExcludesTransportIdentifiers() throws {
    var file = ExportBuilder()
    try file.append(profile)
    XCTAssertThrowsError(try file.complete())
    try file.append(ideas)
    let bytes = try file.complete()
    let obj = try XCTUnwrap(JSONSerialization.jsonObject(with: bytes) as? [String: Any])
    XCTAssertEqual((obj["pages"] as? [Any])?.count, 2)
    let text = String(decoding: bytes, as: UTF8.self)
    XCTAssertTrue(text.contains("✨"))
    XCTAssertFalse(text.contains("owner-key"))
    XCTAssertFalse(text.contains("secret-cursor"))
    XCTAssertThrowsError(try file.append(ideas))
  }

  func testNeverExportsAnInterruptedOrMixedSession() throws {
    var file = ExportBuilder()
    XCTAssertThrowsError(try file.append(ideas))
    try file.append(profile)
    XCTAssertThrowsError(try file.append(ExportPage(account: "other", json: ideas.json, next: nil)))
    XCTAssertThrowsError(try file.append(ExportPage(account: profile.account, json: ideas.json, next: profile.next)))
    XCTAssertThrowsError(try file.append(ExportPage(account: profile.account, json: "bad", next: nil)))
    XCTAssertThrowsError(try file.complete())
    var small = ExportBuilder(limit: 20)
    XCTAssertThrowsError(try small.append(profile))
    XCTAssertThrowsError(try small.complete())
  }
}
