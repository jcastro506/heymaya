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
    XCTAssertNil(s.search)
    XCTAssertEqual(s.revision, 9)
  }
  func testSearchRegionIsIndependentOfFilmingSettings() throws {
    let json = #"{"revision":9,"entries":[],"search":{"revision":10,"choice":"GB","automatic":"US","choices":[{"id":"US","label":"United States"},{"id":"GB","label":"United Kingdom"}]}}"#
    let current = try JSONDecoder().decode(CreativeSettings.self, from: Data(json.utf8))
    let search = try XCTUnwrap(current.search)
    XCTAssertEqual(search.automaticLabel, "Automatic (United States)")
    XCTAssertEqual(search.choice, "GB")
    XCTAssertEqual(search.revision, 10)
    XCTAssertTrue(current.filming.arguments.isEmpty)
  }
}
