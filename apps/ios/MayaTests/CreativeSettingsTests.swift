import XCTest
@testable import Maya

final class CreativeSettingsTests: XCTestCase {
  func testOmittingAChoiceActuallyClearsIt() throws {
    let json = #"{"revision":9,"minutes":10,"entries":[{"id":"a","kind":"rule","source":"stated","at":4,"text":"No faces"},{"id":"b","kind":"record","source":"inferred","at":5,"text":"A guess"},{"id":"c","kind":"note","source":"summary","at":6,"text":"My note"}]}"#
    let s = try JSONDecoder().decode(CreativeSettings.self, from: Data(json.utf8))
    XCTAssertEqual(s.entries.map(\.label), ["Your instruction", "Maya’s guess from a post", "Maya’s note"])
    XCTAssertEqual(Array(s.filming.arguments.keys), ["minutes"])
    XCTAssertTrue(FilmingDefaults().arguments.isEmpty)
    XCTAssertEqual(s.filming.minutes, 10)
    XCTAssertNil(s.filming.camera)
    XCTAssertEqual(s.revision, 9)
  }
}
