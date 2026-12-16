import ConvexMobile
import SwiftUI

struct ShootEffort: Decodable, Equatable {
  let minutes: Double
  let camera: String
  let atHome: Bool?

  var summary: String {
    let mode = ["hands": "Hands only", "voice": "Voiceover", "face": "On camera"][camera] ?? "Phone"
    return "\(mode) · about \(Int(minutes)) min"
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
  var nextAction: String {
    if let tip = project?.obstacle?.tip { return tip }
    switch project?.step {
    case .planned: return shotList?.components(separatedBy: .newlines).first ?? "Decide what someone sees in the first two seconds."
    case .filmed: return "Choose the clip that shows the payoff. Build the rough cut around it."
    case .editing: return "Send Maya up to four clips in Messages and ask which one to open with."
    case .ready: return "Check for private details and watch once with the sound off. Post when it feels right."
    case .parked, nil: return fitWhy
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
    case .short: (idea.effort?.minutes ?? .infinity) <= 10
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

struct ProjectControls: View {
  let idea: Idea
  @State private var saving = false
  @State private var problem: String?
  @State private var preview: ProjectState?
  private var project: ProjectState? { preview ?? idea.project }

  var body: some View {
    VStack(alignment: .leading, spacing: 14) {
      if let step = project?.step {
        HStack {
          Menu {
            ForEach(ProjectStage.allCases) { pick in
              Button(pick.label) { update(pick) }
            }
          } label: {
            Label(step.label, systemImage: "chevron.up.chevron.down").font(MayaFont.headline)
          }
          .accessibilityLabel("Change step, \(step.label)")
          Spacer()
          if saving { ProgressView() }
        }
        if step != .parked {
          Text(project?.obstacle?.tip ?? idea.nextAction).font(MayaFont.body).foregroundStyle(Palette.ink)
          Menu {
            ForEach(CreativeBlock.allCases) { reason in Button(reason.label) { update(step, reason) } }
            if project?.obstacle != nil { Button("I’m unstuck") { update(step) } }
          } label: {
            Label(project?.obstacle?.label ?? "I’m stuck", systemImage: "lifepreserver")
              .font(MayaFont.callout.weight(.medium))
          }
        }
        if let next = step.next {
          Button(next.0) { update(next.1) }.buttonStyle(.borderedProminent)
        }
      } else {
        Button { update(.planned) } label: {
          Label("Make this video", systemImage: "video.badge.plus").font(MayaFont.headline)
        }.buttonStyle(.borderedProminent)
      }
      if let problem { Text(problem).font(MayaFont.callout).foregroundStyle(Palette.err) }
    }
    .disabled(saving)
    .frame(maxWidth: .infinity, alignment: .leading).padding(18)
    .background(Palette.wash, in: RoundedRectangle(cornerRadius: 20))
  }

  private func update(_ stage: ProjectStage, _ blocker: CreativeBlock? = nil) {
    saving = true
    Task {
      defer { saving = false }
      let r = await Actions.progress(idea: idea, stage: stage, blocker: blocker)
      problem = r.ok ? nil : r.body
      if Fixtures.enabled { preview = ProjectState(stage: stage.rawValue, changedAt: 0, blocker: blocker?.rawValue) }
    }
  }
}

struct AddProjectSheet: View {
  let created: (String) -> Void
  @Environment(\.dismiss) private var dismiss
  @State private var title = ""
  @State private var stage = ProjectStage.planned
  @State private var problem: String?
  @State private var saving = false

  var body: some View {
    NavigationStack {
      Form {
        Section("Working title") {
          TextField("My apartment makeover", text: $title, axis: .vertical)
        }
        Picker("Where are you?", selection: $stage) {
          ForEach(ProjectStage.allCases.filter { $0 != .parked }) { step in Text(step.label).tag(step) }
        }.pickerStyle(.inline)
        if let problem { Text(problem).foregroundStyle(Palette.err) }
      }
      .navigationTitle("Your video")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
        ToolbarItem(placement: .confirmationAction) {
          Button("Save") {
            saving = true
            Task {
              let r = await Actions.progress(title: title, stage: stage)
              saving = false
              if let id = r.ideaId, r.ok { dismiss(); created(id) }
              else { problem = Fixtures.enabled ? "Preview mode doesn’t save new videos." : r.body }
            }
          }.disabled(saving || !(2...140).contains(title.trimmingCharacters(in: .whitespacesAndNewlines).count))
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
