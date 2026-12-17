import ConvexMobile
import CoreLocation
import CryptoKit
import Foundation
import Observation
import UIKit

/// Nearby is optional for each Maya account. System authorization alone never turns it on.
/// Only a fresh city and region leave the phone. A different account cannot adopt an upload
/// or a pending withdrawal, including after a round trip back to the original login.
@MainActor
@Observable
final class Nearby {
  static let shared: Nearby = {
    let phone = NearbyPhone()
    let service = Nearby(client: .live(phone), defaults: .standard, deployment: Env.convexURL)
    phone.permissionLost = { [weak service] in service?.permissionLost() }
    return service
  }()

  enum Setting: Equatable { case off, thisPhone, anotherPhone, stopping }

  struct Status: Decodable, Sendable {
    let revision: String
    let enabled: Bool
    let canRefresh: Bool
  }

  struct Reply: Decodable, Sendable {
    let ok: Bool
    let replaced: Bool?
    let revision: String?
  }

  // The server clock owns rate limits. No city, coordinates, time, session ID or phone identifier at rest here.
  private struct Consent: Codable, Equatable {
    let revision: String
    var systemRevision: String?
    var revoking = false
  }

  private struct Ticket: Equatable {
    let session: ShareSession
    let boundary: UUID
  }

  private let client: Client
  private let defaults: UserDefaults
  private let deployment: String
  private var boundary = UUID()
  private var asking: Ticket?
  private var locating: Ticket?
  private var revoking: Ticket?
  private var remote: Status?
  private(set) var setting: Setting = .off

  init(client: Client, defaults: UserDefaults, deployment: String) {
    self.client = client
    self.defaults = defaults
    self.deployment = deployment
    defaults.removeObject(forKey: "nearby.sentAt")
  }

  private var current: Ticket? {
    client.session().map { Ticket(session: $0, boundary: boundary) }
  }

  private func key(_ t: Ticket) -> String {
    let bytes = Data((deployment + "\n" + t.session.owner).utf8)
    return "nearby.v2." + Data(SHA256.hash(data: bytes)).base64EncodedString()
  }

  private static let systemKey = "nearby.permissionEpoch"
  private var systemRevision: String? { defaults.string(forKey: Self.systemKey) }

  private func consent(_ t: Ticket) -> Consent? {
    guard let data = defaults.data(forKey: key(t)),
          var saved = try? JSONDecoder().decode(Consent.self, from: data),
          UUID(uuidString: saved.revision) != nil else { return nil }
    if saved.systemRevision != systemRevision { saved.revoking = true }
    return saved
  }

  private func save(_ choice: Consent?, for t: Ticket) {
    guard t == current else { return }
    if let choice, let encoded = try? JSONEncoder().encode(choice) {
      defaults.set(encoded, forKey: key(t))
    } else {
      defaults.removeObject(forKey: key(t))
    }
    display(t)
  }

  private func display(_ t: Ticket) {
    guard t == current else { return }
    if let choice = consent(t) {
      setting = choice.revoking ? .stopping : .thisPhone
    } else {
      setting = remote?.enabled == true ? .anotherPhone : .off
    }
  }

  /// Invalidate both system callbacks and asynchronous results before exposing another account.
  func accountDidChange() {
    boundary = UUID()
    remote = nil
    asking = nil
    locating = nil
    revoking = nil
    setting = .off
    client.cancel()
  }

  private func permits(_ t: Ticket, _ choice: Consent) -> Bool {
    !Task.isCancelled && t == current && !choice.revoking && consent(t) == choice
      && client.authorized() && client.active()
  }

  /// The status query never returns a location. Fetching it cannot opt this phone in.
  func inspect() async {
    guard let t = current else { return }
    display(t)
    let previous = consent(t)
    if let previous, previous.revoking || !client.authorized() {
      _ = await withdraw(t, previous)
      return
    }
    guard let status = await client.status(t.session.owner), t == current, previous == consent(t) else { return }
    remote = status
    if let previous, !status.enabled || status.revision != previous.revision {
      save(nil, for: t)
    } else {
      display(t)
    }
  }

  /// Only the explicit tap on this account may obtain a grant, including on an already authorized iPhone.
  func ask(for session: ShareSession?) async -> Bool {
    guard let t = current, t.session == session, asking == nil, client.active(), consent(t)?.revoking != true else { return false }
    asking = t
    defer { if asking == t { asking = nil } }
    guard let status = await client.status(t.session.owner), t == current, client.active(), !Task.isCancelled else { return false }
    guard await client.requestAuthorization(), t == current, client.authorized(), !Task.isCancelled else { return false }
    let reply = await client.enable(t.session.owner, status.revision)
    guard t == current, reply?.ok == true, let revision = reply?.revision, UUID(uuidString: revision) != nil else { return false }
    remote = nil
    let choice = Consent(revision: revision, systemRevision: systemRevision)
    save(choice, for: t)
    if !client.authorized() || Task.isCancelled {
      _ = await withdraw(t, choice)
      return false
    }
    return current == t && consent(t) == choice && client.authorized()
  }

  /// Disable local sharing *before* waiting for the network. Retry only for this account on a later foreground.
  func stop(for session: ShareSession?) async -> Bool {
    guard let t = current, t.session == session else { return false }
    if let choice = consent(t) { return await withdraw(t, choice) }
    guard let remote, remote.enabled else { return false }
    return await withdraw(t, Consent(revision: remote.revision))
  }

  /// An iOS revocation applies to the whole installation, including signed-out accounts.
  /// Invalidate dormant grants without reading their preferences or transmitting another owner’s request.
  func permissionLost() {
    guard !client.authorized() else { return }
    defaults.set(UUID().uuidString, forKey: Self.systemKey)
    guard let t = current, var choice = consent(t) else { return }
    choice.revoking = true
    save(choice, for: t)
    client.cancel()
    Task { [weak self] in _ = await self?.withdraw(t, choice) }
  }

  private func withdraw(_ t: Ticket, _ previous: Consent) async -> Bool {
    guard t == current, revoking != t else { return false }
    if let existing = consent(t), existing.revision != previous.revision { return false }
    var pending = previous
    pending.revoking = true
    save(pending, for: t)
    client.cancel()
    revoking = t
    defer { if revoking == t { revoking = nil } }
    guard let reply = await client.clear(t.session.owner, pending.revision),
          t == current, consent(t) == pending, reply.ok || reply.replaced == true else { return false }
    remote = nil
    save(nil, for: t)
    if reply.replaced == true { await inspect() }
    return reply.ok
  }

  /// One request at a time. Recheck the exact session and revision around each permission,
  /// geocoder and network boundary. Foregrounding a different account does no location work.
  func refresh() async {
    guard let t = current, let choice = consent(t) else { return }
    display(t)
    if choice.revoking || !client.authorized() {
      _ = await withdraw(t, choice)
      return
    }
    guard locating == nil, permits(t, choice) else { return }
    locating = t
    defer {
      if locating == t { locating = nil }
      if t == current, !client.authorized(), consent(t) == choice { permissionLost() }
    }
    let owner = t.session.owner
    guard let status = await client.status(owner), permits(t, choice) else { return }
    remote = status
    guard status.enabled, status.revision == choice.revision else {
      save(nil, for: t)
      return
    }
    guard status.canRefresh, let location = await client.locate(), permits(t, choice),
          Self.fresh(location), let place = await client.city(location), permits(t, choice),
          Self.fresh(location) else { return }
    let reply = await client.share(owner, choice.revision, place, location.timestamp.timeIntervalSince1970 * 1_000) { [weak self] in
      self?.permits(t, choice) == true
    }
    guard permits(t, choice) else { return }
    if reply?.replaced == true {
      remote = nil
      save(nil, for: t)
      await inspect()
    }
  }

  /// Validate before transport too. Do not send a fallback address or numeric locality to be filtered remotely.
  static func cityName(_ name: String?, region: String?) -> String? {
    guard let name, let region else { return nil }
    let parts = [name, region].map { $0.trimmingCharacters(in: .whitespaces).precomposedStringWithCanonicalMapping }
    guard parts.allSatisfy({
      !$0.isEmpty && $0.range(of: #"^\p{L}[\p{L}\p{M} .’'()-]*\z"#, options: .regularExpression) != nil
        && $0.range(of: #"(?i)\b(street|road|avenue|lane|boulevard|drive|apartment|suite|highway|postcode|zip|gps|latitude|longitude)$"#, options: .regularExpression) == nil
    }) else { return nil }
    let label = parts.joined(separator: ", ")
    return label.utf16.count <= 60 ? label : nil
  }

  static func fresh(_ location: CLLocation, now: Date = Date()) -> Bool {
    location.horizontalAccuracy >= 0 && abs(location.timestamp.timeIntervalSince(now)) <= 5 * 60
  }
}

extension Nearby {
  /// A deterministic seam for the authorization, geocoder and account-switch tests.
  @MainActor
  struct Client {
    let session: () -> ShareSession?
    let active: () -> Bool
    let authorized: () -> Bool
    let requestAuthorization: () async -> Bool
    let locate: () async -> CLLocation?
    let city: (CLLocation) async -> String?
    let cancel: () -> Void
    let status: (String) async -> Status?
    let enable: (String, String) async -> Reply?
    let clear: (String, String) async -> Reply?
    let share: (String, String, String, Double, @escaping @MainActor () -> Bool) async -> Reply?

    fileprivate static func live(_ phone: NearbyPhone) -> Self {
      Self(
        session: { Fixtures.enabled ? nil : MayaAuthProvider.confirmedSession },
        active: { UIApplication.shared.applicationState == .active },
        authorized: { phone.allowed },
        requestAuthorization: { await phone.requestPermission() },
        locate: { await phone.locate() },
        city: { await phone.city($0) },
        cancel: { phone.cancel() },
        status: { owner in
          await bounded {
            let stream = convex.subscribe(to: "scout/local:nearbyStatus", with: ["owner": owner], yielding: Status?.self).values
            do { for try await next in stream { return next } } catch { return nil }
            return nil
          }
        },
        enable: { owner, revision in
          await bounded { try? await convex.mutation("scout/local:enableNearby", with: ["owner": owner, "revision": revision]) as Reply }
        },
        clear: { owner, revision in
          await bounded { try? await convex.mutation("scout/local:clearWhereNow", with: ["owner": owner, "revision": revision]) as Reply }
        },
        share: { owner, revision, place, measuredAt, allowed in
          await bounded {
            guard allowed() else { return nil }
            return try? await convex.mutation("scout/local:setWhereNow", with: [
              "owner": owner, "revision": revision, "place": place, "measuredAt": measuredAt
            ]) as Reply
          }
        }
      )
    }
  }
}

/// Convex can keep a mutation queued while offline. Bound the wait in the UI.
/// Server revisions and the age of a reading protect against a late remote completion.
@MainActor
private func bounded<T: Sendable>(_ work: @escaping @MainActor () async -> T?) async -> T? {
  let (stream, continuation) = AsyncStream<T>.makeStream()
  let request = Task {
    if !Task.isCancelled, let value = await work() { continuation.yield(value) }
    continuation.finish()
  }
  let timeout = Task {
    try? await Task.sleep(for: .seconds(12))
    continuation.finish()
  }
  defer { request.cancel(); timeout.cancel() }
  for await result in stream { return result }
  return nil
}

/// A fresh CLLocationManager per one-shot request prevents a late callback from satisfying
/// a newer login's continuation. No continuous or background location updates.
@MainActor
private final class NearbyPhone: NSObject, CLLocationManagerDelegate {
  let observer = CLLocationManager()
  var permissionLost: (() -> Void)?
  private var manager: CLLocationManager?
  private var timer: Task<Void, Never>?
  private var asking: CheckedContinuation<Bool, Never>?
  private var finding: CheckedContinuation<CLLocation?, Never>?
  private var geocoder: CLGeocoder?

  override init() {
    super.init()
    observer.delegate = self
  }

  var allowed: Bool {
    [.authorizedWhenInUse, .authorizedAlways].contains(observer.authorizationStatus)
  }

  func requestPermission() async -> Bool {
    guard observer.authorizationStatus == .notDetermined else { return allowed }
    cancel()
    return await withCheckedContinuation { continuation in
      asking = continuation
      start(seconds: 90).requestWhenInUseAuthorization()
    }
  }

  func locate() async -> CLLocation? {
    guard allowed else { return nil }
    cancel()
    return await withCheckedContinuation { continuation in
      finding = continuation
      start(seconds: 20).requestLocation()
    }
  }

  private func start(seconds: Int) -> CLLocationManager {
    let fresh = CLLocationManager()
    fresh.desiredAccuracy = kCLLocationAccuracyThreeKilometers
    manager = fresh
    fresh.delegate = self
    timer = Task { [weak self, weak fresh] in
      try? await Task.sleep(for: .seconds(seconds))
      guard !Task.isCancelled, let self, self.manager === fresh else { return }
      self.cancel()
    }
    return fresh
  }

  func cancel() {
    timer?.cancel()
    timer = nil
    manager?.delegate = nil
    manager?.stopUpdatingLocation()
    manager = nil
    geocoder?.cancelGeocode()
    geocoder = nil
    asking?.resume(returning: false)
    asking = nil
    finding?.resume(returning: nil)
    finding = nil
  }

  /// A locality plus a broad region. Skip missing fields instead of falling back to a neighborhood or street.
  func city(_ location: CLLocation) async -> String? {
    let current = CLGeocoder()
    geocoder = current
    defer {
      current.cancelGeocode()
      if geocoder === current { geocoder = nil }
    }
    return await bounded {
      guard self.geocoder === current, self.allowed,
            let place = try? await current.reverseGeocodeLocation(location).first else { return nil }
      let region = place.isoCountryCode == "US" ? place.administrativeArea : place.country
      return Nearby.cityName(place.locality, region: region)
    }
  }

  nonisolated func locationManagerDidChangeAuthorization(_ source: CLLocationManager) {
    Task { @MainActor in
      if source === self.observer, !self.allowed { self.permissionLost?() }
      guard source === self.manager, source.authorizationStatus != .notDetermined else { return }
      if let asking = self.asking {
        self.asking = nil
        asking.resume(returning: self.allowed)
        self.cancel()
      } else if !self.allowed {
        self.cancel()
      }
    }
  }

  nonisolated func locationManager(_ source: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
    let last = locations.last
    Task { @MainActor in
      guard source === self.manager else { return }
      self.finding?.resume(returning: self.allowed ? last : nil)
      self.finding = nil
      self.cancel()
    }
  }

  nonisolated func locationManager(_ source: CLLocationManager, didFailWithError error: Error) {
    Task { @MainActor in
      if source === self.manager { self.cancel() }
    }
  }
}
