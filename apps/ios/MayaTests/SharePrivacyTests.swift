import Foundation
import Security
import WidgetKit
import XCTest
@testable import Maya

/// Each test has its own temporary defaults suite and in-memory keychain.
private final class ShareHarness: ShareItems, @unchecked Sendable {
  static let origin = "https://unit-fixture.convex.cloud"
  static let video = "https://www.tiktok.com/@test/video/123"
  let owner = ShareSession(subject: "eval:unit", sessionID: "first-session")
  let other = ShareSession(subject: "eval:other", sessionID: "second-session")
  let name = "maya.share-test." + UUID().uuidString
  lazy var defaults = UserDefaults(suiteName: name)!
  var store: ShareStore { ShareStore(defaults: defaults, items: self) }
  var writesAllowed = true
  private let lock = NSLock()
  private var records = [UUID: Data]()

  func read(_ id: UUID) -> Data? { lock.withLock { records[id] } }
  func write(_ data: Data, id: UUID) -> Bool {
    lock.withLock {
      guard writesAllowed else { return false }
      records[id] = data
      return true
    }
  }
  func delete(_ id: UUID) { lock.withLock { records[id] = nil } }
  func grant(_ session: ShareSession? = nil, remaining: TimeInterval = 2 * 86_400) -> ShareGrant {
    ShareGrant(id: UUID(), session: session ?? owner, deployment: Self.origin,
               token: String(repeating: session == nil ? "a" : "b", count: 64), expiresAt: .now.addingTimeInterval(remaining))
  }
  func reply(_ request: URLRequest, status: Int = 200, json: String = #"{"ok":true}"#) -> (Data, URLResponse) {
    (Data(json.utf8), HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: nil)!)
  }

  static let payload = """
    {"ok":true,"nextBlock":null,"blocks":[],"newIdeas":2,"asOf":1,
    "bestIdea":{"id":"synthetic-idea","hook":"Synthetic hook","cover":"\(origin)/api/storage/demo?temporary=yes","isNew":true},
    "lastPosts":[{"id":"synthetic-post","platform":"tiktok","createTime":1,"views":1,"settled":true,"cover":"\(origin)/api/storage/demo2"}]}
    """
}

final class SharePrivacyTests: XCTestCase {
  private typealias Fixture = ShareHarness

  private func fixture() -> Fixture {
    let h = Fixture()
    addTeardownBlock { h.defaults.removePersistentDomain(forName: h.name) }
    return h
  }

  func testOnlyTrustedDeploymentAndSingleTikTokPosts() {
    let origin = Fixture.origin
    for bad in ["http://unit-fixture.convex.cloud", origin + ".example", origin + ":444", origin + "/a", origin + "?extra",
                origin + "#fragment", "https://name@unit-fixture.convex.cloud", "https://foo.bar.convex.cloud"] {
      XCTAssertNil(ShareLink.shareEndpoint(convexURL: bad))
      XCTAssertNil(ShareLink.widgetEndpoint(convexURL: bad))
    }
    XCTAssertEqual(ShareLink.postLink(in: ["watch " + Fixture.video + "?private=details"])?.url, Fixture.video)
    XCTAssertEqual(ShareLink.postLink(in: ["https://vt.tiktok.com/abc/"])?.url, "https://vt.tiktok.com/abc/")
    XCTAssertEqual(ShareLink.postLink(in: ["https://www.tiktok.com/t/abcd/"])?.url, "https://www.tiktok.com/t/abcd/")
    for nonpost in ["https://www.tiktok.com/@test", "https://tiktok.com/login", Fixture.video + "/next", "https://bad.invalid/?url=" + Fixture.video] {
      XCTAssertNil(ShareLink.postLink(in: [nonpost]))
    }
    let config = ShareNetwork.configuration()
    XCTAssertNil(config.urlCache)
    XCTAssertNil(config.urlCredentialStorage)
    XCTAssertNil(config.httpCookieStorage)
    XCTAssertFalse(config.httpShouldSetCookies)
  }

  func testLegacyDefaultsPurgedAndNoCredentialOrIdentityWrittenBack() throws {
    let h = fixture(), grant = h.grant()
    let keys = ["maya.shareToken", "maya.widget.lastGood", "maya.widget.lastGoodAt"]
    for key in keys { h.defaults.set("legacy", forKey: key) }
    XCTAssertTrue(h.store.purgeLegacy())
    XCTAssertFalse(h.store.purgeLegacy())
    for key in keys { XCTAssertNil(h.defaults.object(forKey: key)) }
    let attrs = DeviceShareItems().query(grant.id)
    XCTAssertEqual(attrs[kSecAttrAccessGroup as String] as? String, ShareLink.appGroup)
    XCTAssertEqual(attrs[kSecAttrSynchronizable as String] as? Bool, false)
    XCTAssertTrue(h.store.install(grant))
    let domain = try XCTUnwrap(h.defaults.persistentDomain(forName: h.name))
    XCTAssertEqual(domain.count, 1)
    XCTAssertTrue(domain.values.allSatisfy { ($0 as? String) == grant.id.uuidString })
    let payload = try XCTUnwrap(h.read(grant.id))
    let stored = try XCTUnwrap(String(data: payload, encoding: .utf8))
    XCTAssertFalse(stored.contains("eval:unit") || stored.contains("first-session"))
    XCTAssertFalse(String(describing: grant).contains(grant.token))
    XCTAssertEqual(grant.session.owner, "6bc784c59ddfc9cef93cbc891a9f46487fe0ef2e93c33580e5db5988c74b84d3")
    h.store.clear()
    XCTAssertNil(h.read(grant.id))
    XCTAssertNil(h.store.activeID)
  }

  func testExpiredInvalidWrongDeploymentAndUnavailableKeychainStayDisconnected() {
    let h = fixture(), grant = h.grant()
    XCTAssertFalse(h.store.install(h.grant(remaining: -1)))
    XCTAssertFalse(h.store.install(h.grant(remaining: 8 * 86_400)))
    h.writesAllowed = false
    XCTAssertFalse(h.store.install(grant))
    XCTAssertNil(h.store.activeID)
    h.writesAllowed = true
    XCTAssertTrue(h.store.install(grant))
    XCTAssertNil(h.store.current(for: "https://other.convex.cloud"))
    XCTAssertNil(h.store.current(for: Fixture.origin, now: grant.expiresAt.addingTimeInterval(1)))
    h.store.reject(grant)
    XCTAssertNil(h.store.current(for: Fixture.origin))
    XCTAssertFalse(ShareAttempt(store: h.store, deployment: Fixture.origin).isCurrent)
  }

  @MainActor
  func testOldLoginCompletionCannotAuthorizeSameUserInAnotherSessionOrAfterSwitchBack() {
    let h = fixture(), access = SessionAuthorization()
    let second = ShareSession(subject: "eval:unit", sessionID: "another-session")
    XCTAssertEqual(second.owner, h.owner.owner)
    XCTAssertNotEqual(second.binding, h.owner.binding)
    let first = access.change(to: h.owner)!
    access.confirm(first, current: second)
    XCTAssertNil(access.confirmed)
    access.change(to: h.other)
    let latest = access.change(to: h.owner)!
    access.confirm(first, current: h.owner)
    XCTAssertNil(access.confirmed)
    access.confirm(latest, current: h.owner)
    XCTAssertEqual(access.confirmed, h.owner)
    access.change(to: nil)
    access.confirm(latest, current: h.owner)
    XCTAssertNil(access.confirmed)
  }

  @MainActor
  func testLateMintIsRevokedAndCannotInstallAfterLogoutOrSwitch() async {
    let h = fixture()
    var revoked = 0
    var reloads = 0
    let coordinator = ShareCoordinator(store: h.store, deployment: Fixture.origin, revoke: { _ in revoked += 1 }, reload: { reloads += 1 })
    coordinator.observe(h.owner)
    let initial = h.grant()
    await coordinator.refresh(confirmed: { h.owner }) { owner in
      coordinator.observe(nil)
      coordinator.observe(h.other)
      return .init(ok: true, token: initial.token, owner: owner, expiresAt: initial.expiresAt.timeIntervalSince1970 * 1000)
    }
    XCTAssertEqual(revoked, 1)
    XCTAssertEqual(reloads, 0)
    XCTAssertNil(h.store.activeID)
    await coordinator.refresh(confirmed: { h.other }) { _ in
      .init(ok: true, token: initial.token, owner: h.owner.owner, expiresAt: initial.expiresAt.timeIntervalSince1970 * 1000)
    }
    XCTAssertEqual(revoked, 2)
    XCTAssertNil(h.store.activeID)
  }

  @MainActor
  func testSingleMintAcrossRepeatedActivationAndImmediateLocalLogout() async {
    let h = fixture(), grant = h.grant()
    var mints = 0
    var revoked = 0
    var reloads = 0
    let coordinator = ShareCoordinator(store: h.store, deployment: Fixture.origin, revoke: { _ in
      XCTAssertNil(h.store.activeID)
      revoked += 1
    }, reload: { reloads += 1 })
    for _ in 0..<50 {
      coordinator.observe(h.owner)
      await coordinator.refresh(confirmed: { h.owner }) { owner in
        mints += 1
        await coordinator.refresh(confirmed: { h.owner }) { _ in
          XCTFail("Concurrent mint")
          throw CancellationError()
        }
        return .init(ok: true, token: grant.token, owner: owner, expiresAt: grant.expiresAt.timeIntervalSince1970 * 1000)
      }
    }
    XCTAssertEqual(mints, 1)
    XCTAssertEqual(reloads, 1)
    XCTAssertNotNil(h.store.activeID)
    coordinator.observe(nil)
    coordinator.observe(nil)
    XCTAssertNil(h.store.activeID)
    XCTAssertEqual(revoked, 1)
    XCTAssertEqual(reloads, 2)
  }

  func testShareRequiresSameAccountBeforeAndAfterSending() async {
    let h = fixture()
    XCTAssertTrue(h.store.install(h.grant()))
    let sheet = ShareAttempt(store: h.store, deployment: Fixture.origin)
    let second = h.grant(h.other)
    XCTAssertTrue(h.store.install(second))
    let stopped = await sheet.send(url: Fixture.video, note: "Synthetic") { _ in
      XCTFail("An open sheet followed a new account")
      throw CancellationError()
    }
    XCTAssertEqual(stopped, .failed(ShareLink.reconnect))
    let replacement = h.grant()
    let next = ShareAttempt(store: h.store, deployment: Fixture.origin)
    let late = await next.send(url: Fixture.video, note: "") { request in
      XCTAssertTrue(h.store.install(replacement))
      return h.reply(request, status: 401)
    }
    XCTAssertEqual(late, .failed(ShareLink.reconnect))
    XCTAssertEqual(h.store.current(for: Fixture.origin)?.id, replacement.id)
    h.store.reject(second)
    XCTAssertEqual(h.store.current(for: Fixture.origin)?.id, replacement.id)
  }

  func testShareSendsOnlyAnExplicitPostAndNoteAndRejectsRevokedAccess() async {
    let h = fixture(), grant = h.grant()
    XCTAssertTrue(h.store.install(grant))
    let sheet = ShareAttempt(store: h.store, deployment: Fixture.origin)
    let result = await sheet.send(url: Fixture.video, note: "  🎥  ") { req in
      XCTAssertEqual(req.url?.path, "/share")
      XCTAssertNil(req.url?.query)
      XCTAssertEqual(req.httpMethod, "POST")
      XCTAssertTrue(req.value(forHTTPHeaderField: "Authorization") == "Bearer " + grant.token)
      let body = try JSONDecoder().decode([String: String].self, from: req.httpBody!)
      XCTAssertEqual(body, ["url": Fixture.video, "note": "🎥", "app": "TikTok"])
      return h.reply(req, json: #"{"ok":true,"later":true}"#)
    }
    XCTAssertEqual(result, .sent(later: true))
    let duplicate = await sheet.send(url: Fixture.video, note: "") { request in
      h.reply(request, json: #"{"ok":true,"duplicate":true}"#)
    }
    XCTAssertEqual(duplicate, .duplicate)
    let huge = await sheet.send(url: Fixture.video, note: String(repeating: "🎥", count: 281)) { _ in
      XCTFail("Sent an oversized note")
      throw CancellationError()
    }
    XCTAssertEqual(huge, .failed("Keep your note to 280 characters."))
    let stopped = await sheet.send(url: Fixture.video, note: "") { request in
      h.reply(request, status: 403)
    }
    XCTAssertEqual(stopped, .failed("Texts are off. Resume in Messages before sharing a post."))
    XCTAssertTrue(sheet.isCurrent)
    var reloaded = false
    let result401 = await sheet.send(url: Fixture.video, note: "", perform: { h.reply($0, status: 401) }, reload: { reloaded = true })
    XCTAssertTrue(reloaded)
    XCTAssertEqual(result401, .failed(ShareLink.reconnect))
    XCTAssertNil(h.store.stored())
  }

  #if DEBUG
  func testPracticeShareIsExplicitOneUseAndOffline() async {
    let h = fixture()
    h.store.setPreview(true)
    XCTAssertNil(h.store.preview(now: Date.now.addingTimeInterval(301)))
    let sheet = ShareAttempt(store: h.store, deployment: nil)
    XCTAssertTrue(sheet.isPractice)
    let offline: ShareAttempt.Send = { _ in XCTFail("Practice reached the network"); throw CancellationError() }
    let first = await sheet.send(url: Fixture.video, note: "demo", perform: offline)
    let second = await sheet.send(url: Fixture.video, note: "demo", perform: offline)
    XCTAssertEqual(first, .practice)
    XCTAssertEqual(second, .failed(ShareLink.reconnect))
    XCTAssertNil(h.store.stored())
  }
  #endif

  func testLockScreenAndStandByNeverReadPersonalDataOrMakeRequests() async {
    let h = fixture()
    XCTAssertTrue(h.store.install(h.grant()))
    let loader = WidgetLoader(store: h.store, deployment: Fixture.origin, perform: { _ in
      XCTFail("Private widget request from a Lock Screen family")
      throw CancellationError()
    })
    for family: WidgetFamily in [.systemSmall, .accessoryInline, .accessoryRectangular, .accessoryCircular] {
      let entry = await loader.entry(for: family)
      XCTAssertNil(entry.data)
      XCTAssertNil(entry.grantID)
      XCTAssertNil(entry.ideaCover)
      XCTAssertTrue(entry.postCovers.isEmpty)
    }
  }

  func testFreshWidgetDoesNotPersistURLsAndExpiresEvenWhenNextRefreshIsDeferred() async throws {
    let h = fixture(), grant = h.grant()
    XCTAssertTrue(h.store.install(grant))
    let loader = WidgetLoader(store: h.store, deployment: Fixture.origin, perform: { req in
      XCTAssertEqual(req.url?.path, "/widget")
      XCTAssertNil(req.url?.query)
      XCTAssertTrue(req.value(forHTTPHeaderField: "Authorization") == "Bearer " + grant.token)
      return h.reply(req, json: Fixture.payload)
    }, image: { _, _ in Data([1, 2]) })
    let entry = await loader.entry(for: .systemLarge)
    XCTAssertEqual(entry.state, .ready)
    XCTAssertEqual(entry.ideaCover, Data([1, 2]))
    XCTAssertEqual(entry.postCovers.count, 1)
    XCTAssertNil(entry.data?.bestIdea?.cover)
    XCTAssertNil(entry.data?.lastPosts.first?.cover)
    XCTAssertEqual(entry.data?.newIdeas, 2)
    let timeline = WidgetPrivacy.timeline(entry)
    XCTAssertEqual(timeline.count, 2)
    XCTAssertNil(timeline.last?.data)
    let until = try XCTUnwrap(entry.validUntil)
    XCTAssertLessThanOrEqual(until, grant.expiresAt)
    XCTAssertNil(WidgetPrivacy.visible(entry, family: .systemLarge, store: h.store, deployment: Fixture.origin, now: until).data)
    XCTAssertNil(WidgetPrivacy.visible(entry, family: .systemSmall, store: h.store, deployment: Fixture.origin).data)
    let domain = try XCTUnwrap(h.defaults.persistentDomain(forName: h.name))
    XCTAssertEqual(domain.count, 1)
    h.store.clear()
    XCTAssertNil(WidgetPrivacy.visible(entry, family: .systemLarge, store: h.store, deployment: Fixture.origin).data)
    XCTAssertNil(WidgetPrivacy.cover("https://external.invalid/api/storage/a", deployment: Fixture.origin))
    XCTAssertNil(WidgetPrivacy.cover(Fixture.origin + "/share", deployment: Fixture.origin))
  }

  func testNoStaleCoverOrWidgetSurvivesSwitchOfflineOr401() async {
    let h = fixture()
    XCTAssertTrue(h.store.install(h.grant()))
    let stale = WidgetLoader(store: h.store, deployment: Fixture.origin, perform: { h.reply($0, json: Fixture.payload) },
                             image: { _, _ in _ = h.store.install(h.grant(h.other)); return Data([9]) })
    let entry = await stale.entry(for: .systemMedium)
    XCTAssertNil(entry.data)
    XCTAssertNil(entry.ideaCover)
    let disconnected = WidgetLoader(store: h.store, deployment: Fixture.origin, perform: { _ in throw URLError(.notConnectedToInternet) })
    let offline = await disconnected.entry(for: .systemMedium)
    XCTAssertEqual(offline.state, .unreachable)
    XCTAssertNil(offline.data)
    let revoked = WidgetLoader(store: h.store, deployment: Fixture.origin, perform: { h.reply($0, status: 401) }, reload: {})
    let rejected = await revoked.entry(for: .systemMedium)
    XCTAssertEqual(rejected.state, .signedOut)
    XCTAssertNil(h.store.stored())
  }
}
