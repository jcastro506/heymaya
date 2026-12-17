import ClerkKit
import ConvexMobile
import CryptoKit
import EventKit
import Foundation

/// Full EventKit access lets Maya move the sessions she wrote. Reading busy
/// intervals uses only the calendar selected for this signed-in account.
@MainActor
enum CalendarSync {
  private static let store = EKEventStore()
  /// Our events carry this in their URL, so busy times never count Maya's own sessions.
  private static let marker = "maya://session/"

  struct Plan: Decodable, Equatable {
    struct Write: Decodable, Equatable { let id: String; let title: String; let notes: String; let start: Double; let end: Double; let eventId: String? }
    struct Remove: Decodable, Equatable { let id: String; let eventId: String }
    let status: String?
    let write: [Write]
    let remove: [Remove]
  }

  struct Choice: Identifiable, Hashable {
    let id: String
    let title: String
    let account: String
  }

  struct Consent: Codable, Equatable {
    let owner: String
    let calendar: String
    let grant: String
    var revoking = false

    init(account: String, calendar: String) {
      self.owner = Self.key(account)
      self.calendar = calendar
      grant = UUID().uuidString
    }

    static func key(_ account: String) -> String {
      Data(SHA256.hash(data: Data(account.utf8))).base64EncodedString()
    }

    func matches(_ account: String?) -> Bool {
      guard let account, !account.isEmpty else { return false }
      return owner == Self.key(account)
    }

    func permits(_ account: String?, access: EKAuthorizationStatus) -> Bool {
      matches(account) && !revoking && access == .fullAccess
    }
  }

  private static var account: String? {
    guard !Fixtures.enabled, let session = Clerk.shared.session, session.status == .active else { return nil }
    return session.user?.id
  }

  private static let consentKey = "calendar.connection"
  private static var consent: Consent? {
    get {
      guard let data = UserDefaults.standard.data(forKey: consentKey) else { return nil }
      return try? JSONDecoder().decode(Consent.self, from: data)
    }
    set {
      if let newValue {
        UserDefaults.standard.set(try? JSONEncoder().encode(newValue), forKey: consentKey)
      } else {
        UserDefaults.standard.removeObject(forKey: consentKey)
      }
    }
  }

  static var authorization: EKAuthorizationStatus { EKEventStore.authorizationStatus(for: .event) }
  static var granted: Bool { consent?.permits(account, access: authorization) == true }
  static var chosenId: String? { granted ? consent?.calendar : nil }
  static var pendingDisconnect: Bool { consent?.matches(account) == true && consent?.revoking == true }

  static func forget() {
    consent = nil
    UserDefaults.standard.removeObject(forKey: "calendar.writeId")
    UserDefaults.standard.removeObject(forKey: memoryKey)
    store.reset()
  }

  static func accountChanged(to userID: String?) {
    if consent?.matches(userID) != true { forget() }
  }

  static func writable() -> [Choice] {
    guard authorization == .fullAccess, account != nil else { return [] }
    let def = store.defaultCalendarForNewEvents?.calendarIdentifier
    return store.calendars(for: .event)
      .filter(\.allowsContentModifications)
      .sorted { ($0.calendarIdentifier == def ? 0 : 1, $0.source.title, $0.title) < ($1.calendarIdentifier == def ? 0 : 1, $1.source.title, $1.title) }
      .map { Choice(id: $0.calendarIdentifier, title: $0.title, account: $0.source.title) }
  }

  static func target(in store: EKEventStore, id: String) -> EKCalendar? {
    guard let c = store.calendar(withIdentifier: id), c.allowsContentModifications else { return nil }
    return c
  }

  /// The OS permission only unlocks a local picker. No event is read or written yet.
  static func requestChoices() async -> [Choice] {
    guard let who = account else { return [] }
    if authorization != .fullAccess {
      guard (try? await store.requestFullAccessToEvents()) == true, who == account else { return [] }
    }
    return writable()
  }

  private struct Reply: Decodable { let ok: Bool }

  @discardableResult
  static func connect(_ calendar: String) async -> Bool {
    guard let who = account, authorization == .fullAccess, target(in: store, id: calendar) != nil else { return false }
    let connection = Consent(account: who, calendar: calendar)
    let session = Clerk.shared.session?.id
    let reply: Reply? = try? await convex.mutation("calendar/device:setStatus", with: [
      "status": "granted", "grant": connection.grant, "account": who
    ])
    guard reply?.ok == true, who == account, Clerk.shared.session?.id == session else { return false }
    let previous = consent
    if previous?.matches(who) != true { memory = [:] }
    consent = connection
    await sync()
    return granted && consent == connection
  }

  /// Stop locally even if offline. Retry the server revoke on the next foreground.
  @discardableResult
  static func disconnect() async -> Bool {
    guard var local = consent, let who = account, local.matches(who) else { return false }
    local.revoking = true
    consent = local
    memory = [:]
    let reply: Reply? = try? await convex.mutation("calendar/device:setStatus", with: [
      "status": "denied", "grant": local.grant, "account": who
    ])
    guard reply != nil, consent == local, local.matches(account) else { return false }
    // A newer grant may already have superseded this one. This device is off either way.
    forget()
    return true
  }

  private static var syncing: Set<String> = []

  static func sync() async {
    guard !Fixtures.enabled, let local = consent, local.matches(account) else { return }
    guard syncing.insert(local.grant).inserted else { return }
    defer { syncing.remove(local.grant) }
    guard local.permits(account, access: authorization), let target = target(in: store, id: local.calendar) else {
      await disconnect()
      return
    }
    let session = Clerk.shared.session?.id
    func current() -> Bool {
      local == consent && session == Clerk.shared.session?.id && local.permits(account, access: authorization)
    }
    guard let plan = await firstValue(grant: local.grant), current() else { return }
    guard plan.status == "granted" else { forget(); return }
    let result = apply(plan, in: store, into: target, memory: memory)
    let written: [ConvexEncodable?] = result.written.map { ["id": $0.id, "eventId": $0.eventId] as [String: ConvexEncodable?] }
    if !written.isEmpty || !result.removed.isEmpty {
      let reply: Reply? = try? await convex.mutation("calendar/device:synced", with: [
        "grant": local.grant, "written": written, "removed": result.removed.map { $0 as ConvexEncodable? }
      ])
      guard current(), reply?.ok == true else { return }
    }
    if !result.moved.isEmpty || !result.gone.isEmpty {
      let moved: [ConvexEncodable?] = result.moved.map { ["id": $0.id, "s": $0.start, "e": $0.end, "seen": $0.seen] as [String: ConvexEncodable?] }
      let reply: Reply? = try? await convex.mutation("calendar/device:changed", with: [
        "grant": local.grant, "moved": moved, "gone": result.gone.map { $0 as ConvexEncodable? }
      ])
      guard current(), reply?.ok == true else { return }
    }
    memory = result.memory
    let windows: [ConvexEncodable?] = busy(in: store, calendar: target).map { ["s": $0.s, "e": $0.e] as [String: ConvexEncodable?] }
    _ = try? await convex.mutation("calendar/device:busy", with: ["grant": local.grant, "windows": windows]) as Reply
  }

  /// What one session needs on this sync (2026-11-03). `last` is the time the app last wrote it: a different
  /// time on the phone means they moved it in Calendar; gone from the phone means they deleted it. Either
  /// counts only while the server still has what the app wrote; if she moved it since, the server wins.
  enum Change: Equatable { case write, moved(start: Double, end: Double), gone }

  static func change(server: (start: Double, end: Double), current: (start: Double, end: Double)?, last: (start: Double, end: Double)?) -> Change {
    guard let last else { return .write }
    let serverSame = abs(server.start - last.start) < 1_000 && abs(server.end - last.end) < 1_000
    guard let current else { return serverSame ? .gone : .write }
    let theyMoved = abs(current.start - last.start) >= 60_000 || abs(current.end - last.end) >= 60_000
    return theyMoved && serverSame ? .moved(start: current.start, end: current.end) : .write
  }

  static let maxGoneAtOnce = 2

  struct Result {
    var written: [(id: String, eventId: String)] = []
    var removed: [String] = []
    var moved: [(id: String, start: Double, end: Double, seen: Double)] = []
    var gone: [String] = []
    var memory: [String: [Double]] = [:]
  }

  /// The times the app last wrote, per session (ms). Lost memory only means a change isn't noticed once.
  private static let memoryKey = "calendar.written"
  static var memory: [String: [Double]] {
    get { (UserDefaults.standard.dictionary(forKey: memoryKey) as? [String: [Double]]) ?? [:] }
    set { UserDefaults.standard.set(newValue, forKey: memoryKey) }
  }

  /// Make the calendar match the plan: create or update each booked session, remove dropped ones, and notice
  /// the ones they moved or deleted. Returns what changed, for the server. Separate so it can be tested
  /// against a real event store.
  static func apply(_ plan: Plan, in store: EKEventStore, into calendar: EKCalendar? = nil, memory: [String: [Double]] = [:]) -> Result {
    var out = Result(memory: memory)
    guard plan.status == "granted", let target = calendar ?? store.defaultCalendarForNewEvents,
          target.allowsContentModifications else { return out }
    let ms = { (d: Date) in d.timeIntervalSince1970 * 1000 }
    // Each record must name its own exact marker. EventKit can recycle an id.
    // A stale or hostile event id must never modify a personal appointment.
    let sessionIDs = Set(plan.write.map(\.id) + plan.remove.map(\.id))
    var byMarker: [String: EKEvent] = [:]
    if !sessionIDs.isEmpty {
      let now = Date.now
      let window = store.predicateForEvents(withStart: now.addingTimeInterval(-86_400), end: now.addingTimeInterval(60 * 86_400), calendars: [target])
      for e in store.events(matching: window) {
        guard let u = e.url?.absoluteString, u.hasPrefix(marker) else { continue }
        let id = String(u.dropFirst(marker.count))
        if sessionIDs.contains(id) { byMarker[id] = e }
      }
    }
    func owned(_ id: String, _ eventId: String?) -> EKEvent? {
      if let eventId, let event = store.event(withIdentifier: eventId), event.url?.absoluteString == marker + id {
        return event
      }
      return byMarker[id]
    }
    func write(_ w: Plan.Write, over existing: EKEvent?) {
      let event = existing ?? EKEvent(eventStore: store)
      guard w.start.isFinite, w.end.isFinite, w.end > w.start else { return }
      if event.calendar?.calendarIdentifier != target.calendarIdentifier { event.calendar = target }
      event.title = w.title
      event.notes = w.notes
      event.startDate = Date(timeIntervalSince1970: w.start / 1000)
      event.endDate = Date(timeIntervalSince1970: w.end / 1000)
      event.url = URL(string: marker + w.id)
      do {
        try store.save(event, span: .thisEvent, commit: true)
        out.memory[w.id] = [w.start, w.end]
        // Moving to another calendar can give the event a new id; the server keeps whichever it has now.
        if let eid = event.eventIdentifier, existing == nil || w.eventId != eid { out.written.append((w.id, eid)) }
      } catch {
        // No acknowledgement until EventKit confirms a successful save.
        return
      }
    }
    var vanished: [Plan.Write] = []
    for w in plan.write {
      let existing = owned(w.id, w.eventId)
      let current = existing.map { (start: ms($0.startDate), end: ms($0.endDate)) }
      let last = memory[w.id].flatMap { $0.count == 2 ? (start: $0[0], end: $0[1]) : nil }
      switch change(server: (w.start, w.end), current: current, last: last) {
      case .gone where w.eventId != nil:
        vanished.append(w)
        continue
      case .moved(let s, let e):
        out.moved.append((w.id, s, e, w.start))
        out.memory[w.id] = [s, e]
        if let eid = existing?.eventIdentifier, eid != w.eventId { out.written.append((w.id, eid)) }
        continue
      default:
        write(w, over: existing)
      }
    }
    // One or two gone is them deleting a session. More at once is a calendar that went away (an account taken
    // off the phone): put them back rather than cancel their week and text about each one.
    if vanished.count <= maxGoneAtOnce {
      for w in vanished { out.gone.append(w.id); out.memory[w.id] = nil }
    } else {
      for w in vanished { write(w, over: nil) }
    }
    for r in plan.remove {
      if let event = owned(r.id, r.eventId) {
        do { try store.remove(event, span: .thisEvent, commit: true) } catch { continue }
      }
      out.removed.append(r.id)
      out.memory[r.id] = nil
    }
    return out
  }

  struct Busy: Encodable, Equatable {
    let s: Double
    let e: Double
  }

  /// Convert to intervals here so titles, other people's ids, locations and
  /// notes cannot reach the network. Merge overlaps and skip Maya's blocks.
  static func busy(in store: EKEventStore, calendar: EKCalendar, now: Date = .now) -> [Busy] {
    let until = now.addingTimeInterval(21 * 86_400)
    let predicate = store.predicateForEvents(withStart: now, end: until, calendars: [calendar])
    let busy = store.events(matching: predicate)
      .filter {
        !($0.url?.absoluteString.hasPrefix(marker) ?? false) && !$0.isAllDay &&
        $0.availability != .free && $0.status != .canceled && $0.endDate > now && $0.startDate < until
      }
      .sorted { $0.startDate < $1.startDate }
    var out: [Busy] = []
    let maximum = 14.0 * 3_600_000
    for event in busy {
      var start = max(now, event.startDate).timeIntervalSince1970 * 1000
      let end = min(until, event.endDate).timeIntervalSince1970 * 1000
      if let last = out.last, last.e >= start {
        if last.e >= end { continue }
        start = last.s
        out.removeLast()
      }
      while end > start && out.count < 150 {
        out.append(Busy(s: start, e: min(start + maximum, end)))
        start += maximum
      }
      if out.count == 150 { break }
    }
    return out
  }

  private static func firstValue(grant: String) async -> Plan? {
    let stream = convex.subscribe(to: "calendar/device:plan", with: ["grant": grant], yielding: Plan?.self).values
    do {
      for try await next in stream { return next }
    } catch { return nil }
    return nil
  }
}
