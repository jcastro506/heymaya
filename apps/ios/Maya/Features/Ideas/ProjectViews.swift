import ConvexMobile
import SwiftUI

struct ShootEffort: Decodable, Equatable {
  let minutes: Double
  let camera: String
  let atHome: Bool?

  var summary: String {
    let mode = ["hands": "Hands only", "voice": "Voiceover", "face": "On camera"][camera] ?? "Phone"
    guard minutes > 0, minutes <= 1_440 else { return mode }
    return "\(mode) · about \(Int(minutes.rounded(.up))) min"
  }
}

enum ProjectStage: String, CaseIterable, Identifiable {
  case planned, filmed, editing, ready, parked
  var id: String { rawValue }
  var label: String {
    switch self {
    case .planned: "Planning"
    case .filmed: "Filmed"
    case .editing: "Editing"
    case .ready: "Ready to post"
    case .parked: "Set aside"
    }
  }
  var next: (String, Self)? {
    switch self {
    case .planned: ("I filmed it", .filmed)
    case .filmed: ("Start editing", .editing)
    case .editing: ("My cut is ready", .ready)
    case .ready: nil
    case .parked: ("Pick it back up", .planned)
    }
  }
}

enum CreativeBlock: String, CaseIterable, Identifiable {
  case time, camera, opening, clips, caption, confidence
  var id: String { rawValue }
  var label: String {
    switch self {
    case .time: "Finding time"
    case .camera: "How to film"
    case .opening: "The opening"
    case .clips: "Choosing clips"
    case .caption: "The caption"
    case .confidence: "Feeling ready"
    }
  }
  var tip: String {
    switch self {
    case .time: "Save five minutes for one shot. The rest can wait."
    case .camera: "Prop your phone upright by a window. Try a close-up of your hands first."
    case .opening: "Try opening on the moment something changes. See if the setup still adds anything."
    case .clips: "Pick the ending first. Keep only the clips that help it make sense."
    case .caption: "Try the one detail you’d tell a friend that didn’t make it into the video."
    case .confidence: "Save a private draft. You get to decide later if it goes public."
    }
  }
}

struct ProjectState: Decodable, Equatable {
  let stage: String
  let changedAt: Double
  let blocker: String?
  var step: ProjectStage? { ProjectStage(rawValue: stage) }
  var obstacle: CreativeBlock? { blocker.flatMap(CreativeBlock.init(rawValue:)) }
}

extension Idea {
  var isOpen: Bool { status == "sent" || status == "hearted" }
  var inProgress: Bool { isOpen && project?.step != nil && project?.step != .parked }
  /// Show only creator-facing fields. The fit rationale can contain internal ranking notes.
  var videoTitle: String {
    for text in [hook, version?.onScreenText] {
      if let text = text?.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty { return text }
    }
    return project == nil ? "A video idea" : "Your video"
  }

  var shoot: VideoPlan { VideoPlan(text: shotList, hasEffort: effort != nil) }

  var nextAction: String {
    if let tip = project?.obstacle?.tip { return tip }
    switch project?.step {
    case .planned, nil:
      return shoot.shots.first ?? "What changes by the end? Try filming that moment first."
    case .filmed: return "Which clip did you replay? Try it as your opener."
    case .editing: return "Start a second later. Does it feel quicker or just rushed?"
    case .ready: return "Watch it once on mute. Does the story still land?"
    case .parked: return "Come back to this one whenever you feel like it."
    }
  }

  var cueLabel: String {
    if project?.obstacle != nil { return "One thing to try" }
    switch project?.step {
    case .planned, nil: return shoot.shots.isEmpty ? "A place to start" : "First shot"
    case .filmed: return "Picking an opener"
    case .editing: return "Try this cut"
    case .ready: return "One last look"
    case .parked: return "Set aside"
    }
  }

  var openLabel: String {
    if project?.obstacle != nil { return "Open this video" }
    switch project?.step {
    case .planned: return shoot.shots.isEmpty ? "Plan this video" : "Open the shot list"
    case .filmed: return "Plan the edit"
    case .editing: return "Continue the edit"
    case .ready: return "Do a final check"
    case .parked: return "Revisit this video"
    case nil: return "See the idea"
    }
  }

  static func working(_ rows: [Idea]) -> [Idea] {
    rows.filter(\.inProgress).sorted { ($0.project?.changedAt ?? 0) > ($1.project?.changedAt ?? 0) }
  }
}

enum PracticalFilter: String, CaseIterable, Identifiable {
  case all = "All ideas", short = "10 minutes", noFace = "No face", home = "At home", footage = "I have footage"
  var id: String { rawValue }
  func includes(_ idea: Idea) -> Bool {
    switch self {
    case .all: true
    case .short: idea.effort.map { $0.minutes > 0 && $0.minutes <= 10 } ?? false
    case .noFace: idea.effort?.camera == "hands" || idea.effort?.camera == "voice"
    case .home: idea.effort?.atHome == true
    case .footage: idea.inProgress && [.filmed, .editing, .ready].contains(idea.project?.step)
    }
  }
}

struct ProjectResult: Decodable {
  let ok: Bool
  let body: String
  let ideaId: String?
}

extension Actions {
  static func progress(idea: Idea? = nil, title: String? = nil, stage: ProjectStage, blocker: CreativeBlock? = nil) async -> ProjectResult {
    var args: [String: ConvexEncodable?] = ["stage": stage.rawValue]
    if let idea {
      args["ideaId"] = idea.id
      args["revision"] = idea.project?.changedAt ?? 0
    }
    if let title { args["title"] = title }
    if let blocker { args["blocker"] = blocker.rawValue }
    if Fixtures.enabled { return ProjectResult(ok: true, body: "", ideaId: idea?.id) }
    do {
      let r: ProjectResult = try await convex.mutation("ui:project", with: args)
      if r.ok { Haptics.success() } else { Haptics.warning() }
      return r
    } catch {
      return ProjectResult(ok: false, body: "Couldn’t save your progress. Try again.", ideaId: nil)
    }
  }
}

/// Starter and effort briefs contain three shots followed by presentation/skip notes.
/// Other briefs may have more shots. Keep timecodes such as "0:02" intact.
struct VideoPlan: Equatable {
  let shots: [String]
  let notes: [String]

  init(text: String?, hasEffort: Bool) {
    let lines = (text ?? "").split(whereSeparator: \.isNewline)
      .map { $0.trimmingCharacters(in: .whitespaces)
        .replacingOccurrences(of: #"^(?:[0-9]{1,2}[.)]|[•–-])\s+"#, with: "", options: .regularExpression) }
      .filter { !$0.isEmpty }
    let count = hasEffort ? 3 : lines.count
    shots = Array(lines.prefix(count))
    notes = Array(lines.dropFirst(count))
  }
}

/// Four beats from planning to ready. No progress is implied for an idea set aside.
struct ProjectPhase: View {
  let stage: ProjectStage
  private static let steps: [ProjectStage] = [.planned, .filmed, .editing, .ready]

  var body: some View {
    HStack(spacing: 9) {
      if let current = Self.steps.firstIndex(of: stage) {
        HStack(spacing: 3) {
          ForEach(Self.steps.indices, id: \.self) { index in
            Capsule().fill(index <= current ? Palette.purple : Palette.line)
              .frame(width: index == current ? 15 : 8, height: 6)
          }
        }.accessibilityHidden(true)
      }
      Text(stage.label).font(MayaFont.callout.weight(.semibold))
    }
    .foregroundStyle(Palette.ink)
  }
}

struct ProjectControls: View {
  let project: ProjectState
  let update: (ProjectStage, CreativeBlock?) -> Void
  @Environment(\.dynamicTypeSize) private var typeSize

  var body: some View {
    if let step = project.step {
      let layout = typeSize >= .xxLarge
        ? AnyLayout(VStackLayout(alignment: .leading, spacing: 0))
        : AnyLayout(HStackLayout(spacing: 8))
      layout {
        Menu {
          ForEach(ProjectStage.allCases) { pick in
            Button {
              if step != pick { update(pick, nil) }
            } label: {
              if step == pick { Label(pick.label, systemImage: "checkmark") }
              else { Text(pick.label) }
            }
            .accessibilityIdentifier("project.stage.\(pick.rawValue)")
          }
        } label: {
          HStack(spacing: 6) {
            ProjectPhase(stage: step)
            Image(systemName: "chevron.down").font(.caption.weight(.bold))
          }.frame(minHeight: 44)
        }
        .accessibilityLabel("Change step, \(step.label)")
        .accessibilityIdentifier("project.stage")
        if step != .parked {
          if typeSize < .xxLarge { Spacer(minLength: 0) }
          Menu {
            if project.obstacle != nil {
              Button("I’m unstuck") { update(step, nil) }
                .accessibilityIdentifier("project.blocker.clear")
            }
            ForEach(CreativeBlock.allCases) { reason in
              Button(reason.label) { update(step, reason) }
                .accessibilityIdentifier("project.blocker.\(reason.rawValue)")
            }
          } label: {
            Label(project.obstacle == nil ? "I’m stuck" : "Change tip", systemImage: "lifepreserver")
              .font(MayaFont.callout.weight(.medium)).frame(minHeight: 44)
          }
          .accessibilityIdentifier("project.blocker")
        }
      }
    }
  }
}

struct VideoActionLabel: View {
  let title: String
  var icon: String = "arrow.right"
  var saving: Bool = false

  var body: some View {
    HStack(spacing: 12) {
      Text(title).font(MayaFont.headline)
      Spacer(minLength: 0)
      if saving { ProgressView().tint(.white) }
      else { Image(systemName: icon).font(.body.weight(.semibold)).accessibilityHidden(true) }
    }
    .multilineTextAlignment(.leading)
    .padding(.horizontal, 18).padding(.vertical, 10)
    .frame(maxWidth: .infinity, minHeight: 54)
    .foregroundStyle(.white)
    .background(Palette.purple, in: RoundedRectangle(cornerRadius: 17, style: .continuous))
    .contentShape(RoundedRectangle(cornerRadius: 17, style: .continuous))
  }
}

/// Match the service's UTF-16 limit and avoid losing work on a rejected paste.
struct VideoTitle {
  let text: String

  init(_ raw: String) {
    text = raw.trimmingCharacters(in: .whitespacesAndNewlines)
      .replacingOccurrences(of: " +", with: " ", options: .regularExpression)
  }

  var warning: String? {
    if text.utf16.count < 2 { return "Use at least two characters." }
    if text.utf16.count > 140 { return "Shorten the title to 140 characters." }
    let lower = text.lowercased()
    if lower.contains("https:") || lower.contains("http:") {
      return "Use a title without a link."
    }
    if text.unicodeScalars.contains(where: { scalar in
      let category = scalar.properties.generalCategory
      return category == .control || category == .format || scalar == "<" || scalar == ">"
    }) {
      return "Use a single line of plain text."
    }
    return nil
  }
}

struct AddProjectSheet: View {
  let created: (String) -> Void
  @Environment(\.dismiss) private var dismiss
  @State private var title = ""
  @State private var stage: ProjectStage
  @State private var problem: String?
  @State private var saving = false

  private var workingTitle: VideoTitle { VideoTitle(title) }

  init(stage: ProjectStage = .planned, created: @escaping (String) -> Void) {
    self.created = created
    _stage = State(initialValue: stage)
  }

  var body: some View {
    NavigationStack {
      Form {
        Section {
          TextField("My iced latte routine", text: $title, axis: .vertical)
            .lineLimit(1...4).disabled(saving).accessibilityIdentifier("project.title")
        } header: {
          Text("Working title")
        } footer: {
          if !title.isEmpty, let warning = workingTitle.warning {
            Text(warning).foregroundStyle(Palette.err).accessibilityIdentifier("project.titleWarning")
          }
        }
        Picker("Current step", selection: $stage) {
          ForEach(ProjectStage.allCases.filter { $0 != .parked }) { step in Text(step.label).tag(step) }
        }.pickerStyle(.inline).disabled(saving).accessibilityIdentifier("project.startStage")
        if let problem { Text(problem).foregroundStyle(Palette.err) }
      }
      .scrollContentBackground(.hidden)
      .background(Palette.ground)
      .onChange(of: title) { _, _ in problem = nil }
      .interactiveDismissDisabled(saving)
      .navigationTitle("Add a video")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button("Cancel") { dismiss() }.disabled(saving).accessibilityIdentifier("project.cancel")
        }
        ToolbarItem(placement: .confirmationAction) {
          Button("Save") {
            guard !saving, workingTitle.warning == nil else { return }
            saving = true
            Task {
              let r = await Actions.progress(title: workingTitle.text, stage: stage)
              saving = false
              if let id = r.ideaId, r.ok { dismiss(); created(id) }
              else { problem = Fixtures.enabled ? "Preview mode doesn’t save new videos." : r.body }
            }
          }
          .disabled(saving || workingTitle.warning != nil)
          .accessibilityIdentifier("project.create")
        }
      }
    }
  }
}

/// Follow progress from Messages while the detail is open. Previews use the selected fixture.
struct OpenIdea: View {
  let idea: Idea
  var body: some View {
    if Fixtures.enabled { IdeaDetailView(idea: idea) }
    else { IdeaByIdView(id: idea.id) }
  }
}
