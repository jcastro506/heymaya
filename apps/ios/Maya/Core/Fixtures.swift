import Foundation

/// Debug-only preview mode: launch with `-MayaFixtures` and every screen renders from real
/// captured query outputs (apps/ios/Fixtures) with no sign-in and no network. Used for the
/// design pass and screenshot baselines. Release builds strip the JSON and this is always off.
enum Fixtures {
  static var enabled: Bool {
    #if DEBUG
      ProcessInfo.processInfo.arguments.contains("-MayaFixtures")
    #else
      false
    #endif
  }

  /// "ui:today" → Fixtures/today.json
  static func load<T: Decodable>(_ query: String, as type: T.Type) -> T? {
    #if DEBUG
    if let scene = VideoFixture.selected {
      return scene.decode(query, as: type)
    }
    #endif
    let name = query.split(separator: ":").last.map(String.init) ?? query
    // The labelled preview set (Fixtures/make_preview.py) wins over the raw capture.
    guard let url = Bundle.main.url(forResource: "preview.\(name)", withExtension: "json")
      ?? Bundle.main.url(forResource: name, withExtension: "json"),
      let data = try? Data(contentsOf: url)
    else { return nil }
    return try? JSONDecoder().decode(T.self, from: data)
  }
}

#if DEBUG
/// -MayaFixtures -MayaVideo planned. Use full query names because two services publish "today".
/// Unknown queries cannot fall through to a captured creator, including when a tab is opened.
enum VideoFixture: String, CaseIterable {
  case new, suggested, planned, filmed, editing, ready, parked, blocked, proposed, own, stale

  static var selected: Self? {
    let args = ProcessInfo.processInfo.arguments
    guard Fixtures.enabled, let i = args.firstIndex(of: "-MayaVideo") else { return nil }
    return i + 1 < args.count ? Self(rawValue: args[i + 1]) ?? .new : .new
  }

  func decode<T: Decodable>(_ query: String, as type: T.Type, now: Date = .now) -> T? {
    let stamp = now.timeIntervalSince1970 * 1000
    let title = self == .own ? "My quiet morning" : "The best 2 seconds of making a latte"
    var idea: [String: Any] = [
      "id": "practice-latte", "status": self == .suggested ? "sent" : "hearted", "saved": self != .suggested,
      "newForYou": false, "fitWhy": "Internal rationale", "evidenceLinks": [], "messageText": "",
      "version": ["from": self == .own ? "creator" : "week", "hook": title]
    ]
    if self != .own {
      idea["effort"] = ["camera": "hands", "minutes": 10, "atHome": true]
      idea["shotList"] = [
        "Catch the first ice cube hitting the glass. Keep the clink.",
        "Hold the camera still as the milk hits the coffee.",
        "Get close to the first swirl, then cut before it blends.",
        "Put “\(title)” on screen over the pour.", "Cut on the clink. Skip the coffee machine."
      ].joined(separator: "\n")
    }
    let stage: String
    switch self {
    case .blocked, .own: stage = "filmed"
    case .proposed, .stale: stage = "planned"
    default: stage = rawValue
    }
    if self != .suggested {
      var project: [String: Any] = ["stage": stage, "changedAt": stamp]
      if self == .blocked { project["blocker"] = "opening" }
      idea["project"] = project
    }
    let block: [String: Any] = [
      "id": "practice-block", "ideaId": "practice-latte", "kind": "film",
      "title": "Film: \(title)", "status": "proposed", "onCalendar": false,
      "start": stamp + 3_600_000, "end": stamp + 4_200_000
    ]
    let payload: Any
    switch query {
    case "ui:today":
      var today: [String: Any] = [
        "statusLine": "", "starter": self != .new, "linked": false,
        "paired": true, "dossier": false, "sentToday": [], "week": []
      ]
      if self == .proposed { today["nextBlock"] = block }
      if self == .stale {
        today["week"] = [[
          "id": "practice-post", "platform": "tiktok", "url": "https://example.invalid/post",
          "views": 123, "metricsAsOf": stamp - 84 * 86_400_000, "createTime": stamp - 85 * 86_400_000
        ]]
      }
      payload = today
    case "ui:ideas": payload = self == .new ? [] : [idea]
    case "ui:idea": payload = self == .new ? NSNull() : idea
    case "ui:plan":
      payload = ["connected": false, "timezone": "UTC", "blocks": self == .proposed ? [block] : [], "events": [], "bestHours": []] as [String: Any]
    case "engage/round:today":
      payload = ["items": [], "doneToday": 0, "goal": 0, "streak": 0] as [String: Any]
    case "agent/draftGuide:list":
      let guide: [String: Any] = [
        "title": "Start with the swirl", "kind": "edit", "sourceCount": 2,
        "steps": [
          ["scene": "Milk curling into the coffee", "why": "Cut from the first swirl to the clink of the ice.", "clip": 2, "start": 0.2, "end": 1.4],
          ["scene": "The ice hits the glass", "why": "Let the clink land before the next pour.", "clip": 1, "start": 0.5, "end": 1.3]
        ],
        "unavailable": [], "omitted": 0, "expiresAt": stamp + 86_400_000
      ]
      payload = self == .editing ? [[
        "id": "practice-edit", "ideaId": "practice-latte", "revision": 1, "createdAt": stamp, "guide": guide
      ] as [String: Any]] : []
    default: payload = NSNull()
    }
    guard let data = try? JSONSerialization.data(withJSONObject: payload, options: [.fragmentsAllowed]) else { return nil }
    return try? JSONDecoder().decode(type, from: data)
  }
}
#endif
