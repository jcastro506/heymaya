import XCTest

/// Check the resources Xcode actually copied, including the same SDK bundles
/// Organizer reads when it builds the archive's privacy report.
final class PrivacyManifestTests: XCTestCase {
  private typealias Entry = [String: Any]
  private let key = "NSPrivacyCollectedDataType"
  private let app = Bundle.main.bundleURL

  private func manifest(_ path: String) throws -> Entry {
    let url = app.appendingPathComponent(path).appendingPathComponent("PrivacyInfo.xcprivacy")
    let plist = try PropertyListSerialization.propertyList(from: Data(contentsOf: url), format: nil)
    return try XCTUnwrap(plist as? Entry, path)
  }

  private func collection(_ path: String) throws -> [String: Set<String>] {
    let plist = try manifest(path)
    XCTAssertEqual(plist["NSPrivacyTracking"] as? Bool, false, path)
    XCTAssertEqual(plist["NSPrivacyTrackingDomains"] as? [String], [], path)
    let entries = try XCTUnwrap(plist[key + "s"] as? [Entry], path)
    var purposes: [String: Set<String>] = [:]
    for entry in entries {
      let type = try XCTUnwrap(entry[key] as? String, path)
      XCTAssertEqual(entry[key + "Tracking"] as? Bool, false, type)
      XCTAssertEqual(entry[key + "Linked"] as? Bool, true, type)
      let values = try XCTUnwrap(entry[key + "Purposes"] as? [String], type)
      XCTAssertNil(purposes.updateValue(Set(values), forKey: type), type)
    }
    let reasons = try XCTUnwrap(plist["NSPrivacyAccessedAPITypes"] as? [Entry])
    let defaults = try XCTUnwrap(reasons.first { $0["NSPrivacyAccessedAPIType"] as? String == "NSPrivacyAccessedAPICategoryUserDefaults" })
    let codes = try XCTUnwrap(defaults["NSPrivacyAccessedAPITypeReasons"] as? [String])
    XCTAssertEqual(Set(codes), path == "." ? ["1C8F.1", "CA92.1"] : ["1C8F.1"])
    return purposes
  }

  func testAppCoversAccountProjectsAndOptInStudy() throws {
    let f = key + "PurposeAppFunctionality", p = key + "PurposeProductPersonalization", a = key + "PurposeAnalytics"
    XCTAssertEqual(try collection("."), [
      key + "Name": [f], key + "EmailAddress": [f], key + "UserID": [f, p, a],
      key + "PhotosorVideos": [f], key + "CoarseLocation": [f, p],
      key + "OtherUserContent": [f, p, a], key + "ProductInteraction": [f, p, a],
      key + "OtherDataTypes": [f],
    ])
  }

  func testShareRecordsTheLinkWhileWidgetOnlyReads() throws {
    let f = key + "PurposeAppFunctionality", p = key + "PurposeProductPersonalization", a = key + "PurposeAnalytics"
    XCTAssertEqual(try collection("PlugIns/MayaShare.appex"), [
      key + "UserID": [f, a], key + "EmailsOrTextMessages": [f, p],
      key + "OtherUserContent": [f, p], key + "ProductInteraction": [f, p, a],
    ])
    XCTAssertEqual(try collection("PlugIns/MayaWidget.appex"), [:])
  }

  func testClerkResourcesDeclareCollection() throws {
    for name in ["Clerk_ClerkKit.bundle", "Clerk_ClerkKitUI.bundle"] {
      let plist = try manifest(name)
      XCTAssertNotNil(plist[key + "s"] as? [Entry], name)
      XCTAssertEqual(plist["NSPrivacyTracking"] as? Bool, false, name)
    }
  }
}
