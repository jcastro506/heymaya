import CoreLocation
import XCTest
@testable import Maya

/// Drives the production coordinator with isolated preferences and deterministic, synthetic devices.
/// No system permission prompt, real location, Clerk session or provider request.
@MainActor
final class NearbyConsentTests: XCTestCase {
  @MainActor
  private final class World {
    enum Edge: CaseIterable { case check, prompt, enable, locate, geocode, transport }
    let suite = "test.nearby.\(UUID().uuidString)"
    lazy var defaults = UserDefaults(suiteName: suite)!
    let first = ShareSession(subject: "synthetic-A", sessionID: "signed-in-A")
    let second = ShareSession(subject: "synthetic-B", sessionID: "signed-in-B")
    lazy var session: ShareSession? = first
    var active = true
    var allowed = true
    var offline = false
    var canRefresh = true
    var stamp = Date()
    var edge: ((Edge) async -> Void)?
    var grant: [String: String] = [:]
    var requests: [String] = []
    var uploads: [String] = []
    var labels: [String] = []
    var clears: [String] = []
    var checks = 0
    var lookups = 0
    var conversions = 0

    func clean() {
      edge = nil
      defaults.removePersistentDomain(forName: suite)
    }

    func make(_ deployment: String = "test") -> Nearby {
      let client = Nearby.Client(
        session: { self.session },
        active: { self.active },
        authorized: { self.allowed },
        requestAuthorization: {
          await self.edge?(.prompt)
          return self.allowed
        },
        locate: {
          self.lookups += 1
          await self.edge?(.locate)
          return CLLocation(coordinate: .init(latitude: 0, longitude: 0), altitude: 0, horizontalAccuracy: 1_000, verticalAccuracy: 100, timestamp: self.stamp)
        },
        city: { _ in
          self.conversions += 1
          await self.edge?(.geocode)
          return "Testville, TX"
        },
        cancel: {},
        status: { owner in
          self.checks += 1
          await self.edge?(.check)
          guard !self.offline else { return nil }
          return .init(revision: self.grant[owner] ?? "unconfigured", enabled: self.grant[owner] != nil, canRefresh: self.canRefresh)
        },
        enable: { owner, previous in
          self.requests.append(owner)
          let revision = UUID().uuidString
          self.grant[owner] = revision
          await self.edge?(.enable)
          return .init(ok: true, replaced: nil, revision: revision)
        },
        clear: { owner, revision in
          self.clears.append(owner)
          if self.offline { return nil }
          if self.grant[owner] != revision { return .init(ok: false, replaced: true, revision: nil) }
          self.grant[owner] = nil
          return .init(ok: true, replaced: nil, revision: nil)
        },
        share: { owner, revision, label, _, stillPermitted in
          await self.edge?(.transport)
          guard stillPermitted(), !self.offline, self.grant[owner] == revision else { return nil }
          self.uploads.append(owner)
          self.labels.append(label)
          return .init(ok: true, replaced: nil, revision: nil)
        }
      )
      return Nearby(client: client, defaults: defaults, deployment: deployment)
    }
  }

  func testExistingSystemAccessAndLegacyTimestampAreNeverMayaConsent() async {
    let w = World()
    defer { w.clean() }
    w.defaults.set(Date().timeIntervalSince1970, forKey: "nearby.sentAt")
    w.grant[w.first.owner] = UUID().uuidString // another device
    let service = w.make()
    await service.refresh()
    XCTAssertNil(w.defaults.object(forKey: "nearby.sentAt"))
    XCTAssertEqual(w.checks, 0)
    XCTAssertEqual(w.lookups, 0)
    XCTAssertTrue(w.requests.isEmpty)
    await service.inspect()
    XCTAssertEqual(service.setting, .anotherPhone)
    await service.refresh()
    XCTAssertTrue(w.uploads.isEmpty)
    let stopped = await service.stop(for: w.first)
    XCTAssertTrue(stopped)
    XCTAssertTrue(w.grant.isEmpty)
  }

  func testOnlyExplicitConsentOnThisAccountAndDeploymentIsReused() async {
    let w = World()
    defer { w.clean() }
    let service = w.make()
    let staleTap = await service.ask(for: w.second)
    XCTAssertFalse(staleTap)
    let ok = await service.ask(for: w.first)
    XCTAssertTrue(ok)
    XCTAssertEqual(w.requests, [w.first.owner])
    await service.refresh()
    XCTAssertEqual(w.labels, ["Testville, TX"])
    w.canRefresh = false
    await service.refresh()
    w.canRefresh = true
    await w.make("other-deployment").refresh()
    w.session = w.second
    service.accountDidChange()
    await service.refresh()
    let staleStop = await service.stop(for: w.first)
    XCTAssertFalse(staleStop)
    XCTAssertEqual(service.setting, .off)
    XCTAssertEqual(w.lookups, 1)
    XCTAssertTrue(w.clears.isEmpty)
    w.session = w.first
    service.accountDidChange()
    await w.make().refresh()
    XCTAssertEqual(w.uploads, [w.first.owner, w.first.owner])
    let preferences = w.defaults.persistentDomain(forName: w.suite) ?? [:]
    XCTAssertEqual(preferences.count, 1)
    let encoded = preferences.values.compactMap { $0 as? Data }.map { String(decoding: $0, as: UTF8.self) }.joined()
    XCTAssertTrue(encoded.contains("revision"))
    for privateValue in ["Testville", "synthetic-A", w.first.binding, w.first.owner, "latitude", "longitude", "sentAt"] {
      XCTAssertFalse(encoded.contains(privateValue))
    }
  }

  func testSessionRoundTripAtEverySuspensionPointCannotCompleteAnOldRequest() async {
    for boundary in World.Edge.allCases {
      let w = World()
      defer { w.clean() }
      let service = w.make()
      let inAsk = boundary == .check || boundary == .prompt || boundary == .enable
      if !inAsk {
        let ok = await service.ask(for: w.first)
        XCTAssertTrue(ok)
      }
      w.edge = { phase in
        guard phase == boundary else { return }
        w.session = w.second
        service.accountDidChange()
        w.session = w.first
        service.accountDidChange()
      }
      if inAsk {
        let ok = await service.ask(for: w.first)
        XCTAssertFalse(ok)
      }
      await service.refresh()
      XCTAssertTrue(w.uploads.isEmpty, "should reject \(boundary)")
      if boundary == .locate { XCTAssertEqual(w.conversions, 0) }
    }
  }

  func testWithdrawalDuringGeocodingStopsLocallyAndRetriesOnlyForItsOwner() async {
    let w = World()
    defer { w.clean() }
    let service = w.make()
    let ok = await service.ask(for: w.first)
    XCTAssertTrue(ok)
    w.edge = { phase in
      guard phase == .geocode else { return }
      w.offline = true
      let cleared = await service.stop(for: w.first)
      XCTAssertFalse(cleared)
    }
    await service.refresh()
    XCTAssertEqual(service.setting, .stopping)
    XCTAssertTrue(w.uploads.isEmpty)
    w.edge = nil
    w.session = w.second
    service.accountDidChange()
    w.offline = false
    await w.make().refresh()
    XCTAssertEqual(w.clears, [w.first.owner])
    w.session = w.first
    service.accountDidChange()
    let coldStart = w.make()
    await coldStart.refresh()
    XCTAssertEqual(w.clears, [w.first.owner, w.first.owner])
    XCTAssertEqual(coldStart.setting, .off)
    XCTAssertEqual(w.lookups, 1)
    XCTAssertTrue(w.grant.isEmpty)
    XCTAssertTrue(w.uploads.isEmpty)
  }

  func testPermissionLossAndStaleCoordinatesNeverSend() async {
    let w = World()
    defer { w.clean() }
    let service = w.make()
    let ok = await service.ask(for: w.first)
    XCTAssertTrue(ok)
    w.active = false
    await service.refresh()
    XCTAssertEqual(w.lookups, 0)
    w.active = true
    w.stamp = Date().addingTimeInterval(-302)
    await service.refresh()
    XCTAssertEqual(w.conversions, 0)
    w.stamp = Date()
    w.edge = { phase in if phase == .geocode { w.allowed = false } }
    await service.refresh()
    XCTAssertEqual(service.setting, .stopping)
    w.allowed = true
    await service.refresh()
    XCTAssertTrue(w.uploads.isEmpty)
    XCTAssertTrue(w.grant.isEmpty)
  }

  func testSystemRevocationWhileSignedOutCannotBeUndoneByAnotherAccount() async {
    let w = World()
    defer { w.clean() }
    let service = w.make()
    let ok = await service.ask(for: w.first)
    XCTAssertTrue(ok)
    w.session = nil
    service.accountDidChange()
    w.allowed = false
    service.permissionLost()
    XCTAssertTrue(w.clears.isEmpty)
    w.session = w.second
    service.accountDidChange()
    w.allowed = true
    let enabled = await service.ask(for: w.second)
    XCTAssertTrue(enabled)
    await service.refresh()
    w.session = w.first
    service.accountDidChange()
    await service.refresh()
    XCTAssertEqual(w.uploads, [w.second.owner])
    XCTAssertEqual(w.clears, [w.first.owner])
    XCTAssertEqual(service.setting, .off)
  }

  func testQueuedOfflineStopNeverRemovesNewerConsentElsewhere() async {
    let w = World()
    defer { w.clean() }
    let service = w.make()
    let ok = await service.ask(for: w.first)
    XCTAssertTrue(ok)
    w.offline = true
    let cleared = await service.stop(for: w.first)
    XCTAssertFalse(cleared)
    let newRevision = UUID().uuidString
    w.grant[w.first.owner] = newRevision
    w.offline = false
    await service.refresh()
    XCTAssertEqual(w.grant[w.first.owner], newRevision)
    XCTAssertEqual(service.setting, .anotherPhone)
    XCTAssertEqual(w.lookups, 0)
  }

  func testMissingOrAddressLikeLabelsNeverLeaveThePhone() {
    XCTAssertEqual(Nearby.cityName(" São Paulo ", region: "Brazil"), "São Paulo, Brazil")
    XCTAssertEqual(Nearby.cityName("St. John’s", region: "Canada"), "St. John’s, Canada")
    XCTAssertEqual(Nearby.cityName("東京", region: "日本"), "東京, 日本")
    XCTAssertNil(Nearby.cityName(nil, region: "TX"))
    XCTAssertNil(Nearby.cityName("Austin", region: nil))
    for name in ["", "123 Main St", "Main Street", "19.5", "Austin\nTX", "Austin, TX", "🚕"] {
      XCTAssertNil(Nearby.cityName(name, region: "TX"))
    }
  }
}
