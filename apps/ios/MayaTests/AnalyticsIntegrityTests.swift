import SwiftUI
import XCTest
@testable import Maya

final class AnalyticsIntegrityTests: XCTestCase {
  private let now = Date(timeIntervalSince1970: 1_790_000_000)
  private var stamp: Double { now.timeIntervalSince1970 * 1000 }
  private let url = "https://www.tiktok.com/@practice/video/123"

  private func account(_ growth: FollowerGrowth? = nil, connected: Bool = true,
                       reconnect: Bool = false, age: Double = 1, handle: String = "practice") -> AnalyticsAccount {
    AnalyticsAccount(platform: "tiktok", handle: handle, connected: connected, needsReconnect: reconnect,
      followers: 318, followersAsOf: stamp - age * 1000, followers30dAgo: 300, posts: 4,
      accountType: nil, setup: nil, growth: growth, profile: nil, audience: nil)
  }

  private func post(
    fraction: Double? = 0.73, age: Double? = 3600, connected: Bool = true, reportedHours: Double? = 1,
    hasPublic: Bool = false, headlineBasis: String = "connected", content: String = "video",
    views: Double = 500, duration: Double? = nil, link: String? = nil
  ) -> PostNumbers {
    let fields: [String: Double?] = [
      "views": views, "likes": 50, "comments": 3, "saves": 6, "shares": 0, "follows": 0,
      "avgWatchMs": 4130, "completionRate": 0.24, "retentionAt3s": fraction,
      "skipRatePct": 19, "durationSec": duration
    ]
    let publicFields: [String: Double?] = hasPublic
      ? ["views": 520, "likes": 52, "saves": nil, "comments": 0, "retentionAt3s": 0.19,
         "reach": 480, "avgWatchMs": 1400, "follows": 2]
      : [:]
    let head = Headline(value: headlineBasis == "public" ? 520 : views, what: "views",
                        basis: headlineBasis, asOfHours: reportedHours)
    return PostNumbers(id: "synthetic", url: link ?? url, platform: "tiktok", createTime: stamp - 500_000_000,
      contentType: content, caption: "Setting up a tent before sunset.", publicCounts: publicFields,
      publicAsOf: stamp - 120_000, connected: connected ? fields : nil, connectedAsOf: age.map { stamp - 1000 * $0 },
      headline: head, multiple: .init(value: 1.2, basis: "views"),
      derived: .init(distribution: nil, reachMultiple: nil, engagementPerReach: nil, retention: 0.2,
                     diagnosis: "normal", basis: "views"), read: "About your usual views.",
      cannotKnow: [], viewSources: [.init(label: "For You", share: 0.74), .init(label: "Search", share: 0.26)],
      viewerTypes: [.init(label: "New viewers", share: 0.8), .init(label: "Returning viewers", share: 0.2)])
  }

  private func tile(_ reading: PostReading, _ id: String) -> String? {
    MetricTile.tiles(for: reading).first { $0.id == id }?.value
  }

  func testFollowerMovementUsesOnlyReportedTotalsAcrossCalendarDays() throws {
    let json = """
      {"days":[{"day":"2026-09-04","followers":314,"gained":120,"lost":110},
               {"day":"2026-09-05","followers":318,"gained":9,"lost":5},
               {"day":"2026-09-01","followers":300,"gained":25,"lost":5},
               {"day":"2026-09-02","followers":298,"gained":9,"lost":11}],
       "flowReported":true,"gained30d":163,"lost30d":131}
      """
    let history = try JSONDecoder().decode(FollowerGrowth.self, from: Data(json.utf8))
    let reading = FollowerTrend(account: account(history), range: 30, now: now)
    XCTAssertEqual(reading.net, 18)
    XCTAssertEqual(reading.points.map(\.dailyChange), [nil, -2, nil, 4])
    XCTAssertEqual(reading.points.map(\.segment), [0, 0, 1, 1])
    XCTAssertTrue(reading.hasGap)
    XCTAssertEqual(InsightsWords.net(0), "No net change")
    XCTAssertEqual(InsightsWords.net(18), "+18 net")
  }

  func testFollowerRangesIgnoreConflictsBadDatesInvalidNumbersAndFutureData() {
    let growth = FollowerGrowth(days: [
      .init(day: "2026-06-01", followers: 0), .init(day: "2026-08-01", followers: 200),
      .init(day: "2026-08-21", followers: 201), .init(day: "2026-08-21", followers: 201),
      .init(day: "2026-08-31", followers: 210), .init(day: "2026-08-31", followers: 240),
      .init(day: "2026-08-32", followers: 218), .init(day: "2026-09-01", followers: -5),
      .init(day: "2026-09-02", followers: .infinity), .init(day: "2026-09-03", followers: 2.5),
      .init(day: "2026-09-10", followers: 318), .init(day: "2031-01-01", followers: 800)
    ])
    let month = FollowerTrend(account: account(growth), range: 30, now: now)
    XCTAssertEqual(month.points.map(\.total), [201, 318])
    XCTAssertTrue(month.canExpand)
    XCTAssertEqual(FollowerTrend(account: account(growth), range: 90, now: now).points.map(\.total), [200, 201, 318])
    let single = FollowerGrowth(days: [.init(day: "2026-09-03", followers: 318)])
    XCTAssertNil(FollowerTrend(account: account(single), range: 30, now: now).net)
  }

  func testMissingGrantOrStaleFollowerCountDoesNotCarryOver() {
    let growth = FollowerGrowth(days: [.init(day: "2026-09-04", followers: 300)])
    XCTAssertTrue(FollowerTrend(account: account(growth, connected: false), range: 30, now: now).points.isEmpty)
    XCTAssertTrue(FollowerTrend(account: account(growth, reconnect: true), range: 30, now: now).points.isEmpty)
    XCTAssertNil(account(age: 7 * 86_400 + 1).latestFollowers(at: now))
    XCTAssertNil(account(age: -1).latestFollowers(at: now))
    XCTAssertEqual(account(age: 7 * 86_400).latestFollowers(at: now), 318)
    XCTAssertNotEqual(account().id, account(handle: "other").id)
    XCTAssertNotEqual(account().id, account(connected: false).id)
  }

  func testThirdSecondIsAnExactFractionAndNeverInferredFromSkipOrAverage() {
    for (value, label) in [(0.0, "0%"), (0.0001, "<1%"), (0.735, "74%"), (0.999, ">99%"), (1, "100%")] {
      let reading = PostReading(post(fraction: value), now: now)
      XCTAssertEqual(tile(reading, "retentionAt3s"), label)
      XCTAssertNil(tile(reading, "skip"))
      XCTAssertNil(tile(reading, "retention"))
      XCTAssertEqual(tile(reading, "completion"), "24%")
      XCTAssertEqual(tile(reading, "shares"), "0")
      XCTAssertNil(tile(reading, "follows"))
    }
    for value: Double? in [nil, -0.1, 1.01, 80, .infinity, .nan] {
      XCTAssertNil(PostReading(post(fraction: value), now: now).threeSeconds)
    }
    XCTAssertNil(PostReading(post(content: "photo"), now: now).threeSeconds)
    XCTAssertNil(PostReading(post(link: url.replacingOccurrences(of: "video", with: "photo")), now: now).threeSeconds)
    XCTAssertNil(PostReading(post(views: 0), now: now).threeSeconds)
    XCTAssertNil(PostReading(post(duration: 2.99), now: now).threeSeconds)
    XCTAssertEqual(PostReading(post(duration: 3), now: now).threeSeconds, 0.73)
  }

  func testConnectedDataExpiresAtThePreciseBoundaryEvenBeforeTheAgeLabelChanges() {
    let sample = post(age: 48 * 3600, reportedHours: 48)
    XCTAssertEqual(PostReading(sample, now: now).threeSeconds, 0.73)
    let stale = PostReading(sample, now: now.addingTimeInterval(0.001))
    XCTAssertTrue(stale.historical)
    XCTAssertNil(stale.comparison)
    XCTAssertNil(stale.insight)
    XCTAssertTrue(stale.viewers.isEmpty && stale.sources.isEmpty)
    XCTAssertTrue(MetricTile.tiles(for: stale).isEmpty)
    let historic = PostReading(post(age: nil, connected: false, reportedHours: 72), now: now)
    XCTAssertEqual(historic.headline?.value, 500)
    XCTAssertTrue(historic.historical)
    XCTAssertNil(historic.insight)
    for hours: Double? in [nil, -1, .infinity, .nan] {
      XCTAssertNil(PostReading(post(age: nil, connected: false, reportedHours: hours), now: now).headline)
    }
    XCTAssertNil(PostReading(post(age: -1), now: now).headline)
  }

  func testIndependentPublicReadingNeverInheritsPrivateMetricsOrAttribution() {
    let fallback = PostReading(post(age: 49 * 3600, reportedHours: 49, hasPublic: true), now: now)
    XCTAssertEqual(fallback.headline?.basis, "public")
    XCTAssertEqual(fallback.headline?.value, 520)
    XCTAssertNil(fallback.comparison)
    XCTAssertNil(fallback.insight)
    XCTAssertNil(fallback.threeSeconds)
    XCTAssertEqual(MetricTile.tiles(for: fallback).map(\.id), ["likes", "comments"])
    let publicOnly = PostReading(post(age: nil, connected: false, reportedHours: nil,
                                      hasPublic: true, headlineBasis: "public"), now: now)
    XCTAssertEqual(MetricTile.tiles(for: publicOnly).map(\.id), ["likes", "comments"])
    XCTAssertTrue(publicOnly.viewers.isEmpty && publicOnly.sources.isEmpty)
    let mixed = PostReading(post(reportedHours: nil, hasPublic: true, headlineBasis: "public"), now: now)
    XCTAssertEqual(mixed.headline?.value, 520)
    XCTAssertEqual(mixed.threeSeconds, 0.73)
    XCTAssertEqual(tile(mixed, "views"), "500")
  }

  func testPromotedOrInvalidBreakdownsDontBecomeOrganicComparisons() {
    var sample = post()
    sample.viewerTypes = [.init(label: "Empty", share: 0), .init(label: "Huge", share: 111),
                          .init(label: "Bad", share: .nan), .init(label: "New", share: 0.25)]
    let reading = PostReading(sample, now: now, promoted: true)
    XCTAssertEqual(reading.viewers.map(\.label), ["New"])
    XCTAssertNil(reading.insight)
    XCTAssertNil(reading.comparison)
  }

  func testOverviewAndDetailDropPreviousAccountsAndHistoricalComparisons() {
    func tile(_ hours: Double?, _ location: String? = nil) -> AnalyticsPost {
      AnalyticsPost(id: "synthetic", url: location ?? url, platform: "tiktok", createTime: stamp, contentType: "video",
        headline: .init(value: 500, what: "views", basis: "connected", asOfHours: hours),
        multiple: .init(value: 2, basis: "views"), diagnosis: nil)
    }
    let fresh = tile(4)
    let stale = tile(72)
    XCTAssertEqual(fresh.comparison?.value, 2)
    XCTAssertNil(stale.comparison)
    XCTAssertNil(tile(nil).headline.validValue)
    XCTAssertNil(tile(-1).headline.validValue)
    XCTAssertTrue(Analytics(accounts: [account()], posts: [fresh]).visiblePosts.count == 1)
    for account in [account(connected: false), account(reconnect: true), account(handle: "different")] {
      XCTAssertTrue(Analytics(accounts: [account], posts: [fresh]).visiblePosts.isEmpty)
    }
    let other = tile(4, url.replacingOccurrences(of: "practice", with: "other"))
    XCTAssertNotEqual(other, fresh)
    XCTAssertFalse(post().matches(other))
  }

  @MainActor
  func testNativeAnalyticsAtPhoneAndAccessibilitySizes() throws {
    let days: [FollowerGrowth.Day] = [300, 302, 299, 303, 305, 308, 306, 309, 310, 318].enumerated().map { index, count in
      .init(day: String(format: "2026-09-%02d", index + (index < 6 ? 1 : 3)), followers: Double(count))
    }
    let current = account(FollowerGrowth(days: days))
    for (width, type) in [(393.0, DynamicTypeSize.large), (320.0, DynamicTypeSize.accessibility1)] {
      let content = VStack(alignment: .leading, spacing: 16) {
        AccountCard(account: current, now: now)
        FollowerGrowthCard(account: current, now: now)
        PostMetrics(reading: PostReading(post(), now: now))
      }
      .padding(20)
      .frame(width: width)
      .background(Palette.ground)
      .environment(\.dynamicTypeSize, type)
      .environment(\.colorScheme, .light)
      let renderer = ImageRenderer(content: content)
      renderer.scale = 2
      let image = try XCTUnwrap(renderer.uiImage)
      XCTAssertEqual(image.size.width, width, accuracy: 1)
      XCTAssertGreaterThan(image.size.height, 450)
      let attachment = XCTAttachment(image: image, quality: .original)
      attachment.name = "analytics-\(Int(width))"
      attachment.lifetime = .keepAlways
      add(attachment)
    }
  }
}
