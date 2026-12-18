import Foundation

// Swift mirrors of the app-facing queries in convex/ui.ts. JS numbers decode as Double.
// MayaTests/ContractTests decodes real captured outputs, so a server-side rename fails CI
// instead of the app (spec §0 D1).

struct Today: Decodable, Equatable {
  let statusLine: String
  var starter: Bool? = nil
  var linked: Bool? = nil
  let paired: Bool
  let dossier: Bool
  let sentToday: [SentMessage]
  let nextBlock: NextBlock?
  let week: [OwnPost]
}

struct SentMessage: Decodable, Equatable, Identifiable {
  let id: String
  let kind: String
  let body: String
  let links: [String]
  let ts: Double
  let delivered: Bool
  let error: String?
}

struct NextBlock: Decodable, Equatable {
  let kind: String
  let start: Double
  let end: Double
  let title: String
  let status: String
}

struct OwnPost: Decodable, Equatable, Identifiable {
  let id: String
  let url: String
  let platform: String
  let createTime: Double
  let views: Double
  let multiple: Double?
  let metricsAsOf: Double
  var cover: String? = nil
}

struct Idea: Decodable, Equatable, Identifiable {
  let id: String
  let status: String
  let saved: Bool
  /// N1: in the app but not yet texted, offered, or on their screen. The server decides.
  var unseen: Bool? = nil
  let reaction: String?
  let newForYou: Bool
  let features: IdeaFeatures?
  let fitWhy: String
  let evidenceLinks: [String]
  let version: IdeaVersion?
  let messageText: String
  let sentAt: Double?
  let postedAt: Double?
  var evidenceCovers: [String?]? = nil
  var project: ProjectState? = nil
  var effort: ShootEffort? = nil
  var shotList: String? = nil

  var hook: String? { version?.hook }
  /// The stored cover for the idea's first proof post, when the server kept one.
  var firstCover: String? { evidenceCovers?.first ?? nil }
}

/// A live TikTok trend she thinks fits them (ui:trends): what it is, how to film it, and their version.
struct Trend: Decodable, Equatable, Identifiable, Hashable {
  let id: String
  /// "hop_on" (do it as is) or "borrow" (the sound or structure, their subject).
  let verdict: String
  let why: String
  let hook: String
  let onScreenText: String?
  let lengthSec: Double?
  let ideaId: String?
  let sound: String
  let kind: String
  let what: String
  let beats: [String]
  let trendText: String?
  let difficulty: String
  let solo: Bool
  let momentum: String
  let inYourLane: Bool
  let examples: [TrendExample]

  var verdictLabel: String { verdict == "hop_on" ? "Hop on" : "Borrow the format" }
  var firstLink: String { examples.first?.url ?? "" }
  var firstCover: String? { examples.first?.cover ?? nil }
  func hash(into hasher: inout Hasher) { hasher.combine(id) }
}

struct TrendExample: Decodable, Equatable {
  let url: String
  let handle: String
  let cover: String?
}

struct IdeaFeatures: Decodable, Equatable {
  let format: String?
  let topics: [String]?
  let tone: String?
  let lengthBucket: String?
  let sound: String?
  let source: String?
  let account: String?
}

struct IdeaVersion: Decodable, Equatable {
  var from: String? = nil
  var why: String? = nil
  let hook: String?
  let onScreenText: String?
  let lengthSec: Double?
  let sound: String?
}

struct CreatorSettings: Decodable, Equatable {
  let handles: Handles
  var avatars: Avatars? = nil
  let niche: String
  let timezone: String
  let quietHours: QuietHours
  let tone: String
  let paired: Bool
  let plan: String
  let tier: String
  let accountCap: Double
  let trialEndsAt: Double?
  let currentPeriodEnd: Double?
  let knows: Knows?
  let notes: [Note]
  let rules: [Rule]
  let taste: Taste
  /// What to call their plan ("Maya", "Maya + Deals"); older servers don't send it.
  var tierLabel: String? = nil
  var platforms: [String]? = nil
  var beta: Bool? = nil
  var attentionPace: String? = nil
  var paused: Bool? = nil
  var optedOut: Bool? = nil
  var filming: FilmingDefaults? = nil

  var planName: String { tierLabel ?? tier.capitalized }
}

struct Handles: Decodable, Equatable {
  let tiktok: String?
}

struct Avatars: Decodable, Equatable {
  let tiktok: String?
}

struct QuietHours: Decodable, Equatable {
  let start: String
  let end: String
}

struct Knows: Decodable, Equatable {
  let summary: String?
  let register: String?
  let works: [String]
  let doesNot: [String]
  let keywords: [String]
  let mode: String?
}

struct Note: Decodable, Equatable, Identifiable {
  let id: String
  let text: String
  let kind: String
  let at: Double
}

struct Rule: Decodable, Equatable, Identifiable {
  let id: String
  let text: String
  let at: Double
}

struct Taste: Decodable, Equatable {
  let note: String?
  let updatedAt: Double?
}

struct Plan: Decodable, Equatable {
  let connected: Bool
  /// The iPhone calendar's answer: nil until asked ("granted" / "denied").
  var deviceCalendar: String? = nil
  let timezone: String
  let blocks: [PlanBlock]
  let events: [PlanEvent]
  let bestHours: [Double]
}

/// An idea's sessions this week as one row: the hook, then "Film Fri 5 PM · Post 7 PM".
struct IdeaSessions: Identifiable, Equatable {
  let id: String
  let title: String
  let firstStart: Double
  let when: String
  let waiting: Bool

  /// Pure: blocks grouped by their idea (or, without one, by the hook in their title), soonest first.
  static func group(_ blocks: [PlanBlock], time: (Double) -> String = { Format.time($0) }) -> [IdeaSessions] {
    func hook(_ title: String) -> String {
      for prefix in ["film: ", "edit: ", "post: "] where title.lowercased().hasPrefix(prefix) { return String(title.dropFirst(prefix.count)) }
      return title
    }
    var order: [String] = []
    var byKey: [String: [PlanBlock]] = [:]
    for b in blocks.sorted(by: { $0.start < $1.start }) {
      let key = b.ideaId ?? hook(b.title).lowercased()
      if byKey[key] == nil { order.append(key) }
      byKey[key, default: []].append(b)
    }
    return order.map { key in
      let bs = byKey[key]!
      let parts = ["film", "edit", "post"].compactMap { kind in bs.first(where: { $0.kind == kind }).map { "\(kind.capitalized) \(time($0.start))" } }
      return IdeaSessions(id: key, title: hook(bs[0].title), firstStart: bs[0].start, when: parts.isEmpty ? time(bs[0].start) : parts.joined(separator: " · "), waiting: bs.contains { $0.status == "proposed" })
    }
  }
}

struct PlanBlock: Decodable, Equatable, Identifiable {
  let id: String
  let kind: String
  let title: String
  let start: Double
  let end: Double
  let status: String
  let onCalendar: Bool
  let ideaId: String?
}

struct PlanEvent: Decodable, Equatable, Identifiable {
  let id: String
  let title: String
  let start: Double
  let end: Double
  let allDay: Bool
  let `class`: String
}

struct Results: Decodable, Equatable {
  let rung: Rung
  let lane: LaneBenchmark
  let week: [ResultPost]
  let experiments: [Experiment]
  let lastReview: Review?
  let openPredictions: Double
}

struct Rung: Decodable, Equatable {
  let rung: String
  let why: String
  let medianMultiple: Double?
  let planned: Double?
  let posted: Double
}

struct LaneBenchmark: Decodable, Equatable {
  let usable: Bool
  let medianViews: Double?
  let p75Views: Double?
  let why: String
}

struct ResultPost: Decodable, Equatable, Identifiable {
  let id: String
  let url: String
  let platform: String
  let createTime: Double
  let views: Double
  let multiple: Double?
  let engagementPerView: Double?
  let metricsAsOf: Double
  let sampled: Bool
}

struct Experiment: Decodable, Equatable, Identifiable {
  let id: String
  let text: String
  let proposedAt: Double
  let result: String?
}

struct Review: Decodable, Equatable {
  let body: String
  let ts: Double
}

struct Lane: Decodable, Equatable {
  let accounts: [WatchedAccount]
  let keywords: [String]
}

struct WatchedAccount: Decodable, Equatable, Identifiable {
  let id: String
  let platform: String
  let handle: String
  let status: String
  let baseline: Double?
  let lastSampledAt: Double?
  var avatar: String? = nil
}

struct Opportunities: Decodable, Equatable {
  let unlocked: Bool
  let tier: String
  let unlockTier: String
  let unlockPriceUsd: Double
  let teaser: Teaser
  /// B6 signal 1: real brands seen paying creators in their lane (absent in older captures).
  var brandsInLane: [LaneBrand]? = nil
  let opportunities: [Opportunity]
  var pilot: PilotDeals? = nil

  struct LaneBrand: Decodable, Equatable { let handle: String; let platform: String; let posts: Double; let creators: [String] }

  struct Teaser: Decodable, Equatable {
    let paidPostsInLane: Double
    let accountsPaid: Double
    let days: Double
  }
}

struct Opportunity: Decodable, Equatable, Identifiable {
  let id: String
  let brand: String
  let campaign: String
  let type: String
  let fit: String
  let status: String
  let verdict: String
  let route: String
  let compensation: String
  let deadline: Double?
  let updatedAt: Double
}

struct Analytics: Decodable, Equatable {
  let accounts: [AnalyticsAccount]
  let posts: [AnalyticsPost]
  var experiment: LengthExperiment? = nil
}

struct AnalyticsAccount: Decodable, Equatable, Identifiable {
  var id: String { platform }
  let platform: String
  let handle: String?
  let connected: Bool
  let needsReconnect: Bool
  let followers: Double?
  let followersAsOf: Double?
  let followers30dAgo: Double?
  let posts: Double
  /// A1: personal | creator | business, from their public profile; nil until checked.
  let accountType: String?
  let setup: AccountSetup?
  /// A1: daily followers with follows/unfollows where the platform gives them; nil until read.
  let growth: FollowerGrowth?
  /// Not sent for TikTok (it has no account-level profile numbers); kept so an older server still decodes.
  let profile: ProfileNumbers?
  /// Not sent for TikTok; kept so an older server still decodes.
  let audience: AudienceCard?
}

/// A1: why a card is empty, from the server: ok | not_connected | too_few_followers | not_reported | not_available.
struct FollowerGrowth: Decodable, Equatable {
  struct Day: Decodable, Equatable, Hashable {
    let day: String
    let followers: Double
    let gained: Double?
    let lost: Double?
  }
  let days: [Day]
  let flowReported: Bool
  let gained30d: Double?
  let lost30d: Double?
}

struct ProfileNumbers: Decodable, Equatable {
  let status: String
  let fromDate: String?
  let toDate: String?
  let asOf: Double?
  let profileLinkTaps: Double?
  let follows: Double?
  let unfollows: Double?
  let reach: Double?
  let accountsEngaged: Double?
}

struct AudienceCard: Decodable, Equatable {
  let status: String
  let asOf: Double?
  let followersCounted: Double?
  let gender: [PostNumbers.Share]
  let age: [PostNumbers.Share]
  let countries: [PostNumbers.Share]
  let cities: [PostNumbers.Share]
}

/// A1: the one change that would help Maya on this platform, from the server (account/setup.ts).
struct AccountSetup: Decodable, Equatable {
  let needed: Bool
  let title: String
  let why: String
  let steps: [String]
}

struct Headline: Decodable, Equatable {
  let value: Double
  let what: String   // "reach" | "views"
  let basis: String  // "connected" | "public"
  let asOfHours: Double?
}

struct Multiple: Decodable, Equatable {
  let value: Double
  let basis: String  // "reach" | "views"
}

struct AnalyticsPost: Decodable, Equatable, Identifiable, Hashable {
  let id: String
  let url: String
  let platform: String
  let createTime: Double
  let contentType: String
  var cover: String? = nil
  let headline: Headline
  let multiple: Multiple?
  let diagnosis: String?
  var promoted: Bool? = nil

  func hash(into hasher: inout Hasher) { hasher.combine(id) }
  static func == (a: AnalyticsPost, b: AnalyticsPost) -> Bool { a.id == b.id && a.headline == b.headline && a.promoted == b.promoted && a.multiple == b.multiple && a.diagnosis == b.diagnosis }
}

struct PostNumbers: Decodable, Equatable {
  let id: String
  let url: String
  let platform: String
  let createTime: Double
  let contentType: String
  var cover: String? = nil
  let caption: String
  let publicCounts: [String: Double?]
  var promoted: Bool? = nil
  var promotionRevision: Double? = nil
  let publicAsOf: Double
  let connected: [String: Double?]?
  let connectedAsOf: Double?
  let headline: Headline
  let multiple: Multiple?
  let derived: Derived?
  let read: String?
  var shape: String? = nil
  let cannotKnow: [String]
  /// A1: TikTok's own splits (connected through TikTok's business app), biggest first; nil when not reported.
  var viewSources: [Share]? = nil
  var viewerTypes: [Share]? = nil

  struct Share: Decodable, Equatable, Hashable {
    let label: String
    let share: Double
  }

  struct Derived: Decodable, Equatable {
    let distribution: Double?
    let reachMultiple: Double?
    let engagementPerReach: Double?
    let retention: Double?
    let diagnosis: String
    let basis: String
  }
}

/// K1: their media kit on the Deals tab (`ui:kit`). Numbers arrive as JSON numbers (Double).
struct KitInfo: Decodable, Equatable {
  let link: String?
  let photo: String?
  /// "tiktok" (their profile picture), "upload" (one they sent), "none" (their choice), "missing".
  let photoSource: String
  /// Why their profile picture is weak for a kit (a logo, no clear face), when it is.
  let photoWeak: String?
  let oneLine: OneLine?
  /// Their answer about showing who watches on the public kit; nil = not asked yet.
  let showAudience: Bool?
  let services: [String]
  let platforms: [KitPlatform]
  let brandLinks: [BrandLink]
  // Older replies decode but cannot authorize publishing a page from a partial preview.
  var owner: String? = nil
  var handle: String? = nil
  var verified: Bool? = nil
  var canRevoke: Bool? = nil
  var contactEmail: String? = nil
  var region: String? = nil
  var lane: String? = nil
  var styles: [String]? = nil
  var brandWork: [String]? = nil
  var samples: [Sample]? = nil

  struct Sample: Decodable, Equatable { let caption, url: String; let views: Double }
  struct OneLine: Decodable, Equatable { let text: String; let approved: Bool }
  struct KitPlatform: Decodable, Equatable, Identifiable {
    let platform: String
    let followers: Double?
    let typicalViews: Double?
    let engagement: Double?
    let growth30d: Double?
    let hasAudience: Bool
    let best: Double
    var id: String { platform }
  }
  struct BrandLink: Decodable, Equatable, Identifiable {
    let brand: String
    let url: String
    let opened: Bool
    let live: Bool
    var id: String { url }
  }
}
