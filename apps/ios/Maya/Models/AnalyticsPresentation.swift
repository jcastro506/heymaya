import Foundation

/// Shared rules for counts, dates and comparisons. The server decides whether a
/// reading was synced. Recheck its age while an analytics screen stays open.
enum AnalyticsEvidence {
  static let day: TimeInterval = 86_400
  static let connectedLifetime = 2 * day
  static let followerLifetime = 7 * day

  static func count(_ value: Double?) -> Double? {
    guard let value, value.isFinite, (0...9_007_199_254_740_991).contains(value),
          value.rounded() == value else { return nil }
    return value
  }

  static func age(_ milliseconds: Double?, at now: Date) -> TimeInterval? {
    guard let milliseconds, milliseconds.isFinite, milliseconds > 0 else { return nil }
    let elapsed = now.timeIntervalSince1970 - milliseconds / 1000
    return elapsed >= 0 ? elapsed : nil
  }

  static func date(_ milliseconds: Double) -> String {
    Date(timeIntervalSince1970: milliseconds / 1000).formatted(date: .abbreviated, time: .omitted)
  }

  static func percent(_ fraction: Double) -> String {
    let value = (fraction * 100).rounded()
    if fraction > 0, value == 0 { return "<1%" }
    if fraction < 1, value == 100 { return ">99%" }
    return "\(Int(value))%"
  }
}

extension AnalyticsAccount {
  var hasAccess: Bool { connected && !needsReconnect }

  func latestFollowers(at now: Date) -> Double? {
    guard !needsReconnect,
          let age = AnalyticsEvidence.age(followersAsOf, at: now),
          age <= AnalyticsEvidence.followerLifetime else { return nil }
    return AnalyticsEvidence.count(followers)
  }
}

/// Each point is a reported UTC day. A gap starts a new line so neither
/// smoothing nor a missing row can create an apparent daily change.
struct FollowerTrend {
  struct Point: Identifiable {
    let date: Date
    let total: Double
    let segment: Int
    let dailyChange: Double?
    var id: Date { date }
  }
  static let zone = TimeZone(secondsFromGMT: 0)!
  private static let parser: DateFormatter = {
    let f = DateFormatter()
    f.calendar = Calendar(identifier: .gregorian)
    f.locale = Locale(identifier: "en_US_POSIX")
    f.timeZone = zone
    f.dateFormat = "yyyy-MM-dd"
    f.isLenient = false
    return f
  }()

  static func label(_ date: Date) -> String {
    var format = Date.FormatStyle.dateTime.month(.abbreviated).day().year()
    format.timeZone = zone
    return date.formatted(format)
  }

  let points: [Point]
  let canExpand: Bool
  var hasGap: Bool { (points.last?.segment ?? 0) > 0 }

  var net: Double? {
    guard points.count > 1, let first = points.first, let last = points.last else { return nil }
    return last.total - first.total
  }

  init(account: AnalyticsAccount, range: Int, now: Date) {
    let input = account.hasAccess ? account.growth?.days ?? [] : []
    var totals: [Date: Double] = [:]
    var conflicts: Set<Date> = []
    for day in input {
      guard day.day.utf8.count == 10, let date = Self.parser.date(from: day.day),
            Self.parser.string(from: date) == day.day, date <= now,
            let total = AnalyticsEvidence.count(day.followers) else { continue }
      if let previous = totals[date], previous != total { conflicts.insert(date) }
      totals[date] = total
    }
    let dates = totals.keys.filter { !conflicts.contains($0) }.sorted()
    let last = dates.last ?? now
    let day = AnalyticsEvidence.day
    let earliest = last.addingTimeInterval(-day * Double(range == 90 ? 89 : 29))
    canExpand = dates.contains { last.timeIntervalSince($0) >= 30 * day && last.timeIntervalSince($0) < 90 * day }
    var series: [Point] = []
    var segment = 0
    for date in dates where date >= earliest {
      guard let total = totals[date] else { continue }
      var change: Double?
      if let previous = series.last {
        if date.timeIntervalSince(previous.date) == day { change = total - previous.total }
        else { segment += 1 }
      }
      series.append(Point(date: date, total: total, segment: segment, dailyChange: change))
    }
    points = series
  }
}

extension Headline {
  var validValue: Double? {
    guard (basis == "public" && what == "views") ||
      (basis == "connected" && ["views", "reach"].contains(what) &&
       asOfHours.map { $0.isFinite && $0 >= 0 } == true) else { return nil }
    return AnalyticsEvidence.count(value)
  }

  var historical: Bool { basis == "connected" && (asOfHours ?? .infinity) > 48 }

  var source: String {
    guard basis == "connected" else { return "Public count" }
    guard let hours = asOfHours, hours.isFinite, hours >= 0 else { return "No recent reading" }
    let prefix = historical ? "Last read" : "Account ·"
    return hours < 1 ? "Account · under 1h ago" : "\(prefix) \(hours.formatted(.number.precision(.fractionLength(0))))h ago"
  }
}

extension AnalyticsPost {
  var comparison: Multiple? {
    guard promoted != true, headline.validValue != nil, !headline.historical,
          let multiple, multiple.basis == headline.what, multiple.value.isFinite, multiple.value >= 0 else { return nil }
    return multiple
  }
}

extension Analytics {
  /// Remove connected records as soon as their grant leaves the overview.
  /// A renamed or switched handle also invalidates old imported tiles.
  var visiblePosts: [AnalyticsPost] {
    let account = accounts.first { $0.platform == "tiktok" }
    return posts.filter { post in
      guard post.platform == "tiktok", post.headline.basis == "public" ||
        (post.headline.basis == "connected" && account?.hasAccess == true) else { return false }
      guard let handle = account?.handle?.lowercased(), !handle.isEmpty,
            let owner = URL(string: post.url)?.path.split(separator: "/").first, owner.hasPrefix("@") else { return true }
      return owner.dropFirst().lowercased() == handle.trimmingCharacters(in: CharacterSet(charactersIn: "@"))
    }
  }
}

extension PostNumbers {
  func matches(_ post: AnalyticsPost) -> Bool {
    id == post.id && platform == post.platform && url == post.url
  }
}

/// A public headline and a separately timed private reading may coexist.
/// Never relabel one as the other or derive a private metric from public counts.
struct PostReading {
  let post: PostNumbers
  let headline: Headline?
  let connected: [String: Double?]?
  let publicAvailable: Bool
  let historical: Bool
  let comparison: Multiple?
  let promoted: Bool

  init(_ post: PostNumbers, now: Date = .now, promoted: Bool? = nil) {
    self.post = post
    self.promoted = promoted ?? post.promoted ?? false
    let head = post.headline
    let privateAge = AnalyticsEvidence.age(post.connectedAsOf, at: now)
    let publicAge = AnalyticsEvidence.age(post.publicAsOf, at: now)
    publicAvailable = publicAge != nil
    let usable = (privateAge ?? .infinity) <= AnalyticsEvidence.connectedLifetime &&
      (head.basis != "connected" || (head.validValue != nil && !head.historical))
    connected = usable ? post.connected : nil
    let publicViews = publicAvailable ? AnalyticsEvidence.count(post.publicCounts["views"] ?? nil) : nil
    if head.basis == "connected", let value = head.validValue, let connected,
       let source = connected[head.what] ?? nil, value == source {
      headline = head
      historical = false
    } else if let publicViews {
      headline = Headline(value: publicViews, what: "views", basis: "public", asOfHours: nil)
      historical = (publicAge ?? .infinity) > AnalyticsEvidence.followerLifetime
    } else if head.basis == "connected", head.validValue != nil, (head.asOfHours ?? 0) > 0,
              post.connectedAsOf == nil || privateAge != nil {
      headline = head
      historical = true
    } else {
      headline = nil
      historical = false
    }
    if !self.promoted, !historical, headline?.basis == head.basis, headline?.value == head.value,
       let multiple = post.multiple, multiple.basis == headline?.what,
       multiple.value.isFinite, multiple.value >= 0 {
      comparison = multiple
    } else { comparison = nil }
  }

  var source: String {
    guard let headline else { return "No current count" }
    if headline.basis == "public" { return "Public · \(AnalyticsEvidence.date(post.publicAsOf))" }
    if let timestamp = post.connectedAsOf {
      return (historical ? "Last read " : "Account · ") + AnalyticsEvidence.date(timestamp)
    }
    return headline.source
  }

  var insight: String? {
    guard !promoted, !historical, connected != nil, comparison != nil,
          post.derived?.basis == headline?.what else { return nil }
    return post.read
  }

  var sources: [PostNumbers.Share] { validShares(post.viewSources) }
  var viewers: [PostNumbers.Share] { validShares(post.viewerTypes) }

  private func validShares(_ input: [PostNumbers.Share]?) -> [PostNumbers.Share] {
    guard connected != nil else { return [] }
    return (input ?? []).filter { !$0.label.isEmpty && $0.share.isFinite && $0.share > 0 && $0.share <= 1 }
  }

  var threeSeconds: Double? {
    guard let connected, post.platform == "tiktok", post.contentType == "video", !post.url.contains("/photo/"),
          let views = AnalyticsEvidence.count(connected["views"] ?? nil), views > 0,
          let share = connected["retentionAt3s"] ?? nil, (0...1).contains(share) else { return nil }
    if let duration = connected["durationSec"] ?? nil, !duration.isFinite || duration < 3 { return nil }
    return share
  }
}
