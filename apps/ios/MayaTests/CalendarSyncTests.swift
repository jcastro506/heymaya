import EventKit
import XCTest
@testable import Maya

/// A physical iPhone and a synced calendar are never test destinations.
@MainActor
private func simulatorStore() throws -> EKEventStore {
  #if targetEnvironment(simulator)
  try XCTSkipUnless(EKEventStore.authorizationStatus(for: .event) == .fullAccess,
                    "Grant calendar access on the dedicated test simulator.")
  return EKEventStore()
  #else
  throw XCTSkip("EventKit fixtures run only in the iOS Simulator.")
  #endif
}

@MainActor
private func temporaryCalendar(in store: EKEventStore) throws -> EKCalendar {
  guard let local = store.sources.first(where: { $0.sourceType == .local }) else {
    throw XCTSkip("The simulator needs an on-device calendar source.")
  }
  let calendar = EKCalendar(for: .event, eventStore: store)
  calendar.title = "Maya test \(UUID().uuidString)"
  calendar.source = local
  try store.saveCalendar(calendar, commit: true)
  return calendar
}

/// The iPhone calendar, against a real event store (calendar access granted to the test simulator with
/// `xcrun simctl privacy <device> grant calendar ai.heymaya.maya`; skipped where it isn't).
@MainActor
final class CalendarSyncTests: XCTestCase {
  func testCreatesUpdatesAndRemovesTheirSessions() throws {
    let store = try simulatorStore()
    let calendar = try temporaryCalendar(in: store)
    defer { try? store.removeCalendar(calendar, commit: true) }
    let start = Date.now.addingTimeInterval(86_400).timeIntervalSince1970 * 1000
    let first = CalendarSync.Plan(status: "granted", write: [.init(id: "blk1", title: "film: night pan", notes: "hook: …", start: start, end: start + 3_600_000, eventId: nil)], remove: [])
    let made = CalendarSync.apply(first, in: store, into: calendar)
    XCTAssertEqual(made.written.count, 1)
    let eventId = try XCTUnwrap(made.written.first?.eventId)
    let event = try XCTUnwrap(store.event(withIdentifier: eventId))
    XCTAssertEqual(event.title, "film: night pan")
    XCTAssertEqual(event.url?.absoluteString, "maya://session/blk1", "marked as hers, so busy times skip it")

    // Moved an hour later on the server: the same event moves; nothing new is created.
    let moved = CalendarSync.Plan(status: "granted", write: [.init(id: "blk1", title: "film: night pan", notes: "hook: …", start: start + 3_600_000, end: start + 7_200_000, eventId: eventId)], remove: [])
    XCTAssertTrue(CalendarSync.apply(moved, in: store, into: calendar).written.isEmpty)
    XCTAssertEqual(store.event(withIdentifier: eventId)?.startDate.timeIntervalSince1970 ?? 0, (start + 3_600_000) / 1000, accuracy: 1)

    // Dropped: it comes off their calendar.
    let dropped = CalendarSync.Plan(status: "granted", write: [], remove: [.init(id: "blk1", eventId: eventId)])
    XCTAssertEqual(CalendarSync.apply(dropped, in: store, into: calendar).removed, ["blk1"])
    XCTAssertNil(store.event(withIdentifier: eventId))
  }

  /// The calendar they picked (often a Google one on the phone, not the iCloud default) gets the sessions,
  /// and a new pick moves the ones already there.
  func testSessionsGoOnTheCalendarTheyPicked() throws {
    let store = try simulatorStore()
    let calendar = try temporaryCalendar(in: store)
    defer { try? store.removeCalendar(calendar, commit: true) }
    let picked = try temporaryCalendar(in: store)
    defer { try? store.removeCalendar(picked, commit: true) }

    let start = Date.now.addingTimeInterval(2 * 86_400).timeIntervalSince1970 * 1000
    let plan = CalendarSync.Plan(status: "granted", write: [.init(id: "blk2", title: "film: x", notes: "", start: start, end: start + 3_600_000, eventId: nil)], remove: [])
    let made = CalendarSync.apply(plan, in: store, into: picked)
    let eventId = try XCTUnwrap(made.written.first?.eventId)
    XCTAssertEqual(store.event(withIdentifier: eventId)?.calendar.calendarIdentifier, picked.calendarIdentifier)

    let back = CalendarSync.Plan(status: "granted", write: [.init(id: "blk2", title: "film: x", notes: "", start: start, end: start + 3_600_000, eventId: eventId)], remove: [])
    let moved = CalendarSync.apply(back, in: store, into: calendar)
    let now = moved.written.first?.eventId ?? eventId
    XCTAssertEqual(store.event(withIdentifier: now)?.calendar.calendarIdentifier, calendar.calendarIdentifier)
    _ = CalendarSync.apply(.init(status: "granted", write: [], remove: [.init(id: "blk2", eventId: now)]), in: store, into: calendar)
  }

  // MARK: - They moved or deleted a session in Calendar (2026-11-03)

  func testWhatEachSessionNeeds() {
    let s = 1_800_000_000_000.0, h = 3_600_000.0
    // Never written by us (or memory lost): the server's times.
    XCTAssertEqual(CalendarSync.change(server: (s, s + h), current: (s + 2 * h, s + 3 * h), last: nil), .write)
    // Untouched: write (a no-op).
    XCTAssertEqual(CalendarSync.change(server: (s, s + h), current: (s, s + h), last: (s, s + h)), .write)
    // They dragged it two hours later: report it.
    XCTAssertEqual(CalendarSync.change(server: (s, s + h), current: (s + 2 * h, s + 3 * h), last: (s, s + h)), .moved(start: s + 2 * h, end: s + 3 * h))
    // They stretched it (end only): still theirs.
    XCTAssertEqual(CalendarSync.change(server: (s, s + h), current: (s, s + 2 * h), last: (s, s + h)), .moved(start: s, end: s + 2 * h))
    // Under a minute of drift is not a move.
    XCTAssertEqual(CalendarSync.change(server: (s, s + h), current: (s + 30_000, s + h + 30_000), last: (s, s + h)), .write)
    // She moved it by text since the app wrote it: the server wins, whatever the phone shows.
    XCTAssertEqual(CalendarSync.change(server: (s + 5 * h, s + 6 * h), current: (s + 2 * h, s + 3 * h), last: (s, s + h)), .write)
    // Gone from the phone: deleted, unless she moved it since (then it's written fresh).
    XCTAssertEqual(CalendarSync.change(server: (s, s + h), current: nil, last: (s, s + h)), .gone)
    XCTAssertEqual(CalendarSync.change(server: (s + 5 * h, s + 6 * h), current: nil, last: (s, s + h)), .write)
  }

  func testADragInCalendarIsReportedNotUndone() throws {
    let store = try simulatorStore()
    let calendar = try temporaryCalendar(in: store)
    defer { try? store.removeCalendar(calendar, commit: true) }
    // Whole seconds, like real sessions: Calendar keeps times to the second.
    let start = Date.now.addingTimeInterval(86_400).timeIntervalSince1970.rounded() * 1000
    let w = { (eventId: String?, s: Double) in CalendarSync.Plan.Write(id: "blk-mv", title: "film: x", notes: "", start: s, end: s + 3_600_000, eventId: eventId) }
    let first = CalendarSync.apply(.init(status: "granted", write: [w(nil, start)], remove: []), in: store, into: calendar)
    let eventId = try XCTUnwrap(first.written.first?.eventId)
    XCTAssertEqual(first.memory["blk-mv"], [start, start + 3_600_000])
    defer { _ = CalendarSync.apply(.init(status: "granted", write: [], remove: [.init(id: "blk-mv", eventId: eventId)]), in: store, into: calendar) }

    // They drag it two hours later in Calendar.
    let event = try XCTUnwrap(store.event(withIdentifier: eventId))
    event.startDate = event.startDate.addingTimeInterval(7_200)
    event.endDate = event.endDate.addingTimeInterval(7_200)
    try store.save(event, span: .thisEvent, commit: true)

    let next = CalendarSync.apply(.init(status: "granted", write: [w(eventId, start)], remove: []), in: store, into: calendar, memory: first.memory)
    XCTAssertEqual(next.moved.count, 1)
    XCTAssertEqual(next.moved[0].start, start + 7_200_000, accuracy: 1)
    XCTAssertEqual(next.moved[0].seen, start)
    XCTAssertEqual(store.event(withIdentifier: eventId)?.startDate.timeIntervalSince1970 ?? 0, (start + 7_200_000) / 1000, accuracy: 1, "their drag stays")

    // The server took it; the next plan carries the new time and nothing is reported again.
    let after = CalendarSync.apply(.init(status: "granted", write: [w(eventId, start + 7_200_000)], remove: []), in: store, into: calendar, memory: next.memory)
    XCTAssertTrue(after.moved.isEmpty)
    XCTAssertTrue(after.gone.isEmpty)
  }

  func testADeleteInCalendarIsReportedOnce() throws {
    let store = try simulatorStore()
    let calendar = try temporaryCalendar(in: store)
    defer { try? store.removeCalendar(calendar, commit: true) }
    let start = Date.now.addingTimeInterval(2 * 86_400).timeIntervalSince1970 * 1000
    let w = CalendarSync.Plan.Write(id: "blk-del", title: "film: y", notes: "", start: start, end: start + 3_600_000, eventId: nil)
    let first = CalendarSync.apply(.init(status: "granted", write: [w], remove: []), in: store, into: calendar)
    let eventId = try XCTUnwrap(first.written.first?.eventId)
    try store.remove(try XCTUnwrap(store.event(withIdentifier: eventId)), span: .thisEvent, commit: true)

    let again = CalendarSync.Plan.Write(id: "blk-del", title: "film: y", notes: "", start: start, end: start + 3_600_000, eventId: eventId)
    let next = CalendarSync.apply(.init(status: "granted", write: [again], remove: []), in: store, into: calendar, memory: first.memory)
    XCTAssertEqual(next.gone, ["blk-del"])
    XCTAssertTrue(next.written.isEmpty, "not put back")
    XCTAssertNil(next.memory["blk-del"])
  }

  func testACalendarThatWentAwayIsPutBackNotCancelled() throws {
    let store = try simulatorStore()
    let calendar = try temporaryCalendar(in: store)
    defer { try? store.removeCalendar(calendar, commit: true) }
    let start = Date.now.addingTimeInterval(3 * 86_400).timeIntervalSince1970 * 1000
    let ids = ["lost1", "lost2", "lost3"]
    let writes = ids.enumerated().map { CalendarSync.Plan.Write(id: $1, title: "film: \($1)", notes: "", start: start + Double($0) * 7_200_000, end: start + Double($0) * 7_200_000 + 3_600_000, eventId: nil) }
    let first = CalendarSync.apply(.init(status: "granted", write: writes, remove: []), in: store, into: calendar)
    XCTAssertEqual(first.written.count, 3)
    for (_, eid) in first.written { try store.remove(try XCTUnwrap(store.event(withIdentifier: eid)), span: .thisEvent, commit: true) }

    let again = writes.map { w in CalendarSync.Plan.Write(id: w.id, title: w.title, notes: "", start: w.start, end: w.end, eventId: first.written.first { $0.id == w.id }?.eventId) }
    let next = CalendarSync.apply(.init(status: "granted", write: again, remove: []), in: store, into: calendar, memory: first.memory)
    XCTAssertTrue(next.gone.isEmpty, "three at once is a lost calendar, not three deletes")
    XCTAssertEqual(next.written.count, 3, "put back")
    _ = CalendarSync.apply(.init(status: "granted", write: [], remove: next.written.map { .init(id: $0.id, eventId: $0.eventId) }), in: store, into: calendar)
  }

  func testTheCalendarLinkOpensTodayAndAsks() {
    XCTAssertEqual(Route.parse(URL(string: "https://hey-maya.ai/app/calendar")!), .calendar)
    XCTAssertEqual(Route.parse(URL(string: "https://staging.hey-maya.ai/app/calendar")!), .calendar)
    XCTAssertEqual(Route.parse(URL(string: "maya://app/calendar")!), .calendar)
  }
}

@MainActor
final class CalendarPrivacyTests: XCTestCase {
  func testConsentBelongsToOneAccountAndOneExplicitGrant() {
    var first = CalendarSync.Consent(account: "creator-one", calendar: "iPhone")
    XCTAssertTrue(first.permits("creator-one", access: .fullAccess))
    XCTAssertFalse(first.permits("creator-two", access: .fullAccess))
    XCTAssertFalse(first.permits(nil, access: .fullAccess))
    XCTAssertFalse(first.permits("creator-one", access: .denied))
    XCTAssertFalse(first.permits("creator-one", access: .writeOnly))
    XCTAssertFalse(first.permits("creator-one", access: .restricted))
    XCTAssertFalse(first.permits("creator-one", access: .notDetermined))
    XCTAssertNotEqual(first.owner, "creator-one")
    XCTAssertNotEqual(first.grant, CalendarSync.Consent(account: "creator-one", calendar: "iPhone").grant)
    first.revoking = true
    XCTAssertFalse(first.permits("creator-one", access: .fullAccess))
  }

  func testOnlySelectedBusyWindowsLeaveThePhone() throws {
    let store = try simulatorStore()
    let selected = try temporaryCalendar(in: store)
    defer { try? store.removeCalendar(selected, commit: true) }
    let other = try temporaryCalendar(in: store)
    defer { try? store.removeCalendar(other, commit: true) }
    XCTAssertNil(CalendarSync.target(in: store, id: "missing"))
    let now = Date(timeIntervalSince1970: Date.now.timeIntervalSince1970.rounded())
    func add(_ c: EKCalendar, _ seconds: Double, _ length: Double = 3_600, marker: Bool = false) throws {
      let event = EKEvent(eventStore: store)
      event.title = "A very private event"
      event.location = "Home"
      event.notes = "Do not send"
      event.calendar = c
      event.startDate = now.addingTimeInterval(seconds)
      event.endDate = event.startDate.addingTimeInterval(length)
      if marker { event.url = URL(string: "maya://session/fixture") }
      try store.save(event, span: .thisEvent, commit: true)
    }
    try add(selected, 3_600)
    try add(selected, 5_400)
    try add(selected, 18_000, marker: true)
    try add(other, 28_800)
    try add(selected, 22 * 86_400)
    let windows = CalendarSync.busy(in: store, calendar: selected, now: now)
    XCTAssertEqual(windows, [.init(s: (now.timeIntervalSince1970 + 3_600) * 1000, e: (now.timeIntervalSince1970 + 9_000) * 1000)])
    let objects = try XCTUnwrap(JSONSerialization.jsonObject(with: JSONEncoder().encode(windows)) as? [[String: Any]])
    XCTAssertEqual(objects.map { $0.keys.sorted() }, [["e", "s"]])
  }

  func testPrivateEventIsNeverEditedOrRemovedEvenWithItsExactID() throws {
    let store = try simulatorStore()
    let calendar = try temporaryCalendar(in: store)
    defer { try? store.removeCalendar(calendar, commit: true) }
    let start = Date.now.addingTimeInterval(86_400)
    let event = EKEvent(eventStore: store)
    event.title = "Private"
    event.startDate = start
    event.endDate = start.addingTimeInterval(3_600)
    event.calendar = calendar
    try store.save(event, span: .thisEvent, commit: true)
    let id = try XCTUnwrap(event.eventIdentifier)
    defer { if let e = store.event(withIdentifier: id) { try? store.remove(e, span: .thisEvent, commit: true) } }
    let key = UUID().uuidString
    let write = CalendarSync.Plan.Write(id: key, title: "Film", notes: "", start: start.timeIntervalSince1970 * 1000, end: event.endDate.timeIntervalSince1970 * 1000, eventId: id)
    let remove = CalendarSync.Plan.Remove(id: key, eventId: id)
    let denied = CalendarSync.apply(.init(status: "denied", write: [write], remove: [remove]), in: store, into: calendar)
    XCTAssertTrue(denied.written.isEmpty && denied.removed.isEmpty)
    let mine = CalendarSync.apply(.init(status: "granted", write: [write], remove: []), in: store, into: calendar)
    let markerID = try XCTUnwrap(mine.written.first?.eventId)
    XCTAssertNotEqual(id, markerID)
    XCTAssertEqual(store.event(withIdentifier: id)?.title, "Private")
    let result = CalendarSync.apply(.init(status: "granted", write: [], remove: [remove]), in: store, into: calendar)
    XCTAssertEqual(result.removed, [key])
    XCTAssertNil(store.event(withIdentifier: markerID))
    XCTAssertEqual(store.event(withIdentifier: id)?.title, "Private")
  }
}
