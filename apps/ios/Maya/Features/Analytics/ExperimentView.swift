import ConvexMobile
import SwiftUI

struct LengthExperiment: Decodable, Equatable {
  struct Group: Decodable, Equatable {
    let label: String
    let count: Double
    let median: Double
    let postIds: [String]
    let oldestRead: Double
  }
  let shorter: Group
  let longer: Group
  let change: String
  let measure: String
  let caution: String

  var hasEvidence: Bool {
    let all = shorter.postIds + longer.postIds
    return [shorter, longer].allSatisfy { $0.count >= 3 && $0.count == Double($0.postIds.count) && $0.median > 0 }
      && shorter.count == longer.count && Set(all).count == all.count
  }
}

struct ExperimentView: View {
  let experiment: LengthExperiment
  let posts: [AnalyticsPost]
  @State private var expanded = false

  var body: some View {
    if experiment.hasEvidence {
      Card(padding: 18) {
        Label("One thing to try", systemImage: "lightbulb")
          .font(MayaFont.headline).foregroundStyle(Palette.purple).accessibilityAddTraits(.isHeader)
        Text(experiment.change).font(MayaFont.headline).foregroundStyle(Palette.ink)
        Text(experiment.measure).font(MayaFont.body).foregroundStyle(Palette.ink)
        Divider().padding(.vertical, 4)
        Text("Median views per TikTok").font(MayaFont.callout.weight(.semibold))
        row(experiment.shorter)
        row(experiment.longer)
        Text(experiment.caution).font(MayaFont.callout).foregroundStyle(Palette.muted)
          .fixedSize(horizontal: false, vertical: true)
        DisclosureGroup("See the videos", isExpanded: $expanded) {
          VStack(alignment: .leading, spacing: 12) {
            Text("Recent videos, at least two days old, excluding those you marked as promoted. Counts checked in the last week.")
              .font(MayaFont.caption).foregroundStyle(Palette.muted)
            forGroup(experiment.shorter)
            forGroup(experiment.longer)
          }.padding(.top, 8)
        }.font(MayaFont.callout.weight(.medium))
      }
    }
  }

  private func row(_ group: LengthExperiment.Group) -> some View {
    HStack {
      Text("\(group.label) · \(Int(group.count)) posts").font(MayaFont.caption)
      Spacer()
      Text(Format.count(group.median)).font(MayaFont.headline.monospacedDigit())
    }.foregroundStyle(Palette.ink).accessibilityElement(children: .combine)
  }

  private func forGroup(_ group: LengthExperiment.Group) -> some View {
    VStack(alignment: .leading, spacing: 6) {
      Text(group.label).font(MayaFont.caption.weight(.semibold)).foregroundStyle(Palette.muted)
      ForEach(Array(group.postIds.enumerated()), id: \.element) { i, id in
        let post = posts.first { $0.id == id }
        NavigationLink {
          PostByIdView(id: id)
        } label: {
          HStack {
            Text(post.map { Format.day($0.createTime) } ?? "Video \(i + 1)")
            Spacer()
            Image(systemName: "chevron.right")
          }.frame(minHeight: 42).contentShape(Rectangle())
        }
      }
    }
  }
}

extension Actions {
  static func promotion(_ post: PostNumbers, on: Bool) async -> ProjectResult {
    if Fixtures.enabled { return ProjectResult(ok: true, body: "", ideaId: nil) }
    do {
      return try await convex.mutation("core/learning:promotion", with: [
        "id": post.id, "on": on, "revision": post.promotionRevision ?? 0,
      ])
    } catch {
      return ProjectResult(ok: false, body: "Couldn’t update this post. Please try again.", ideaId: nil)
    }
  }
}

struct PromotionControl: View {
  let post: PostNumbers
  let promoted: Bool
  let update: (Bool) -> Void
  @State private var pending = false
  @State private var error: String?

  var body: some View {
    Card {
      Toggle("I paid to promote this", isOn: Binding(get: { promoted }, set: { next in
        pending = true
        Task {
          defer { pending = false }
          let result = await Actions.promotion(post, on: next)
          error = result.ok ? nil : result.body
          if result.ok { update(next); Haptics.success() }
        }
      }))
      .font(MayaFont.headline).disabled(pending)
      .tint(Palette.purple).accessibilityIdentifier("post.promoted")
      Text(promoted ? "You’ll still see the counts here. Maya leaves this video out of your usual numbers."
        : "If you boosted this video, turn this on to leave it out of comparisons.")
        .font(MayaFont.caption).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true)
      if pending { ProgressView() }
      if let error { Text(error).font(MayaFont.callout).foregroundStyle(Palette.err) }
    }
  }
}
