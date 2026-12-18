import SwiftUI

/// One post's numbers: only what this post really has, each with where it came from, her read
/// when the data supports one, and what the platform doesn't share.
struct PostNumbersView: View {
  let post: AnalyticsPost

  var body: some View {
    if let scope = AnalyticsScope.current {
      PostNumbersScreen(post: post).id([scope, post.id, post.platform, post.url])
    } else {
      NoAccountNote()
    }
  }
}

private struct PostNumbersScreen: View {
  let post: AnalyticsPost
  @State private var openingDraft = false
  @State private var draftUnavailable = false
  @State private var previewPromoted: Bool?
  @State private var data: Live<PostNumbers?>
  @Environment(\.openURL) private var openURL
  @Environment(\.dynamicTypeSize) private var typeSize

  init(post: AnalyticsPost) {
    self.post = post
    _data = State(initialValue: Live<PostNumbers?>("ui:post", args: ["id": post.id]))
  }

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 24) {
        switch data.state {
        case .loading: SkeletonRows(count: 3)
        case .failed(let m): ErrorNote(message: m)
        case .value(nil): EmptyNote(text: "This post isn't available any more.")
        case .value(let n?) where n.matches(post):
          TimelineView(.periodic(from: .now, by: 60)) { time in
            let reading = PostReading(n, now: time.date, promoted: previewPromoted)
            VStack(alignment: .leading, spacing: 22) {
              header(reading)
              if n.platform == "tiktok" {
                PromotionControl(post: n, promoted: reading.promoted) { next in
                  if Fixtures.enabled { previewPromoted = next }
                }
              }
              PostMetrics(reading: reading)
            }
          }
        case .value: EmptyNote(text: "This post is no longer available on this account.")
        }
      }
      .padding(20)
      .padding(.bottom, 100)
    }
    .background(Palette.ground.ignoresSafeArea())
    .navigationTitle(Format.day(post.createTime))
    .navigationBarTitleDisplayMode(.inline)
    .toolbar {
      ToolbarItem(placement: .topBarTrailing) {
        Button {
          openingDraft = true
          Task {
            defer { openingDraft = false }
            draftUnavailable = !(await Actions.askMaya(kind: "post", id: post.id))
          }
        } label: {
          Label("Text Maya", systemImage: "message")
        }
        .disabled(openingDraft)
        .accessibilityHint("Opens a draft in Messages. You choose what to send.")
        .accessibilityIdentifier("post.ask")
      }
    }
    .alert("Couldn’t open Messages", isPresented: $draftUnavailable) {
      Button("OK", role: .cancel) {}
    } message: {
      Text("Open Messages and text Maya about this post.")
    }
    .task { await data.run() }
  }

  private func header(_ reading: PostReading) -> some View {
    let post = reading.post
    let layout = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 14))
      : AnyLayout(HStackLayout(alignment: .bottom, spacing: 16))
    return layout {
      Button {
        guard !Fixtures.enabled, let url = URL(string: post.url), url.scheme == "https",
              ["www.tiktok.com", "tiktok.com", "m.tiktok.com"].contains(url.host ?? "") else { return }
        openURL(url)
      } label: {
        PostCover(url: post.url, stored: post.cover, cornerRadius: 16) { _ in
          Image(systemName: "play.fill").font(.title3).foregroundStyle(.white)
            .frame(width: 44, height: 44).background(.ultraThinMaterial, in: Circle())
        }
        .frame(width: 104, height: 185)
      }
      .disabled(Fixtures.enabled)
      .accessibilityLabel("Open the post in TikTok")
      VStack(alignment: .leading, spacing: 8) {
        PlatformBadge(platform: post.platform)
        if let headline = reading.headline {
          Text(Format.count(headline.value))
            .font(.system(size: 42, weight: .bold, design: .rounded).monospacedDigit())
            .foregroundStyle(Palette.ink)
            .accessibilityIdentifier("analytics.post.count")
          Text(headline.what == "reach" ? "people reached" : "views")
            .font(MayaFont.callout).foregroundStyle(Palette.muted)
          Label(reading.source, systemImage: headline.basis == "connected" ? "checkmark.seal" : "globe")
            .font(MayaFont.caption).foregroundStyle(Palette.muted)
        } else {
          Text("Count unavailable").font(MayaFont.headline).foregroundStyle(Palette.ink)
        }
        if reading.promoted { Chip(text: "Promoted", color: Palette.muted) }
        else if let multiple = reading.comparison {
          Chip(text: "\(Format.multiple(multiple.value)) your normal \(multiple.basis)",
               color: multiple.value >= 1.5 ? Palette.ok : Palette.purple)
        }
      }
    }
  }
}

/// The breakdown has its own source. A newer public headline can coexist
/// with a connected reading for the same post.
struct PostMetrics: View {
  let reading: PostReading
  @Environment(\.dynamicTypeSize) private var typeSize

  var body: some View {
    let post = reading.post
    let tiles = MetricTile.tiles(for: reading)
    VStack(alignment: .leading, spacing: 22) {
      if !tiles.isEmpty {
        Card(padding: 18) {
          if reading.headline?.basis != "connected", reading.connected != nil, let stamp = post.connectedAsOf {
            SectionHeader(text: "Account · \(AnalyticsEvidence.date(stamp))").padding(.bottom, 6)
          } else if reading.headline == nil, reading.publicAvailable {
            SectionHeader(text: "Public · \(AnalyticsEvidence.date(post.publicAsOf))").padding(.bottom, 6)
          }
          LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 12, alignment: .topLeading),
                                   count: typeSize.isAccessibilitySize ? 1 : 2), spacing: 20) {
            ForEach(tiles) { tile in
              let highlight = tile.id == "retentionAt3s"
              VStack(alignment: .leading, spacing: 5) {
                Text(tile.value).font(.title3.weight(.bold).monospacedDigit())
                  .foregroundStyle(highlight ? Palette.purple : Palette.ink)
                Text(tile.label).font(MayaFont.caption).foregroundStyle(Palette.muted)
                  .fixedSize(horizontal: false, vertical: true)
              }
              .frame(maxWidth: .infinity, alignment: .leading)
              .accessibilityElement(children: .combine)
              .accessibilityIdentifier("analytics.metric." + tile.id)
            }
          }
        }
      }
      if !reading.sources.isEmpty || !reading.viewers.isEmpty {
        Card {
          if !reading.sources.isEmpty { ShareBars(title: "View sources", shares: reading.sources) }
          if !reading.viewers.isEmpty {
            if !reading.sources.isEmpty { Divider().padding(.vertical, 5) }
            ShareBars(title: "Who watched", shares: reading.viewers)
          }
        }
      }

      if let insight = reading.insight {
        note(insight)
      } else if reading.comparison != nil, let shape = post.shape, let words = ShapeWords.text(shape) {
        Label(words, systemImage: shape == "spike" ? "bolt.fill" : "clock")
          .font(MayaFont.callout).foregroundStyle(Palette.ink)
      }

      if !post.caption.isEmpty {
        Text(post.caption).font(MayaFont.callout).foregroundStyle(Palette.muted)
          .accessibilityLabel("Caption: " + post.caption)
      }
    }
  }

  private func note(_ text: String) -> some View {
    Text(text).font(MayaFont.body).foregroundStyle(Palette.ink)
      .fixedSize(horizontal: false, vertical: true)
      .padding(16)
      .frame(maxWidth: .infinity, alignment: .leading)
      .background(Palette.wash, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
  }

}

struct MetricTile: Identifiable {
  let id: String
  let value: String
  let label: String

  static func tiles(for post: PostNumbers) -> [MetricTile] { tiles(for: PostReading(post)) }

  static func tiles(for reading: PostReading) -> [MetricTile] {
    let post = reading.post
    guard reading.connected != nil || reading.publicAvailable else { return [] }
    let source = reading.connected ?? post.publicCounts
    var result: [MetricTile] = []
    func add(_ id: String, _ label: String, _ value: String) {
      result.append(MetricTile(id: id, value: value, label: label))
    }
    func count(_ id: String, _ label: String) {
      guard let value = AnalyticsEvidence.count(source[id] ?? nil) else { return }
      if reading.headline?.what == id && reading.headline?.value == value { return }
      add(id, label, Format.count(value))
    }

    if let share = reading.threeSeconds {
      add("retentionAt3s", "still watching at 3s", AnalyticsEvidence.percent(share))
    }
    if let connected = reading.connected, post.contentType == "video" {
      if let share = connected["completionRate"] ?? nil, share > 0, share <= 1 {
        add("completion", "watched to the end", AnalyticsEvidence.percent(share))
      }
      if let ms = connected["avgWatchMs"] ?? nil, ms.isFinite, ms > 0 {
        let seconds = (ms / 1000).formatted(.number.precision(.fractionLength(0...1)))
        add("averageWatch", "average watch time", ms < 100 ? "<0.1s" : seconds + "s")
      }
    }
    if reading.connected != nil {
      count("reach", "people reached")
      count("impressions", "times shown")
      if let follows = source["follows"] ?? nil, follows > 0 { count("follows", "new followers") }
      count("profileViews", "profile visits")
    }
    count("views", "views")
    count("likes", "likes")
    count("comments", "comments")
    count("shares", "shares")
    count("saves", "saves")

    if reading.connected != nil, let reach = AnalyticsEvidence.count(source["reach"] ?? nil), reach > 0 {
      if let perPerson = post.derived?.distribution, perPerson.isFinite, perPerson > 0 {
        add("perPerson", "views per person", perPerson.formatted(.number.precision(.fractionLength(1))))
      }
      if let rate = post.derived?.engagementPerReach, rate.isFinite, rate >= 0 {
        add("engaged", "interactions per 100 reached",
            (rate * 100).formatted(.number.precision(.fractionLength(0...1))))
      }
    }
    return result
  }
}

enum ShapeWords {
  static func text(_ shape: String) -> String? {
    switch shape {
    case "early": "Less than two days old. This comparison can still change."
    case "spike": "Most views came in the first two days."
    case "slow_burn": "A large share of views came after the first week."
    case "steady": "Views arrived steadily across readings."
    default: nil
    }
  }
}

struct ShareBars: View {
  let title: String
  let shares: [PostNumbers.Share]
  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      SectionHeader(text: title)
      ForEach(shares, id: \.self) { share in
        VStack(spacing: 6) {
          HStack(alignment: .firstTextBaseline) {
            Text(share.label).font(MayaFont.callout).fixedSize(horizontal: false, vertical: true)
            Spacer()
            Text(AnalyticsEvidence.percent(share.share)).font(.callout.weight(.semibold).monospacedDigit())
              .fixedSize()
          }
          .foregroundStyle(Palette.ink)
          GeometryReader { geometry in
            Capsule().fill(Palette.wash)
              .overlay(alignment: .leading) {
                Capsule().fill(Palette.purple).frame(width: geometry.size.width * share.share)
              }
          }
          .frame(height: 6)
          .accessibilityHidden(true)
        }
        .padding(.vertical, 3)
        .accessibilityElement(children: .combine)
      }
    }
  }
}
