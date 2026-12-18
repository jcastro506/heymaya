import Charts
import SwiftUI

enum InsightsWords {
  static func growthEmpty(connected: Bool, platform: String) -> String {
    connected
      ? "Waiting for a follower count."
      : "Connect TikTok for follower history."
  }

  static func net(_ change: Double) -> String {
    if change == 0 { return "No net change" }
    return (change > 0 ? "+" : "") + change.formatted(.number) + " net"
  }
}

struct FollowerGrowthCard: View {
  let account: AnalyticsAccount
  var now: Date = .now
  @State private var range = 30

  var body: some View {
    let trend = FollowerTrend(account: account, range: range, now: now)
    Card {
      SectionHeader(text: "Follower growth")
      if let latest = trend.points.last {
        if trend.canExpand {
          Picker("Days through the latest reading", selection: $range) {
            Text("30 days").tag(30)
            Text("90 days").tag(90)
          }
          .pickerStyle(.segmented)
          .accessibilityIdentifier("analytics.followers.range")
        }
        if let net = trend.net, let first = trend.points.first {
          VStack(alignment: .leading, spacing: 4) {
            Text(InsightsWords.net(net))
              .font(.title2.bold().monospacedDigit())
              .foregroundStyle(net > 0 ? Palette.ok : Palette.ink)
              .accessibilityIdentifier("analytics.followers.net")
            detail("\(FollowerTrend.label(first.date)) – \(FollowerTrend.label(latest.date))")
          }
          .accessibilityElement(children: .combine)
          FollowersLine(points: trend.points)
          if trend.hasGap { detail("Gaps are days without a count.") }
        } else {
          Text("\(latest.total.formatted(.number)) followers")
            .font(MayaFont.headline).foregroundStyle(Palette.ink)
          detail("First reading · \(FollowerTrend.label(latest.date))")
        }
      } else {
        detail(account.needsReconnect ? "Reconnect TikTok for follower history."
          : InsightsWords.growthEmpty(connected: account.connected, platform: account.platform))
      }
    }
  }

  private func detail(_ text: String) -> some View {
    Text(text).font(MayaFont.caption).foregroundStyle(Palette.muted)
      .fixedSize(horizontal: false, vertical: true)
  }
}

private struct FollowersLine: View {
  let points: [FollowerTrend.Point]

  private var scale: ClosedRange<Double> {
    let values = points.map(\.total)
    let low = values.min() ?? 0
    let high = values.max() ?? 0
    let space = max(1, ((high - low) * 0.12).rounded(.up))
    return max(0, low - space)...(high + space)
  }

  var body: some View {
    Chart(points) { point in
      LineMark(x: .value("Day", point.date), y: .value("Followers", point.total),
               series: .value("Period", point.segment))
        .interpolationMethod(.linear)
        .foregroundStyle(Palette.purple)
        .accessibilityHidden(true)
      PointMark(x: .value("Day", point.date), y: .value("Followers", point.total))
        .symbolSize(points.count > 35 ? 10 : 20)
        .foregroundStyle(Palette.purple)
        .accessibilityLabel(FollowerTrend.label(point.date))
        .accessibilityValue(description(point))
    }
    .environment(\.timeZone, FollowerTrend.zone)
    .chartYScale(domain: scale)
    .chartXAxis(.hidden)
    .chartYAxis {
      AxisMarks(position: .trailing, values: .automatic(desiredCount: 3)) { mark in
        if let value = mark.as(Double.self), value.rounded() == value {
          AxisGridLine().foregroundStyle(Palette.line)
          AxisValueLabel { Text(value.formatted(.number)) }
        }
      }
    }
    .frame(height: 136)
    .padding(.vertical, 6)
  }

  private func description(_ point: FollowerTrend.Point) -> String {
    let total = "\(point.total.formatted(.number)) followers"
    guard let change = point.dailyChange else { return total }
    return total + ", " + InsightsWords.net(change) + " since the previous day"
  }
}
