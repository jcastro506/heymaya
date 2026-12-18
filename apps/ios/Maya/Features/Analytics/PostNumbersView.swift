import SwiftUI

/// One post's numbers: only what this post really has, each with where it came from, her read
/// when the data supports one, and what the platform doesn't share.
struct PostNumbersView: View {
  let post: AnalyticsPost
  @State private var openingDraft = false
  @State private var draftUnavailable = false
  @State private var previewPromoted: Bool?
  @State private var data: Live<PostNumbers?>
  @Environment(\.openURL) private var openURL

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
        case .value(let n?):
          let promoted = previewPromoted ?? n.promoted ?? false
          header(n, promoted: promoted)
          if n.platform == "tiktok" {
            PromotionControl(post: n, promoted: promoted) { next in
              if Fixtures.enabled { previewPromoted = next }
            }
          }
          numbers(n, promoted: promoted)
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

  private func header(_ post: PostNumbers, promoted: Bool) -> some View {
    HStack(alignment: .bottom, spacing: 16) {
      Button { if let u = URL(string: post.url) { openURL(u) } } label: {
        PostCover(url: post.url, stored: post.cover, cornerRadius: 16) { _ in
          Image(systemName: "play.fill").font(.title3).foregroundStyle(.white)
            .frame(width: 44, height: 44).background(.ultraThinMaterial, in: Circle())
        }
        .frame(width: 120, height: 213)
      }
      .accessibilityLabel("Open the post")
      VStack(alignment: .leading, spacing: 8) {
        PlatformBadge(platform: post.platform)
        Text(Format.count(post.headline.value))
          .font(.system(size: 44, weight: .bold, design: .rounded).monospacedDigit())
          .foregroundStyle(Palette.ink)
        Text(post.headline.what == "reach" ? "people reached" : "views").font(MayaFont.callout).foregroundStyle(Palette.muted)
        if promoted { Chip(text: "Promoted", color: Palette.muted) }
        else if let m = post.multiple {
          Chip(text: "\(Format.multiple(m.value)) your normal \(m.basis == "reach" ? "reach" : "views")", color: m.value >= 1.5 ? Palette.ok : m.value < 0.7 ? Palette.warn : Palette.purple)
        }
        BasisLabel(basis: post.headline.basis, asOfHours: post.headline.asOfHours)
      }
    }
  }

  @ViewBuilder
  private func numbers(_ n: PostNumbers, promoted: Bool) -> some View {
    let tiles = MetricTile.tiles(for: n)
    if !tiles.isEmpty {
      VStack(alignment: .leading, spacing: 12) {
        SectionHeader(text: n.connected != nil ? "From your connected account" : "Public counts")
        LazyVGrid(columns: [GridItem(.flexible(), spacing: 10), GridItem(.flexible(), spacing: 10)], spacing: 10) {
          ForEach(tiles) { t in
            VStack(alignment: .leading, spacing: 4) {
              Text(t.value).font(.title3.weight(.bold).monospacedDigit()).foregroundStyle(Palette.ink)
              Text(t.label).font(MayaFont.caption).foregroundStyle(Palette.muted)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(14)
            .background(Palette.panel, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).stroke(Palette.line))
          }
        }
      }
    }

    if let sources = n.viewSources, !sources.isEmpty { ShareBars(title: "Where the views came from", shares: sources) }
    if let types = n.viewerTypes, !types.isEmpty { ShareBars(title: "Who watched", shares: types) }

    VStack(alignment: .leading, spacing: 12) {
      SectionHeader(text: "Her take")
      HStack(alignment: .top, spacing: 12) {
        FlowerMark(size: 24)
        Text(promoted ? "These totals may include paid views. I can’t separate them from organic views here." : n.read ?? "Views alone can’t tell us why a video took off or where people stopped watching.")
          .font(MayaFont.body).foregroundStyle(n.read == nil ? Palette.muted : Palette.ink)
          .fixedSize(horizontal: false, vertical: true)
      }
      .padding(16)
      .frame(maxWidth: .infinity, alignment: .leading)
      .background(Palette.wash, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
    }

    if !promoted, let shape = n.shape, let words = ShapeWords.text(shape) {
      Label(words, systemImage: shape == "slow_burn" ? "chart.line.uptrend.xyaxis" : shape == "spike" ? "bolt.fill" : "clock")
        .font(MayaFont.callout).foregroundStyle(Palette.ink)
        .padding(14).frame(maxWidth: .infinity, alignment: .leading)
        .background(Palette.panel, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
    }

    if !n.cannotKnow.isEmpty {
      VStack(alignment: .leading, spacing: 10) {
        SectionHeader(text: "What TikTok doesn't show")
        ForEach(n.cannotKnow, id: \.self) { line in
          Label(line.prefix(1).uppercased() + line.dropFirst(), systemImage: "eye.slash")
            .font(MayaFont.callout).foregroundStyle(Palette.muted)
        }
      }
    }

    if !n.caption.isEmpty {
      VStack(alignment: .leading, spacing: 8) {
        SectionHeader(text: "Caption")
        Text(n.caption).font(MayaFont.callout).foregroundStyle(Palette.ink)
      }
    }
  }
}

struct BasisLabel: View {
  let basis: String
  let asOfHours: Double?
  var body: some View {
    Label(basis == "connected" ? "From your account\(asOfHours.map { ", \(Int($0))h ago" } ?? "")" : "Public count",
          systemImage: basis == "connected" ? "checkmark.seal" : "globe")
      .font(MayaFont.caption).foregroundStyle(Palette.muted)
  }
}

/// Only the numbers a post really has, in words a creator uses. Never a zero for "not given".
struct MetricTile: Identifiable {
  let id: String
  let value: String
  let label: String

  static func tiles(for n: PostNumbers) -> [MetricTile] {
    let source: [String: Double?] = n.connected ?? n.publicCounts
    func v(_ k: String) -> Double? { source[k] ?? nil }
    var out: [MetricTile] = []
    func add(_ key: String, _ label: String, _ value: String?) { if let value { out.append(MetricTile(id: key, value: value, label: label)) } }
    add("reach", "people reached", v("reach").map(Format.count))
    add("views", "views", v("views").map(Format.count))
    add("impressions", "times shown", v("impressions").map(Format.count))
    add("likes", "likes", v("likes").map(Format.count))
    add("comments", "comments", v("comments").map(Format.count))
    add("shares", "shares", v("shares").map(Format.count))
    add("saves", "saves", v("saves").map(Format.count))
    add("follows", "new followers", v("follows").map(Format.count))
    add("retention", "watched on average", n.derived?.retention.map { "\(Int(($0 * 100).rounded()))%" })
    add("skip", "left in the first 3s", v("skipRatePct").map { "\(Int($0.rounded()))%" })
    add("completion", "watched to the end", v("completionRate").map { "\(Int(($0 * 100).rounded()))%" })
    add("profileViews", "profile visits from it", v("profileViews").map(Format.count))
    add("perPerson", "views per person", n.derived?.distribution.map { $0.formatted(.number.precision(.fractionLength(1))) })
    add("engaged", "engaged per person reached", n.derived?.engagementPerReach.map { "\(($0 * 100).formatted(.number.precision(.fractionLength(1))))%" })
    return out
  }
}

/// How a post's views arrived, from her readings over time (server: core/normal.shapeOf).
enum ShapeWords {
  static func text(_ shape: String) -> String? {
    switch shape {
    case "early": "Under two days old, still growing. Its multiple is \"so far\"."
    case "spike": "Most of its views came in the first two days."
    case "slow_burn": "A big share of its views came after the first week, likely search or a resurfacing."
    case "steady": "Its views came in steadily."
    default: nil // not enough readings yet: say nothing rather than guess
    }
  }
}


/// A1: a labelled share list (fractions 0-1) as simple bars. Only what TikTok reported.
struct ShareBars: View {
  let title: String
  let shares: [PostNumbers.Share]
  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      SectionHeader(text: title)
      VStack(spacing: 8) {
        ForEach(shares, id: \.self) { s in
          HStack(spacing: 10) {
            Text(s.label).font(MayaFont.callout).foregroundStyle(Palette.ink).frame(width: 130, alignment: .leading)
            GeometryReader { g in
              Capsule().fill(Palette.purple.opacity(0.85)).frame(width: max(4, g.size.width * s.share), height: 10)
                .frame(maxHeight: .infinity, alignment: .center)
            }.frame(height: 18)
            Text("\(Int((s.share * 100).rounded()))%").font(.callout.weight(.semibold).monospacedDigit()).foregroundStyle(Palette.ink).frame(width: 44, alignment: .trailing)
          }
          .accessibilityElement(children: .combine)
        }
      }
      .padding(14)
      .background(Palette.panel, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
      .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).stroke(Palette.line))
    }
  }
}
