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
        Text(trend.what).font(MayaFont.callout).foregroundStyle(Palette.muted)
          .lineLimit(typeSize.isAccessibilitySize ? nil : 3)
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
        VStack(alignment: .leading, spacing: 10) {
          SectionHeader(text: "Your version")
          Text(trend.hook).font(.system(.title, design: .rounded).bold()).foregroundStyle(Palette.ink)
            .fixedSize(horizontal: false, vertical: true)
          if let text = trend.onScreenText, !text.isEmpty, text != trend.hook {
            Label(text, systemImage: "textformat").font(MayaFont.body)
          }
          if let seconds = trend.lengthSec, seconds > 0, seconds <= 86_400 {
            Label("\(Int(seconds)) seconds", systemImage: "timer").font(MayaFont.callout)
          }
          Label(trend.solo ? "Film solo" : "Film with a friend", systemImage: trend.solo ? "person" : "person.2")
            .font(MayaFont.callout).foregroundStyle(Palette.muted)
        }
        VStack(alignment: .leading, spacing: 12) {
          SectionHeader(text: "The format")
          Text(trend.what).font(MayaFont.body)
          if !trend.sound.isEmpty {
            Label(trend.sound, systemImage: "music.note").font(MayaFont.callout)
          }
          if let example = trend.trendText, !example.isEmpty, example != trend.onScreenText {
            Text("Example text from the trend").font(MayaFont.callout.weight(.semibold))
            Text(example).font(MayaFont.callout).foregroundStyle(Palette.muted)
          }
        }
        .padding(17).frame(maxWidth: .infinity, alignment: .leading)
        .background(Palette.wash, in: RoundedRectangle(cornerRadius: 20, style: .continuous))

        if !trend.beats.isEmpty {
          SectionHeader(text: "How to film it")
          ForEach(Array(trend.beats.enumerated()), id: \.offset) { i, beat in
            HStack(alignment: .top, spacing: 12) {
              Text("\(i + 1)").font(MayaFont.headline).foregroundStyle(Palette.purple)
              Text(beat).font(MayaFont.body).fixedSize(horizontal: false, vertical: true)
            }.accessibilityElement(children: .combine)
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
