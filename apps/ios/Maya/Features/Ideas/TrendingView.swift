import SwiftUI

/// Trends carry a filming recipe and sometimes a reference. The query doesn't
/// include a timestamped performance sample, so we don't imply a growth rate.
struct TrendingList: View {
  let trends: [Trend]
  let open: (Trend) -> Void

  var body: some View {
    if trends.isEmpty {
      EmptyNote(text: "No trend picks for you right now.")
    } else {
      LazyVStack(alignment: .leading, spacing: 14) {
        ForEach(trends) { trend in
          Button { open(trend) } label: { TrendRow(trend: trend) }
            .buttonStyle(PressableStyle())
            .accessibilityIdentifier("ideas.trend.\(trend.id)")
        }
      }
    }
  }
}

private struct TrendRow: View {
  let trend: Trend
  @Environment(\.dynamicTypeSize) private var typeSize

  var body: some View {
    HStack(alignment: .top, spacing: 14) {
      if !typeSize.isAccessibilitySize, let example = trend.examples.first, PostPreview.publicURL(example.url) != nil {
        PostCover(url: example.url, stored: example.cover, cornerRadius: 14)
          .frame(width: 78, height: 124).accessibilityHidden(true)
      }
      VStack(alignment: .leading, spacing: 8) {
        Text(trend.hook).font(MayaFont.headline).foregroundStyle(Palette.ink)
          .fixedSize(horizontal: false, vertical: true)
        if let preview = trend.preview {
          Text(preview).font(MayaFont.callout).foregroundStyle(Palette.muted)
            .lineLimit(typeSize.isAccessibilitySize ? nil : 2)
        }
        Label(trend.solo ? "Film solo" : "Film with a friend", systemImage: trend.solo ? "person" : "person.2")
          .font(.subheadline.weight(.medium)).foregroundStyle(Palette.purple)
      }
      Spacer(minLength: 0)
      Image(systemName: "chevron.right").font(.caption.weight(.bold)).foregroundStyle(Palette.muted)
        .accessibilityHidden(true)
    }
    .padding(16).multilineTextAlignment(.leading)
    .background(Palette.panel, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
    .overlay(RoundedRectangle(cornerRadius: 20, style: .continuous).stroke(Palette.line))
    .accessibilityElement(children: .combine)
  }
}

extension Trend {
  var shots: [String] {
    beats.map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }
  }

  var preview: String? {
    (shots + [what]).first { !$0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && $0 != hook }
  }

  var formatText: String? {
    let text = what.trimmingCharacters(in: .whitespacesAndNewlines)
    return text.isEmpty || text == hook || text == onScreenText || shots.contains(text) ? nil : text
  }
}

struct TrendDetailView: View {
  let trend: Trend
  @State private var saved: Bool
  @State private var saving = false
  @State private var failed = false

  init(trend: Trend) {
    self.trend = trend
    _saved = State(initialValue: trend.ideaId != nil)
  }

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 24) {
        VStack(alignment: .leading, spacing: 9) {
          Text(trend.hook).font(MayaFont.title).foregroundStyle(Palette.ink)
            .fixedSize(horizontal: false, vertical: true).accessibilityAddTraits(.isHeader)
          let people = trend.solo ? "Film solo" : "Film with a friend"
          let length = BriefExtras.durationLabel(trend.lengthSec)
          Label([people, length].compactMap { $0 }.joined(separator: " · "),
                systemImage: trend.solo ? "person" : "person.2")
            .font(MayaFont.callout).foregroundStyle(Palette.muted)
        }
        if !trend.shots.isEmpty {
          VStack(alignment: .leading, spacing: 12) {
            SectionHeader(text: "How to film it")
            VideoShotList(shots: trend.shots, kind: "trend")
          }
        }
        VStack(alignment: .leading, spacing: 12) {
          if let format = trend.formatText { Text(format).font(MayaFont.body) }
          if let text = trend.onScreenText, !text.isEmpty, text != trend.hook {
            Label(text, systemImage: "textformat").font(MayaFont.body).textSelection(.enabled)
          }
          if !trend.sound.isEmpty {
            Label(trend.sound, systemImage: "music.note").font(MayaFont.callout).foregroundStyle(Palette.muted)
          }
          if let example = trend.trendText, !example.isEmpty, example != trend.onScreenText,
             example != trend.hook, example != trend.what {
            DisclosureGroup("Example text") {
              Text(example).font(MayaFont.callout).foregroundStyle(Palette.muted)
                .frame(maxWidth: .infinity, alignment: .leading).padding(.top, 8)
            }
            .font(MayaFont.headline).frame(minHeight: 44)
          }
        }
        ForEach(Array(trend.examples.enumerated()), id: \.offset) { _, example in
          if let url = PostPreview.publicURL(example.url) {
            Link(destination: url) {
              HStack(spacing: 14) {
                PostCover(url: example.url, stored: example.cover, cornerRadius: 12)
                  .frame(width: 50, height: 72).accessibilityHidden(true)
                Text(example.handle.isEmpty ? "Watch the example" : "Watch \(example.handle)")
                  .font(MayaFont.headline)
                Spacer()
                Image(systemName: "arrow.up.right")
              }
              .foregroundStyle(Palette.purple)
            }
          }
        }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
      .padding(20).foregroundStyle(Palette.ink)
    }
    .background(Palette.ground.ignoresSafeArea())
    .navigationTitle("Trend")
    .navigationBarTitleDisplayMode(.inline)
    .toolbar(.hidden, for: .tabBar)
    .safeAreaInset(edge: .bottom) { actionBar }
  }

  private var actionBar: some View {
    VStack(spacing: 10) {
      if saved {
        Label("In your ideas", systemImage: "checkmark.circle.fill")
          .font(MayaFont.headline).foregroundStyle(Palette.ok)
          .frame(maxWidth: .infinity, minHeight: 52)
      } else {
        if failed { Text("Couldn’t save this idea. Try again.").font(MayaFont.callout).foregroundStyle(Palette.err) }
        Button {
          guard !saving else { return }
          saving = true
          failed = false
          Task {
            saved = await Actions.saveTrend(trendId: trend.id)
            failed = !saved
            saving = false
          }
        } label: {
          VideoActionLabel(title: "Save to my ideas", icon: "bookmark", saving: saving)
        }
        .buttonStyle(PressableStyle()).disabled(saving)
        .accessibilityIdentifier("ideas.saveTrend")
      }
    }
    .padding(.horizontal, 20).padding(.vertical, 10).background(.bar)
  }
}
