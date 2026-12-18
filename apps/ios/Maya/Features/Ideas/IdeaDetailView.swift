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
  private var hasOpenShots: Bool {
    editable && (stage == nil || stage == .planned) && !idea.shoot.shots.isEmpty
  }

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 20) {
        heading
        if editable, stage != .parked {
          if let obstacle = idea.project?.obstacle {
            prompt(label: obstacle.label, tip: obstacle.tip)
          } else if !hasOpenShots && !(editing && linked != nil) {
            prompt(label: idea.cueLabel, tip: idea.nextAction)
          }
          if stage == .ready {
            Label("Check for names, addresses and anything private.", systemImage: "eye")
              .font(MayaFont.callout).foregroundStyle(Palette.ink)
              .fixedSize(horizontal: false, vertical: true)
              .accessibilityIdentifier("project.privacy")
          }
        }
        if hasOpenShots { shotList }
        if idea.project != nil, linked != nil || (editing && !notes.isEmpty) {
          ProjectEditsLink(idea: idea, record: linked)
        }
        if editable && editing, case .failed = edits.state {
          NavigationLink { EditsView() } label: {
            Label("Couldn’t load edits. Try again", systemImage: "arrow.clockwise")
              .font(MayaFont.callout).frame(minHeight: 44)
          }
          .accessibilityIdentifier("project.edits.retry")
        }
        if editable && stage != .parked { ask }
        if !hasOpenShots && !idea.shoot.shots.isEmpty { shotList }
        if !idea.briefExtras.isEmpty { extraNotes }
        references
        if !Fixtures.enabled {
          PilotBrief(idea: idea.id, posted: outcome == .posted || idea.status == "posted")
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
    VStack(alignment: .leading, spacing: 8) {
      if editable, let project = idea.project {
        ProjectControls(project: project, update: update)
          .disabled(busy)
      }
      if editable, idea.effort != nil, stage == nil, idea.version?.from != "creator",
         let hook = idea.hook, !hook.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
        SectionHeader(text: "Opening line")
      }
      Text(idea.videoTitle)
        .font(MayaFont.title)
        .foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
        .fixedSize(horizontal: false, vertical: true)
      if editable, let effort = idea.effort, stage == .planned || stage == nil {
        Label(effort.summary, systemImage: "clock").font(MayaFont.callout).foregroundStyle(Palette.muted)
      }
    }
  }

  private func prompt(label: String, tip: String) -> some View {
    VStack(alignment: .leading, spacing: 8) {
      Text(label).font(MayaFont.headline).foregroundStyle(Palette.purple)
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
          Label("Text Maya", systemImage: "message")
            .font(MayaFont.headline)
          Image(systemName: "arrow.up.right").font(.caption.weight(.semibold))
        }.foregroundStyle(Palette.purple)
        if editing && linked == nil {
          Text("Choose up to four clips to send in Messages.")
            .font(MayaFont.callout).foregroundStyle(Palette.muted)
            .fixedSize(horizontal: false, vertical: true)
        }
      }
      .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
      .multilineTextAlignment(.leading).contentShape(Rectangle())
    }
    .buttonStyle(PressableStyle()).disabled(busy).accessibilityIdentifier("project.ask")
  }

  @ViewBuilder
  private var shotList: some View {
    if hasOpenShots {
      VStack(alignment: .leading, spacing: 13) {
        SectionHeader(text: "Shot list")
        VideoShotList(shots: idea.shoot.shots)
      }
    } else {
      DisclosureGroup("Shot list", isExpanded: $showingShots) {
        VideoShotList(shots: idea.shoot.shots).padding(.top, 12)
      }
      .font(MayaFont.headline).frame(minHeight: 44).accessibilityIdentifier("project.shots")
    }
  }

  private var extraNotes: some View {
    let details = idea.briefExtras
    return DisclosureGroup("Notes", isExpanded: $showingMessage) {
      VStack(alignment: .leading, spacing: 12) {
        if let words = details.onScreen {
          SectionHeader(text: "On screen")
          Text(words).font(MayaFont.headline).foregroundStyle(Palette.ink).textSelection(.enabled)
        }
        if let length = details.duration {
          Label(length, systemImage: "timer").font(MayaFont.callout).foregroundStyle(Palette.muted)
        }
        if let sound = details.sound {
          Label(sound, systemImage: "music.note").font(MayaFont.callout).foregroundStyle(Palette.muted)
        }
        ForEach(Array(details.notes.enumerated()), id: \.offset) { _, line in
          Text(line).font(MayaFont.body).foregroundStyle(Palette.ink)
            .fixedSize(horizontal: false, vertical: true).textSelection(.enabled)
        }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
      .padding(.top, 10)
    }
    .font(MayaFont.headline)
    .frame(minHeight: 44)
    .accessibilityIdentifier("project.message")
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

struct VideoShotList: View {
  let shots: [String]
  var kind = "project"
  @ScaledMetric(relativeTo: .body) private var numberWidth = 31

  var body: some View {
    VStack(alignment: .leading, spacing: 15) {
      ForEach(Array(shots.enumerated()), id: \.offset) { index, shot in
        HStack(alignment: .top, spacing: 13) {
          Text(String(index + 1)).font(MayaFont.headline)
            .foregroundStyle(index == 0 ? Color.white : Palette.purple)
            .frame(width: numberWidth, height: numberWidth)
            .background(index == 0 ? Palette.purple : Palette.wash, in: Circle())
          Text(shot).font(index == 0 ? MayaFont.headline : MayaFont.body).foregroundStyle(Palette.ink)
            .fixedSize(horizontal: false, vertical: true)
        }
        .accessibilityElement(children: .combine)
        .accessibilityLabel("Shot \(index + 1). \(shot)")
        .accessibilityIdentifier("\(kind).shot.\(index + 1)")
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

struct BriefExtras: Equatable {
  let onScreen: String?
  let duration: String?
  let sound: String?
  let notes: [String]

  var isEmpty: Bool { onScreen == nil && duration == nil && sound == nil && notes.isEmpty }

  /// Keep short fractional durations. Rounding a sub-second cut to zero is misleading.
  static func durationLabel(_ seconds: Double?) -> String? {
    guard let seconds, seconds >= 0.1, seconds <= 86_400 else { return nil }
    let value = seconds.formatted(.number.precision(.fractionLength(0...2)))
    return value + (seconds == 1 ? " second" : " seconds")
  }
}

extension Idea {
  /// Supplemental copy comes from the stored brief. Do not reconstruct it from the scorer.
  var briefExtras: BriefExtras {
    let plan = shoot
    func clean(_ text: String?) -> String? {
      guard let text = text?.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty else { return nil }
      return text
    }
    let onScreen = clean(version?.onScreenText).flatMap { $0 == videoTitle ? nil : $0 }
    let sound = clean(version?.sound)
    var shown = Set([videoTitle, onScreen, sound].compactMap { $0 } + plan.shots)
    let paragraphs = creatorMessage.map(MessageText.bubbles) ?? []
    let notes = (plan.notes + paragraphs).compactMap(clean).filter { shown.insert($0).inserted }
    return BriefExtras(onScreen: onScreen, duration: BriefExtras.durationLabel(version?.lengthSec),
                       sound: sound, notes: notes)
  }
}
