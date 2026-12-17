import SwiftUI
import WidgetKit

/// Personal entries exist only for current grants on the medium and large sizes.
/// The dated neutral entry limits stale display if WidgetKit defers the next refresh.
struct Provider: TimelineProvider {
  func placeholder(in context: Context) -> MayaEntry {
    guard WidgetPrivacy.personalized(context.family) else { return WidgetPrivacy.neutral() }
    var sample = WidgetSamples.placeholder
    sample.sample = true
    return sample
  }

  func getSnapshot(in context: Context, completion: @escaping (MayaEntry) -> Void) {
    if context.isPreview {
      guard WidgetPrivacy.personalized(context.family) else { completion(WidgetPrivacy.neutral()); return }
      var sample = WidgetSamples.full()
      sample.sample = true
      completion(sample)
      return
    }
    Task { completion(await WidgetLoader().entry(for: context.family)) }
  }

  func getTimeline(in context: Context, completion: @escaping (Timeline<MayaEntry>) -> Void) {
    ShareStore.shared.purgeLegacy()
    guard WidgetPrivacy.personalized(context.family) else {
      completion(Timeline(entries: [WidgetPrivacy.neutral()], policy: .never))
      return
    }
    Task {
      let entry = await WidgetLoader().entry(for: context.family)
      let disconnected = entry.state == .signedOut && ShareStore.shared.activeID == nil
      let policy: TimelineReloadPolicy = disconnected ? .never : .after(.now.addingTimeInterval(30 * 60))
      completion(Timeline(entries: WidgetPrivacy.timeline(entry), policy: policy))
    }
  }
}

struct WidgetRoot: View {
  let entry: MayaEntry
  var blockFirst = false
  @Environment(\.widgetFamily) private var family
  @Environment(\.redactionReasons) private var redaction

  var body: some View {
    let visible = redaction.contains(.privacy) ? WidgetPrivacy.neutral() : WidgetPrivacy.visible(entry, family: family)
    MayaWidgetView(entry: visible, family: family, blockFirst: blockFirst)
      .privacySensitive(visible.state == .ready)
      .containerBackground(for: .widget) {
        MayaWidgetBackground(entry: visible, family: family, blockFirst: blockFirst)
          .privacySensitive(visible.state == .ready)
      }
  }
}

/// Kind kept from M6 so widgets people already placed keep working.
struct BestIdeaWidget: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: "ai.heymaya.best-idea", provider: Provider()) { entry in
      WidgetRoot(entry: entry)
    }
    .configurationDisplayName("Maya")
    .description("Open your ideas. Medium and large also show a pick, upcoming shoots and recent posts.")
    .supportedFamilies([.systemSmall, .systemMedium, .systemLarge, .accessoryRectangular, .accessoryCircular, .accessoryInline])
  }
}

struct NextShootWidget: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: "ai.heymaya.next-shoot", provider: Provider()) { entry in
      WidgetRoot(entry: entry, blockFirst: true)
    }
    .configurationDisplayName("Next shoot")
    .description("Open Today to plan your next shoot.")
    .supportedFamilies([.systemSmall, .accessoryRectangular, .accessoryInline])
  }
}

@main
struct MayaWidgets: WidgetBundle {
  var body: some Widget {
    BestIdeaWidget()
    NextShootWidget()
  }
}
