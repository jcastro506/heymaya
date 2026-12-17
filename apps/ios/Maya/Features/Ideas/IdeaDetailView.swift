import SwiftUI

/// The same brief opens from Today, Ideas and a link in Messages.
struct IdeaDetailView: View {
  private let source: Idea
  @Environment(\.openURL) private var openURL
  @State private var outcome: Outcome?
  @State private var saved: Bool
  @State private var showingMessage = false
  @State private var showingShots = false
  @State private var confirmingPost = false
  @State private var problem: String?
  @State private var busy = false
  @State private var preview: ProjectState?
  @State private var edits = Live<[EditRecord]?>("agent/draftGuide:list")

  private enum Outcome { case posted, passed, restored }

  init(idea: Idea) {
    source = idea
    _saved = State(initialValue: idea.saved)
  }

  // A live project always follows ui:idea, including changes made in Messages.
  private var idea: Idea {
    guard Fixtures.enabled, let preview else { return source }
    var copy = source
    copy.project = preview
    return copy
  }

  private var editable: Bool { idea.isOpen && outcome == nil }
  private var stage: ProjectStage? { idea.project?.step }
  private var notes: [EditRecord] {
    if case .value(let records?) = edits.state { return records }
    return []
  }
  private var linked: EditRecord? { notes.first { $0.ideaId == idea.id } }
  private var editing: Bool { [.filmed, .editing].contains(stage) }

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 24) {
        heading
        if editable {
          if let obstacle = idea.project?.obstacle {
            prompt(label: obstacle.label, tip: obstacle.tip)
          }
          if stage != .parked {
            let hasShots = (stage == nil || stage == .planned) && !idea.shoot.shots.isEmpty
            if idea.project?.obstacle == nil && !hasShots && !(editing && linked != nil) {
              prompt(label: idea.cueLabel, tip: idea.nextAction)
            }
            if stage == .ready {
              Label("Check for names, addresses and anything you’d rather keep private.", systemImage: "eye")
                .font(MayaFont.callout).foregroundStyle(Palette.ink)
            }
          }
        }
        if idea.project != nil, linked != nil || (editing && !notes.isEmpty) {
          ProjectEditsLink(idea: idea, record: linked)
        }
        if editable && (editing || stage == .ready) { ask }
        if !idea.shoot.shots.isEmpty { shotList }
        if let text = idea.version?.onScreenText, !text.isEmpty, text != idea.hook { onScreen(text) }
        if editable && (stage == nil || stage == .planned) { ask }
        references
        if !Fixtures.enabled {
          PilotBrief(idea: idea.id, posted: outcome == .posted || idea.status == "posted")
        }
        if let message = idea.creatorMessage {
          DisclosureGroup("Maya’s message", isExpanded: $showingMessage) {
            MayaThread(text: message).padding(.top, 12)
          }
          .font(MayaFont.headline)
          .accessibilityIdentifier("project.message")
        }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
      .padding(.horizontal, 20).padding(.top, 8).padding(.bottom, 32)
    }
    .background(Palette.ground.ignoresSafeArea())
    .toolbar(.hidden, for: .tabBar)
    .navigationTitle(idea.project == nil ? "Video idea" : "Your video")
    .navigationBarTitleDisplayMode(.inline)
    .toolbar {
      if editable {
        ToolbarItem(placement: .topBarTrailing) { moreActions }
      }
    }
    .safeAreaInset(edge: .bottom) { actionBar }
    .onChange(of: source.saved) { _, value in saved = value }
    .onChange(of: source.status) { _, _ in outcome = nil }
    .alert("Couldn’t finish that", isPresented: Binding(get: { problem != nil }, set: { if !$0 { problem = nil } })) {
      Button("OK") { problem = nil }
    } message: { Text(problem ?? "") }
    .confirmationDialog("Already posted this video?", isPresented: $confirmingPost, titleVisibility: .visible) {
      Button("Mark as posted") { markPosted() }.accessibilityIdentifier("project.confirmPosted")
      Button("Cancel", role: .cancel) {}.accessibilityIdentifier("project.cancelPosted")
    } message: {
      Text("This updates your progress in Maya. You publish on TikTok yourself.")
    }
    .task(id: idea.id) { if idea.unseen == true { await Actions.markIdeasSeen([idea.id]) } }
    .task(id: idea.project != nil) { if idea.project != nil { await edits.run() } }
    .sensoryFeedback(.success, trigger: outcome)
  }

  private var heading: some View {
    VStack(alignment: .leading, spacing: 11) {
      if editable, let project = idea.project {
        ProjectControls(project: project, update: update)
          .disabled(busy)
      }
      if idea.effort != nil, stage == .planned || stage == nil, idea.version?.from != "creator",
         let hook = idea.hook, !hook.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
        SectionHeader(text: "Opening line")
      }
      Text(idea.videoTitle)
        .font(.system(.title, design: .rounded).bold())
        .foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
        .fixedSize(horizontal: false, vertical: true)
      if let effort = idea.effort, stage == .planned || stage == nil {
        Label(effort.summary, systemImage: "clock").font(.subheadline).foregroundStyle(Palette.muted)
      }
    }
  }

  private func prompt(label: String, tip: String) -> some View {
    VStack(alignment: .leading, spacing: 8) {
      HStack(spacing: 7) {
        MayaMark(size: 24)
        Text(label).font(MayaFont.headline)
      }
      Text(tip).font(MayaFont.body).fixedSize(horizontal: false, vertical: true)
    }
    .foregroundStyle(Palette.ink)
    .padding(17).frame(maxWidth: .infinity, alignment: .leading)
    .background(Palette.wash, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
  }

  private var ask: some View {
    Button {
      guard !busy else { return }
      busy = true
      Task {
        defer { busy = false }
        if !(await Actions.askMaya(kind: "idea", id: idea.id)) {
          problem = "Open Messages and text Maya about this video."
        }
      }
    } label: {
      VStack(alignment: .leading, spacing: 6) {
        HStack(spacing: 9) {
          Label("Ask Maya", systemImage: "message")
            .font(MayaFont.headline)
          Image(systemName: "arrow.up.right").font(.caption.weight(.semibold))
        }.foregroundStyle(Palette.purple)
        Text([.filmed, .editing, .ready].contains(stage)
          ? "Attach a rough cut or up to four clips in Messages. You choose what to send."
          : "Open your chat to talk through this shoot.")
          .font(.subheadline).foregroundStyle(Palette.muted)
      }
      .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
      .multilineTextAlignment(.leading).contentShape(Rectangle())
    }
    .buttonStyle(PressableStyle()).disabled(busy).accessibilityIdentifier("project.ask")
  }

  @ViewBuilder
  private var shotList: some View {
    if stage == .planned || stage == nil {
      VStack(alignment: .leading, spacing: 13) {
        SectionHeader(text: "Shot list")
        VideoShotList(plan: idea.shoot)
      }
    } else {
      DisclosureGroup("Shot list", isExpanded: $showingShots) {
        VideoShotList(plan: idea.shoot).padding(.top, 12)
      }
      .font(MayaFont.headline).accessibilityIdentifier("project.shots")
    }
  }

  private func onScreen(_ text: String) -> some View {
    VStack(alignment: .leading, spacing: 10) {
      SectionHeader(text: "On screen")
      Text(text).font(MayaFont.headline).foregroundStyle(Palette.ink).textSelection(.enabled)
      if let len = idea.version?.lengthSec, len > 0, len <= 86_400 {
        Label("\(Int(len)) seconds", systemImage: "timer").font(MayaFont.callout).foregroundStyle(Palette.muted)
      }
      if let sound = idea.version?.sound, !sound.isEmpty {
        Label(sound, systemImage: "music.note").font(MayaFont.callout).foregroundStyle(Palette.muted)
      }
    }
  }

  @ViewBuilder
  private var references: some View {
    if idea.evidenceLinks.contains(where: { PostPreview.publicURL($0) != nil }) {
      VStack(alignment: .leading, spacing: 12) {
        SectionHeader(text: "Inspiration")
        ForEach(Array(idea.evidenceLinks.enumerated()), id: \.offset) { i, link in
          if let url = PostPreview.publicURL(link) {
            Button { openURL(url) } label: {
              HStack(spacing: 14) {
                PostCover(url: link, stored: idea.evidenceCovers?[safe: i] ?? nil, cornerRadius: 12)
                  .frame(width: 56, height: 78).accessibilityHidden(true)
                Text(EvidenceLabel.text(link)).font(MayaFont.callout.weight(.semibold))
                  .foregroundStyle(Palette.ink)
                Spacer()
                Image(systemName: "arrow.up.right").foregroundStyle(Palette.purple)
              }.contentShape(Rectangle())
            }.buttonStyle(.plain).accessibilityIdentifier("project.reference.\(i)")
          }
        }
      }
    }
  }

  private var moreActions: some View {
    Menu {
      Button { save() } label: {
        Label(saved ? "Remove bookmark" : "Save", systemImage: saved ? "bookmark.slash" : "bookmark")
      }.accessibilityIdentifier("project.save")
      if stage != .ready {
        Button { confirmingPost = true } label: {
          Label("I posted it", systemImage: "checkmark")
        }.accessibilityIdentifier("project.posted")
      }
      Button(role: .destructive) { pass() } label: {
        Label("Pass on this idea", systemImage: "xmark")
      }.accessibilityIdentifier("project.pass")
    } label: {
      Image(systemName: "ellipsis").frame(minWidth: 30, minHeight: 36)
    }
    .disabled(busy)
    .accessibilityLabel("More actions")
    .accessibilityIdentifier("project.more")
  }

  private var actionBar: some View {
    Group {
      if let outcome {
        receipt(outcome == .posted ? "Marked as posted" : outcome == .restored ? "Back in your ideas" : "Passed")
      } else if idea.status == "posted" {
        receipt("You posted this one")
      } else if idea.status == "passed" || idea.status == "expired" {
        Button { restore() } label: {
          VideoActionLabel(title: "Bring it back", icon: "arrow.uturn.backward", saving: busy)
        }.accessibilityIdentifier("project.restore")
      } else if editable {
        if stage == .ready {
          Button { confirmingPost = true } label: {
            VideoActionLabel(title: "I posted it", icon: "checkmark", saving: busy)
          }.accessibilityIdentifier("project.posted")
        } else {
          let next = stage?.next ?? ("Make this video", ProjectStage.planned)
          Button { update(next.1, nil) } label: {
            VideoActionLabel(title: next.0, saving: busy)
          }.accessibilityIdentifier("project.advance")
        }
      }
    }
    .buttonStyle(PressableStyle()).disabled(busy)
    .padding(.horizontal, 20).padding(.vertical, 10).background(.bar)
  }

  private func receipt(_ title: String) -> some View {
    Label(title, systemImage: "checkmark.circle.fill")
      .font(MayaFont.headline).foregroundStyle(Palette.ok)
      .frame(maxWidth: .infinity, minHeight: 52)
  }

  private func update(_ stage: ProjectStage, _ obstacle: CreativeBlock?) {
    guard !busy else { return }
    busy = true
    Task {
      defer { busy = false }
      let result = await Actions.progress(idea: idea, stage: stage, blocker: obstacle)
      if !result.ok { problem = result.body }
      else if Fixtures.enabled {
        preview = ProjectState(stage: stage.rawValue, changedAt: 0, blocker: obstacle?.rawValue)
      }
    }
  }

  private func markPosted() {
    run("Couldn’t mark it posted. Try again.") {
      guard await Actions.markPosted(ideaId: idea.id) else { return false }
      outcome = .posted
      return true
    }
  }

  private func save() {
    let next = !saved
    run("Couldn’t change this bookmark. Try again.") {
      guard await Actions.saveIdea(ideaId: idea.id, saved: next) else { return false }
      saved = next
      return true
    }
  }

  private func pass() {
    run("Couldn’t pass on this idea. Try again.") {
      guard await Actions.passIdea(ideaId: idea.id) else { return false }
      outcome = .passed
      return true
    }
  }

  private func restore() {
    run("Couldn’t bring this idea back. Try again.") {
      guard await Actions.restoreIdea(ideaId: idea.id) else { return false }
      outcome = .restored
      return true
    }
  }

  private func run(_ failure: String, action: @escaping @MainActor () async -> Bool) {
    guard !busy else { return }
    busy = true
    Task {
      defer { busy = false }
      if !(await action()) { problem = failure }
    }
  }
}

private struct VideoShotList: View {
  let plan: VideoPlan
  @ScaledMetric(relativeTo: .body) private var numberWidth = 31

  var body: some View {
    VStack(alignment: .leading, spacing: 15) {
      ForEach(Array(plan.shots.enumerated()), id: \.offset) { index, shot in
        HStack(alignment: .top, spacing: 13) {
          Text(String(index + 1)).font(MayaFont.headline).foregroundStyle(Palette.ink)
            .frame(width: numberWidth, height: numberWidth)
            .background(Palette.wash, in: Circle())
          Text(shot).font(MayaFont.body).foregroundStyle(Palette.ink)
            .fixedSize(horizontal: false, vertical: true)
        }
        .accessibilityElement(children: .combine)
        .accessibilityLabel("Shot \(index + 1). \(shot)")
        .accessibilityIdentifier("project.shot.\(index + 1)")
      }
      if !plan.notes.isEmpty {
        Divider()
        Text(plan.notes.joined(separator: " ")).font(MayaFont.callout)
          .foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true)
      }
    }
    .padding(17).frame(maxWidth: .infinity, alignment: .leading)
    .background(Palette.panel, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
    .overlay(RoundedRectangle(cornerRadius: 22, style: .continuous).stroke(Palette.line))
  }
}

extension Idea {
  /// Some older suggestions stored their internal explanation in the message field too.
  var creatorMessage: String? {
    let text = messageText.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !text.isEmpty, version?.from != "starter", text != hook, sentAt != nil else { return nil }
    for rationale in [fitWhy, version?.why].compactMap({ $0?.trimmingCharacters(in: .whitespacesAndNewlines) })
      where !rationale.isEmpty && text.localizedCaseInsensitiveContains(rationale) {
      return nil
    }
    return text
  }
}

enum EvidenceLabel {
  static func text(_ link: String) -> String {
    if let handle = PostPreview.handle(of: link) { return "\(handle) on TikTok" }
    return "The post"
  }
}
