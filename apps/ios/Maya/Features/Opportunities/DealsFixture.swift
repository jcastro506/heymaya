#if DEBUG
import Foundation
import Observation

/// Launch with -MayaFixtures -MayaDeals start. No captured creator data,
/// provider calls, timers or persistence. A relaunch resets the exercise.
enum DealsFixture: String, CaseIterable {
  case start, matches, expired, unavailable, offline, paused, saved, followup

  static let practiceKit = KitInfo(
    link: nil, photo: nil, photoSource: "none", photoWeak: nil,
    oneLine: .init(text: "Small campsite upgrades for weekends outdoors.", approved: true),
    showAudience: false, services: ["Product videos"],
    platforms: [.init(platform: "tiktok", followers: 164, typicalViews: 820, engagement: nil,
                      growth30d: nil, hasAudience: true, best: 1)], brandLinks: [],
    owner: "practice-deals", handle: "practice.camps", verified: true, canRevoke: false,
    contactEmail: "studio@practice.example.invalid", region: nil, lane: "Camping & outdoors",
    styles: ["Gear tests"], brandWork: [],
    samples: [.init(caption: "How to pitch a tent in fading light", url: "https://video.example.invalid/one", views: 1260)]
  )

  static var selected: Self? {
    let args = ProcessInfo.processInfo.arguments
    guard Fixtures.enabled, let i = args.firstIndex(of: "-MayaDeals") else { return nil }
    return i + 1 < args.count ? Self(rawValue: args[i + 1]) ?? .start : .start
  }

  func decode<T: Decodable>(_ query: String, as type: T.Type, now: Date = .now) -> T? {
    guard query == "ui:opportunities" else {
      return VideoFixture.planned.decode(query, as: type, now: now, library: false)
    }
    return Opportunities(unlocked: true, tier: "pilot", unlockTier: "pilot", unlockPriceUsd: 0,
      teaser: .init(paidPostsInLane: 0, accountsPaid: 0, days: 0), opportunities: [],
      pilot: DealsPracticeState(self, now: now).snapshot) as? T
  }
}

@MainActor @Observable
final class DealsPractice {
  static let shared = DealsFixture.selected.map { DealsPractice(scene: $0) }
  var state: DealsPracticeState
  private init(scene: DealsFixture) { state = DealsPracticeState(scene) }
}

/// Minimal in-memory stand-in for partnerships/opportunities:update. The app
/// renders real PilotDeals views and receives the same narrow operation shape.
/// No URL, original email, edited subject or body ever enters this reducer.
struct DealsPracticeState {
  private struct Progress {
    var saved = false
    var skipped: String?
    var drafted = false
    var sentAt: Double?
    var repliedAt: Double?
    var outcome: String?

    var status: String {
      if let skipped { return skipped }
      if let outcome { return outcome }
      if repliedAt != nil { return "replied" }
      if sentAt != nil { return "sent" }
      if drafted { return "draft" }
      return saved ? "saved" : "new"
    }
  }

  let owner = "practice-deals"
  private let scene: DealsFixture
  private let topics: [PilotDeals.Topic] = [
    .init(key: "outdoors", title: "Camping & outdoors"), .init(key: "video", title: "Product videos")
  ]
  private var items: [String: Progress] = [:]
  private var topic = "outdoors"
  private var studio = "none"
  private var feesOnly = false
  private var revision: Double = 0
  private var dueAt: Double?
  private var checkedAt: Double?
  private var unavailable = false
  private let day = 86_400_000.0

  init(_ scene: DealsFixture, now: Date = .now) {
    self.scene = scene
    guard scene != .start && scene != .paused else { return }
    let ms = now.timeIntervalSince1970 * 1_000
    revision = 1
    checkedAt = ms - (scene == .expired ? day + 1 : 60_000)
    unavailable = scene == .unavailable
    if scene == .saved { items["pine"] = Progress(saved: true) }
    if scene == .followup { items["pine"] = Progress(drafted: true, sentAt: ms - day * 3) }
  }

  var snapshot: PilotDeals {
    var cards: [PilotDeals.Match] = []
    var history: [PilotDeals.History] = []
    for key in ["pine", "brook"] {
      let row = items[key] ?? Progress()
      let pine = key == "pine"
      let brand = pine ? "Pine & Lantern" : "Brook Studio"
      let route = pine ? "inquiry" : "application"
      let kind = pine ? "Cold inquiry" : "Paid production"
      if let checkedAt, !unavailable, row.skipped == nil, row.sentAt == nil,
        !pine || (topic == "outdoors" && !feesOnly) {
        cards.append(.init(key: key, brand: brand, route: route, kind: kind, state: row.status, saved: row.saved,
          fit: pine ? "You picked camping. Show how to pitch a tent before the light goes."
            : "They review samples, so you can start without a following.",
          verified: pine ? "The brand lists a contact for creator pitches."
            : "The application asks for two examples and your rate.",
          missing: pine ? "There’s no confirmed budget or brief." : "Availability and timing are unclear.",
          next: pine ? "Ask if they’re commissioning paid videos." : "Check the terms before applying.",
          source: pine ? "pine.example.invalid" : "brook.example.invalid",
          checkedAt: checkedAt, expiresAt: checkedAt + day, valid: true))
      } else if row.status != "new" {
        history.append(.init(key: key, brand: brand, kind: kind, route: route, state: row.status,
          saved: row.saved, reported: row.sentAt != nil, sentAt: row.sentAt, repliedAt: row.repliedAt))
      }
    }
    return PilotDeals(owner: owner, revision: revision, cadence: dueAt == nil ? "off" : "weekly",
      topic: topic, studio: studio, topics: topics, feesOnly: feesOnly, feesLocked: false,
      canSchedule: scene != .paused, enabled: checkedAt != nil, paused: scene == .paused,
      dueAt: dueAt, pendingUntil: nil, completedAt: checkedAt, unavailable: unavailable ? 1 : 0,
      footer: nil, cards: cards, history: history, sightings: [])
  }

  mutating func update(_ op: String, owner: String, revision: Double, key: String? = nil,
                       topic: String? = nil, studio: String? = nil, feesOnly: Bool? = nil,
                       now: Date = .now) -> PilotDealResult {
    let stale = PilotDealResult.issue("Deals changed. Review your matches and try again.")
    guard self.owner == owner, self.revision == revision else { return stale }
    guard scene != .offline else { return .issue("Couldn’t confirm that change. Check your connection and try again.") }
    let ms = now.timeIntervalSince1970 * 1_000
    var draft: PilotDealResult.Pitch?
    switch op {
    case "check", "weekly":
      guard scene != .paused, topics.contains(where: { $0.key == (topic ?? self.topic) }) else { return stale }
      self.topic = topic ?? self.topic
      self.studio = studio ?? self.studio
      self.feesOnly = feesOnly ?? self.feesOnly
      if op == "weekly" { dueAt = ms + day * 7 }
      checkedAt = ms
      unavailable = false
    case "off", "forget":
      checkedAt = nil
      dueAt = nil
      unavailable = false
      if op == "forget" {
        self.topic = "outdoors"
        self.studio = "none"
        self.feesOnly = false
        items = [:]
      }
    case "open", "handoff":
      return .issue("Websites and email are off in preview.")
    default:
      guard let key, ["pine", "brook"].contains(key) else { return stale }
      let match = snapshot.cards.first { $0.key == key }
      var row = items[key] ?? Progress()
      switch op {
      case "save" where match?.live(at: now) == true: row.saved = true
      case "unsave" where row.saved: row.saved = false
      case "pass", "hide":
        guard row.sentAt == nil, match != nil || row.status != "new" else { return stale }
        row.skipped = op == "pass" ? "passed" : "hidden"
        if op == "pass" { row.saved = false }
      case "restore" where row.skipped != nil: row.skipped = nil
      case "draft" where match?.inquiry == true && match?.live(at: now) == true:
        row.drafted = true
        draft = .init(email: "team@pine.example.invalid", subject: "A tent setup in fading light",
          body: "Hi Pine & Lantern,\n\nI film quick tips for first-time campers. Are you commissioning paid videos? I’d love to hear about the brief, budget and usage.",
          tip: "This example stays on your iPhone. Try adding a sentence in your own voice.")
      case "sent" where row.skipped == nil && (row.saved || row.drafted || match != nil):
        row.sentAt = row.sentAt ?? ms
      case "replied" where row.sentAt != nil:
        row.repliedAt = row.repliedAt ?? ms
        if row.outcome == "noReply" { row.outcome = nil }
      case "booked", "declined", "noReply":
        guard row.sentAt != nil, op != "noReply" || row.repliedAt == nil else { return stale }
        row.outcome = op
      case "undo" where row.sentAt != nil:
        if row.outcome != nil { row.outcome = nil }
        else if row.repliedAt != nil { row.repliedAt = nil }
        else { row.sentAt = nil }
      default: return stale
      }
      items[key] = row
    }
    self.revision += 1
    return .init(ok: true, body: "", revision: self.revision, url: nil, draft: draft)
  }
}
#endif
