import Charts
import SwiftUI

/// A new sign-in receives new subscriptions and fresh view state, including
/// when the same person signs out and back in.
enum AnalyticsScope {
  @MainActor static var current: String? {
    Fixtures.enabled ? "preview" : MayaAuthProvider.confirmedSession?.binding
  }
}

struct AnalyticsView: View {
  var body: some View {
    if let scope = AnalyticsScope.current { AnalyticsScreen().id(scope) }
    else { NoAccountNote() }
  }
}

private struct AnalyticsScreen: View {
  @State private var data = Live<Analytics?>("ui:analytics")

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 26) {
        switch data.state {
        case .loading: SkeletonRows(count: 4)
        case .failed(let m): ErrorNote(message: m)
        case .value(nil): NoAccountNote()
        case .value(let a?): content(a)
        }
      }
      .padding(20)
      .padding(.bottom, 100)
    }
    .background(Palette.ground.ignoresSafeArea())
    .navigationTitle("Your numbers")
    .navigationBarTitleDisplayMode(.large)
    .navigationDestination(for: AnalyticsPost.self) { selected in
      if case .value(let current?) = data.state,
         let visible = current.visiblePosts.first(where: { $0.id == selected.id && $0.url == selected.url }) {
        PostNumbersView(post: visible)
      } else {
        EmptyNote(text: "This post is no longer available on this account.")
      }
    }
    .task { await data.run() }
  }

  @ViewBuilder
  private func content(_ a: Analytics) -> some View {
    // TikTok only (2026-11-13): an old Instagram connection shows nothing here.
    let accounts = a.accounts.filter { $0.platform == "tiktok" }
    TimelineView(.periodic(from: .now, by: 60)) { time in
      VStack(spacing: 12) {
        ForEach(accounts) { account in
          AccountCard(account: account, now: time.date)
          FollowerGrowthCard(account: account, now: time.date)
        }
      }
    }

    let posts = a.visiblePosts
    if let experiment = a.experiment,
       (experiment.shorter.postIds + experiment.longer.postIds).allSatisfy({ id in
         posts.contains { $0.id == id && !$0.headline.historical && $0.headline.validValue != nil }
       }) { ExperimentView(experiment: experiment, posts: posts) }
    if posts.isEmpty {
      EmptyNote(text: "No posts yet.")
    } else {
      VStack(alignment: .leading, spacing: 12) {
        SectionHeader(text: "Recent posts")
        if posts.contains(where: { $0.comparison != nil }) {
          PostsChart(posts: posts)
        }
        LazyVGrid(columns: [GridItem(.flexible(), spacing: 10), GridItem(.flexible(), spacing: 10), GridItem(.flexible(), spacing: 10)], spacing: 10) {
          ForEach(posts) { p in
            NavigationLink(value: p) { AnalyticsTile(post: p) }.buttonStyle(PressableStyle())
          }
        }
      }
    }

  }
}

struct AccountCard: View {
  let account: AnalyticsAccount
  var now: Date = .now
  @Environment(\.dynamicTypeSize) private var typeSize
  @State private var showSetup = false
  var body: some View {
    VStack(alignment: .leading, spacing: 12) {
      header
      if let setup = account.setup {
        Button { showSetup = true } label: {
          HStack(spacing: 8) {
            Image(systemName: setup.needed ? "exclamationmark.circle.fill" : "lightbulb").foregroundStyle(setup.needed ? Palette.warn : Palette.purple)
            Text(setup.title).font(MayaFont.callout.weight(.semibold)).foregroundStyle(Palette.ink).multilineTextAlignment(.leading)
            Spacer()
            Image(systemName: "chevron.right").font(.caption).foregroundStyle(Palette.muted)
          }
        }.buttonStyle(.plain)
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .padding(16)
    .background(Palette.panel, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
    .overlay(RoundedRectangle(cornerRadius: 20, style: .continuous).stroke(Palette.line))
    .sheet(isPresented: $showSetup) { if let setup = account.setup { AccountSetupSheet(platform: account.platform, setup: setup) } }
  }

  private var header: some View {
    let layout = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 12))
      : AnyLayout(HStackLayout(spacing: 14))
    return layout {
      VStack(alignment: .leading, spacing: 6) {
        PlatformBadge(platform: account.platform)
        Text(account.handle.map { "@\($0)" } ?? "Your account").font(MayaFont.headline).foregroundStyle(Palette.ink)
        Text(account.hasAccess ? "Connected" : account.needsReconnect ? "Needs reconnecting" : "Public numbers only")
          .font(MayaFont.caption).foregroundStyle(account.hasAccess ? Palette.ok : Palette.muted)
      }
      if !typeSize.isAccessibilitySize { Spacer() }
      VStack(alignment: typeSize.isAccessibilitySize ? .leading : .trailing, spacing: 4) {
        if let f = account.latestFollowers(at: now), let stamp = account.followersAsOf {
          Text(Format.count(f)).font(.title2.weight(.bold).monospacedDigit()).foregroundStyle(Palette.ink)
          Text("followers").font(MayaFont.caption).foregroundStyle(Palette.muted)
          Text("Checked \(Format.ago(stamp, now: now))").font(MayaFont.caption).foregroundStyle(Palette.muted)
        } else {
          Text("No recent follower count").font(MayaFont.caption).foregroundStyle(Palette.muted)
        }
      }
    }
  }
}

/// A1: how to switch, step by step, with a button straight into the app.
struct AccountSetupSheet: View {
  let platform: String
  let setup: AccountSetup
  @Environment(\.dismiss) private var dismiss
  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: 18) {
          PlatformBadge(platform: platform)
          Text(setup.title).font(.title2.weight(.bold)).foregroundStyle(Palette.ink)
          Text(setup.why).font(MayaFont.callout).foregroundStyle(Palette.muted)
          VStack(alignment: .leading, spacing: 12) {
            ForEach(Array(setup.steps.enumerated()), id: \.offset) { i, step in
              HStack(alignment: .top, spacing: 12) {
                Text("\(i + 1)").font(.callout.weight(.bold).monospacedDigit()).foregroundStyle(.white)
                  .frame(width: 26, height: 26).background(Palette.purple, in: Circle())
                Text(step).font(MayaFont.callout).foregroundStyle(Palette.ink)
              }
            }
          }
          if let url = URL(string: "snssdk1233://") {
            Link(destination: url) { Label("Open TikTok", systemImage: "arrow.up.forward.app").frame(maxWidth: .infinity) }
              .buttonStyle(.borderedProminent).tint(Palette.purple).padding(.top, 6)
          }
        }.padding(20)
      }
      .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
    }
    .presentationDetents([.medium, .large])
  }
}

/// Each post against your normal (1×), so one viral post doesn't flatten the rest. Capped at
/// 5× with the real multiple labelled on top; posts without a multiple are left out, not faked.
struct PostsChart: View {
  let posts: [AnalyticsPost]
  private let cap = 5.0

  var body: some View {
    let ordered = posts.sorted { $0.createTime < $1.createTime }
      .compactMap { post in post.comparison.map { (post: post, multiple: $0.value) } }.suffix(14)
    VStack(alignment: .leading, spacing: 8) {
      Chart {
        ForEach(Array(ordered.enumerated()), id: \.element.post.id) { i, item in
          let m = item.multiple
          let p = item.post
          BarMark(x: .value("Post", String(i)), y: .value("× your normal", min(m, cap)), width: .ratio(0.6))
            .foregroundStyle(m >= 1 ? Palette.purple : Palette.purple.opacity(0.25))
            .clipShape(RoundedRectangle(cornerRadius: 3))
            // VoiceOver reads the date and the REAL multiple, never the bar index or the 5× cap.
            .accessibilityLabel(Format.day(p.createTime))
            .accessibilityValue("\(Format.count(m)) times your normal \(p.headline.what)")
            .annotation(position: .top, spacing: 2) {
              if m >= cap {
                Text(Format.count(m) + "×").font(.system(size: 9, weight: .bold)).foregroundStyle(Palette.purple)
                  .fixedSize().rotationEffect(.degrees(-35))
              }
            }
        }
        RuleMark(y: .value("Your normal", 1))
          .lineStyle(StrokeStyle(lineWidth: 1.5))
          .foregroundStyle(Palette.ink.opacity(0.25))
      }
      .chartXAxis(.hidden)
      .chartYScale(domain: 0...cap + 0.6)
      .chartYAxis { AxisMarks(position: .trailing, values: [1, 2, 5]) { v in
        AxisValueLabel {
          if let n = v.as(Double.self) {
            Text(n == 1 ? "normal" : "\(Int(n))×").font(.caption2.weight(n == 1 ? .semibold : .regular))
          }
        }
      } }
      .frame(height: 170)
      Text("Oldest first. Dark bars meet or beat your usual results.")
        .font(MayaFont.caption).foregroundStyle(Palette.muted)
    }
    .padding(14)
    .background(Palette.panel, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
  }
}

struct AnalyticsTile: View {
  let post: AnalyticsPost
  var body: some View {
    PostCover(url: post.url, stored: post.cover, cornerRadius: 12) { _ in
      ZStack(alignment: .bottomLeading) {
        CoverScrim()
        PlatformMark(platform: post.platform).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topTrailing).padding(6)
        VStack(alignment: .leading, spacing: 2) {
          if post.promoted == true {
            Text("Promoted").font(.caption2.weight(.semibold))
          } else if let m = post.comparison {
            Text(Format.multiple(m.value)).font(.caption2.weight(.bold).monospacedDigit())
              .padding(.horizontal, 5).padding(.vertical, 2)
              .background(m.value >= 1.5 ? Palette.ok : .black.opacity(0.35), in: Capsule())
          }
          if let count = post.headline.validValue {
            Text(Format.count(count)).font(.subheadline.weight(.bold).monospacedDigit())
            Text(post.headline.historical ? post.headline.source :
              post.headline.basis == "public" ? "Public views" : post.headline.what == "reach" ? "Reach" : "Account views")
              .font(.caption2.weight(.medium))
          } else {
            Text("Count unavailable").font(.caption2.weight(.medium))
          }
        }
        .foregroundStyle(.white)
        .padding(7)
        .dynamicTypeSize(...DynamicTypeSize.large)
      }
    }
    .aspectRatio(9 / 16, contentMode: .fit)
    .accessibilityLabel(Format.day(post.createTime))
    .accessibilityValue(post.headline.validValue.map {
      "\(Format.count($0)) \(post.headline.what == "reach" ? "people reached" : "views"), \(post.headline.source)"
    } ?? "Count unavailable")
  }
}

/// A small TikTok glyph for covers.
struct PlatformMark: View {
  let platform: String
  var body: some View {
    Image(systemName: "music.note")
      .font(.system(size: 10, weight: .bold))
      .foregroundStyle(.white)
      .frame(width: 22, height: 22)
      .background(.black.opacity(0.55), in: Circle())
      .accessibilityLabel("TikTok")
  }
}
