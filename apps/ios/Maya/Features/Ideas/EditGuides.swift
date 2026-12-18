import ConvexMobile
import SwiftUI

struct EditRecord: Decodable, Identifiable, Equatable {
  let id: String
  let ideaId: String?
  let revision: Double
  let createdAt: Double
  let guide: Guide

  struct Guide: Decodable, Equatable {
    let title: String
    let kind: String
    let steps: [Step]
    let sourceCount: Double
    let unavailable: [Double]
    let omitted: Double
    let expiresAt: Double

    var label: String {
      switch kind {
      case "choose": "Maya’s pick"
      case "edit": steps.count > 1 ? "Cut order" : "Opening shot"
      default: "A moment to keep"
      }
    }

    var gaps: String? {
      var notes = [String]()
      if omitted > 0 { notes.append("Maya used the last four files. Send earlier ones separately.") }
      if !unavailable.isEmpty {
        let numbers = unavailable.compactMap { n -> String? in
          guard n > 0, n <= sourceCount, let index = Int(exactly: n) else { return nil }
          return String(index)
        }
        if numbers.count == unavailable.count {
          let list = numbers.joined(separator: ", ")
          notes.append("Couldn’t open \(numbers.count == 1 ? "clip" : "clips") \(list). Resend in Messages.")
        } else {
          notes.append("Some clips couldn’t open. Resend them in Messages.")
        }
      }
      return notes.isEmpty ? nil : notes.joined(separator: " ")
    }
  }

  struct Step: Decodable, Equatable {
    let scene: String
    let why: String
    let clip: Double
    let start: Double?
    let end: Double?

    /// Source numbering comes from the upload, independently of the proposed cut order.
    func sourceLabel(count: Double) -> String? {
      let number: String?
      if count > 1, count <= 4, clip >= 1, clip <= count, let index = Int(exactly: clip) {
        number = "Clip \(index)"
      } else {
        number = nil
      }
      let text = [number, range].compactMap { $0 }.joined(separator: " · ")
      return text.isEmpty ? nil : text
    }

    var range: String? {
      guard let start, let end, start >= 0, end > start, end <= 3600 else { return nil }
      func clock(_ seconds: Double) -> String {
        let ticks = Int((seconds * 10).rounded())
        let decimal = ticks % 10 != 0 ? ".\(ticks % 10)" : ""
        return String(format: "%d:%02d", ticks / 600, ticks / 10 % 60) + decimal
      }
      guard clock(start) != clock(end) else { return nil }
      return "Around \(clock(start))–\(clock(end))"
    }
  }
}

extension Actions {
  static func linkEdit(_ record: EditRecord, to ideaId: String?) async -> ProjectResult {
    if Fixtures.enabled { return ProjectResult(ok: true, body: "", ideaId: ideaId) }
    var args: [String: ConvexEncodable?] = ["finishId": record.id, "revision": record.revision]
    if let ideaId { args["ideaId"] = ideaId }
    do {
      return try await convex.mutation("agent/draftGuide:link", with: args)
    } catch {
      return ProjectResult(ok: false, body: "Couldn’t save this change. Try again.", ideaId: nil)
    }
  }

  static func deleteEdit(_ record: EditRecord) async -> Bool {
    if Fixtures.enabled { return true }
    let done: Bool? = try? await convex.mutation("agent/draftGuide:remove", with: ["finishId": record.id])
    return done == true
  }
}

/// A project never absorbs draft feedback by inference. Only an explicit link shows it here.
struct ProjectEditsLink: View {
  let idea: Idea
  let record: EditRecord?

  var body: some View {
    Group {
      if let own = record, own.ideaId == idea.id {
        NavigationLink { EditsView(idea: idea) } label: {
          HStack(alignment: .center, spacing: 12) {
            VStack(alignment: .leading, spacing: 7) {
              Label("Edit notes", systemImage: "scissors")
                .font(MayaFont.callout.weight(.semibold)).foregroundStyle(Palette.purple)
              let first = own.guide.steps.first
              Text(first?.scene ?? own.guide.title).font(MayaFont.headline).foregroundStyle(Palette.ink)
                .fixedSize(horizontal: false, vertical: true)
              if let timing = first?.sourceLabel(count: own.guide.sourceCount) {
                Text(timing).font(MayaFont.callout.monospacedDigit()).foregroundStyle(Palette.muted)
                  .fixedSize(horizontal: false, vertical: true)
              }
            }
            Spacer(minLength: 0)
            Image(systemName: "chevron.right").font(.caption.weight(.semibold)).foregroundStyle(Palette.muted)
          }
          .padding(16).multilineTextAlignment(.leading)
          .background(Palette.wash, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
          .contentShape(Rectangle())
        }
        .buttonStyle(PressableStyle())
        .accessibilityIdentifier("project.edits")
      } else if idea.inProgress && [.filmed, .editing, .ready].contains(idea.project?.step) {
        NavigationLink { EditsView() } label: {
          Label("Edits from Messages", systemImage: "scissors")
            .font(MayaFont.headline).frame(minHeight: 44)
        }
        .accessibilityIdentifier("project.edits")
      }
    }
  }
}

struct EditsView: View {
  var idea: Idea?
  @State private var edits = Live<[EditRecord]?>("agent/draftGuide:list")
  @State private var ideas = Live<[Idea]?>("ui:ideas", args: ["unpostedOnly": false, "savedOnly": false])
  @State private var removed: Set<String> = []
  @State private var refresh = 0

  private var records: [EditRecord] {
    guard case .value(let all?) = edits.state else { return [] }
    return all.filter { !removed.contains($0.id) && (idea == nil || $0.ideaId == idea?.id) }
  }

  private var rows: [Idea]? {
    if case .value(let all) = ideas.state { return all }
    return nil
  }

  private func retry(_ message: String) -> some View {
    VStack(alignment: .leading, spacing: 6) {
      ErrorNote(message: message)
      Button("Try again") { refresh += 1 }
        .frame(minHeight: 44).accessibilityIdentifier("edits.retry")
    }
  }

  var body: some View {
    ScrollView {
      LazyVStack(alignment: .leading, spacing: 22) {
        switch edits.state {
        case .loading: SkeletonRows(count: 2)
        case .failed(let message): retry(message)
        case .value(nil): NoAccountNote()
        case .value(.some):
          if records.isEmpty {
            if idea != nil {
              EmptyNote(text: "No linked edits. Open Edits in Ideas to link a guide.")
            } else {
              VStack(alignment: .leading, spacing: 14) {
                Image(systemName: "scissors").font(.title).foregroundStyle(Palette.purple)
                Text("Stuck on a rough cut?").font(MayaFont.title)
                Text("Text Maya up to four clips in Messages. Ask which shot to use first.")
                  .font(MayaFont.body)
              }.padding(.vertical, 10)
            }
          } else {
            if case .failed = ideas.state { retry("Couldn’t load your videos to link these notes.") }
            ForEach(records) { record in
              EditCard(record: record, ideas: rows) { removed.insert(record.id) }
            }
          }
        }
        Text("Maya sends clips to a service for automated video and audio analysis. Deletion is scheduled after 7 days for clips and 30 days for guides. Texts are separate.")
          .font(MayaFont.caption).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true)
          .accessibilityIdentifier("edits.privacy")
      }
      .padding(20).padding(.bottom, 100)
    }
    .background(Palette.ground.ignoresSafeArea())
    .navigationTitle("Edits")
    .navigationBarTitleDisplayMode(.inline)
    .task(id: refresh) { await edits.run() }
    .task(id: records.isEmpty ? nil : refresh) {
      if !records.isEmpty { await ideas.run() }
    }
    .refreshable { refresh += 1 }
  }
}

private struct EditCard: View {
  let record: EditRecord
  let ideas: [Idea]?
  let removed: () -> Void
  @State private var deleting = false
  @State private var saving = false
  @State private var problem: String?
  @State private var linkedPreview: String?
  @Environment(\.dynamicTypeSize) private var typeSize
  @ScaledMetric(relativeTo: .body) private var numberWidth = 30
  private var guide: EditRecord.Guide { record.guide }
  private var current: String? { Fixtures.enabled ? linkedPreview : record.ideaId }

  var body: some View {
    Card(padding: 18) {
      let layout = typeSize >= .xxLarge
        ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4))
        : AnyLayout(HStackLayout(spacing: 8))
      layout {
        SectionHeader(text: guide.label)
        if typeSize < .xxLarge { Spacer(minLength: 0) }
        Text(Date(timeIntervalSince1970: record.createdAt / 1000), style: .date)
          .font(MayaFont.caption).foregroundStyle(Palette.muted)
      }
      Text(guide.title).font(MayaFont.title).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
      if let note = guide.gaps { Text(note).font(MayaFont.callout).foregroundStyle(Palette.muted) }
      ForEach(Array(guide.steps.enumerated()), id: \.offset) { i, step in
        HStack(alignment: .top, spacing: 12) {
          if guide.steps.count > 1 {
            Text("\(i + 1)").font(MayaFont.headline).foregroundStyle(Palette.purple)
              .frame(width: numberWidth, height: numberWidth).background(Palette.wash, in: Circle())
              .accessibilityLabel("Cut \(i + 1)")
          }
          VStack(alignment: .leading, spacing: 5) {
            if let source = step.sourceLabel(count: guide.sourceCount) {
              Text(source).font(MayaFont.caption.weight(.semibold).monospacedDigit()).foregroundStyle(Palette.purple)
            }
            Text(step.scene).font(MayaFont.headline).foregroundStyle(Palette.ink)
            if !step.why.isEmpty, step.why != step.scene {
              Text(step.why).font(MayaFont.callout).foregroundStyle(Palette.muted)
            }
          }
        }.fixedSize(horizontal: false, vertical: true)
          .padding(.vertical, 6).accessibilityElement(children: .combine)
          .accessibilityIdentifier("edits.cut.\(i + 1)")
      }
      Divider()
      HStack {
        let active = Idea.working(ideas ?? [])
        if !active.isEmpty || current != nil {
          Menu {
            ForEach(active) { row in
              Button(row.videoTitle) { link(row.id) }
            }
            if current != nil {
              Button("Unlink from video") { link(nil) }.accessibilityIdentifier("edits.unlink")
            }
          } label: {
            Label(current == nil ? "Link to a video" : ideas?.first(where: { $0.id == current })?.videoTitle ?? "Linked video",
                  systemImage: "link")
              .font(MayaFont.callout.weight(.medium)).lineLimit(typeSize.isAccessibilitySize ? nil : 2)
              .frame(minHeight: 44)
          }
          .accessibilityIdentifier("edits.link")
        } else if ideas != nil {
          Text("Add a video in Ideas to link these notes.").font(MayaFont.caption).foregroundStyle(Palette.muted)
        }
        Spacer()
        if saving { ProgressView() }
        Button(role: .destructive) { deleting = true } label: {
          Image(systemName: "trash").frame(width: 44, height: 44)
        }.accessibilityLabel("Delete edit guide").accessibilityIdentifier("edits.delete")
      }.disabled(saving)
      if let problem { Text(problem).font(MayaFont.callout).foregroundStyle(Palette.err) }
    }
    .onAppear { linkedPreview = record.ideaId }
    .confirmationDialog("Delete this edit guide?", isPresented: $deleting, titleVisibility: .visible) {
      Button("Delete guide", role: .destructive) {
        saving = true
        Task {
          defer { saving = false }
          if await Actions.deleteEdit(record) { Haptics.success(); removed() }
          else { problem = "Couldn’t delete this guide. Try again." }
        }
      }.accessibilityIdentifier("edits.confirmDelete")
      Button("Cancel", role: .cancel) {}.accessibilityIdentifier("edits.cancelDelete")
    } message: {
      Text("This removes the guide. The original file and your conversation are separate.")
    }
  }

  private func link(_ id: String?) {
    saving = true
    Task {
      defer { saving = false }
      let result = await Actions.linkEdit(record, to: id)
      problem = result.ok ? nil : result.body
      if result.ok { linkedPreview = id; Haptics.success() } else { Haptics.warning() }
    }
  }
}
