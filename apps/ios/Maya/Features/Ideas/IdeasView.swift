import SwiftUI

struct IdeasView: View {
  @State private var ideas = Live<[Idea]?>("ui:ideas", args: ["unpostedOnly": false, "savedOnly": false])
  @State private var trends = Live<[Trend]?>("ui:trends")
  @State private var section = IdeaSection.current
  @State private var practical = PracticalFilter.all
  @State private var selected: Idea?
  @State private var linked: LinkedID?
  @State private var trend: Trend?
  @State private var addVideo: ProjectStage?
  @State private var deciding = false
  @State private var awaitingSnapshot: Set<String> = []
  @State private var receipt: String?
  @State private var failed = false
  @State private var retry = 0
  @State private var showAllWork = false
  @Environment(Router.self) private var router
  @Environment(\.dynamicTypeSize) private var typeSize

  var body: some View {
    Screen(title: "Ideas") {
      HStack(spacing: 16) {
        NavigationLink { EditsView() } label: {
          Label("Edit notes", systemImage: "note.text").labelStyle(.titleAndIcon)
        }.accessibilityIdentifier("ideas.edits")
        Button { addVideo = .planned } label: {
          Label("Add a video", systemImage: "plus").labelStyle(.iconOnly)
        }.accessibilityIdentifier("ideas.add")
      }
    } content: {
      VStack(alignment: .leading, spacing: 13) {
        if typeSize >= .xxLarge { sections.pickerStyle(.menu) }
        else { sections.pickerStyle(.segmented) }
        if failed {
          Text("That didn’t save. Try again.").font(MayaFont.callout).foregroundStyle(Palette.err)
        } else if let receipt {
          Label(receipt, systemImage: "checkmark").font(MayaFont.callout).foregroundStyle(Palette.ok)
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("ideas.receipt")
        }
      }
      .navigationDestination(item: $selected) { idea in OpenIdea(idea: idea) }
      .navigationDestination(item: $linked) { IdeaByIdView(id: $0.id) }
      .navigationDestination(item: $trend) { TrendDetailView(trend: $0) }

      if section == .trends {
        switch trends.state {
        case .loading: SkeletonRows(count: 2)
        case .failed(let message): retryNote(message)
        case .value(nil): NoAccountNote()
        case .value(let all?): TrendingList(trends: all, open: { trend = $0 })
        }
      } else {
        switch ideas.state {
        case .loading: SkeletonRows(count: 2)
        case .failed(let message): retryNote(message)
        case .value(nil): NoAccountNote()
        case .value(let all?):
          content(IdeaLibrary(rows: all, practical: practical, awaiting: awaitingSnapshot))
        }
      }
    }
    .sheet(item: $addVideo) { stage in
      AddProjectSheet(stage: stage) { id in
        practical = .all
        section = .current
        linked = LinkedID(id: id)
      }
    }
    .task(id: retry) { await ideas.run() }
    .task(id: section == .trends ? retry : nil) {
      if section == .trends { await trends.run() }
    }
    .onChange(of: section) { _, _ in
      practical = .all
      showAllWork = false
      receipt = nil
      failed = false
    }
    .onChange(of: ideas.state) { _, state in
      // Once the service reflects a decision, a later restore or unsave can surface it again.
      if case .value(let rows?) = state {
        awaitingSnapshot.formIntersection(rows.filter(IdeaFilter.new.includes).map(\.id))
      }
    }
    .onChange(of: router.pendingIdea, initial: true) { _, id in
      guard let id else { return }
      linked = LinkedID(id: id)
      router.pendingIdea = nil
    }
  }

  private var sections: some View {
    Picker("Browse", selection: $section) {
      ForEach(IdeaSection.allCases) { item in Text(item.rawValue).tag(item) }
    }
    .accessibilityIdentifier("ideas.sections")
  }

  @ViewBuilder
  private func content(_ library: IdeaLibrary) -> some View {
    switch section {
    case .current:
      if library.lead.isEmpty && !library.hasOptions && practical == .all {
        start
      } else {
        VStack(alignment: .leading, spacing: 12) {
          filter(title: library.leadTitle)
          if !library.lead.isEmpty {
            rows(Array(library.lead.prefix(2)))
            if library.lead.count > 2 {
              DisclosureGroup("More in progress (\(library.lead.count - 2))", isExpanded: $showAllWork) {
                rows(Array(library.lead.dropFirst(2))).padding(.top, 10)
              }
              .font(MayaFont.callout.weight(.semibold))
              .frame(minHeight: 44)
              .accessibilityIdentifier("ideas.moreWork")
            }
          }
          if let idea = library.suggestions.first {
            if !library.lead.isEmpty { SectionHeader(text: "A new idea").padding(.top, 14) }
            QuickIdea(idea: idea, secondary: !library.lead.isEmpty,
                      open: { selected = idea }, decide: { decide(idea, save: $0) })
              .id(idea.id)
              .disabled(deciding)
              .onScrollVisibilityChange(threshold: 0.2) { visible in markVisible(idea, visible) }
          } else if library.lead.isEmpty {
            noMatches
          }
        }
      }
    case .saved:
      if library.saved.isEmpty && practical == .all {
        EmptyNote(text: "Save an idea or set a video aside to find it here.")
      } else {
        VStack(alignment: .leading, spacing: 12) {
          filter(title: "For later")
          if library.saved.isEmpty { noMatches } else { rows(library.saved) }
        }
      }
    case .history:
      if !library.posted.isEmpty { group(title: "Posted", items: library.posted) }
      if !library.passed.isEmpty { group(title: "Passed or expired", items: library.passed) }
      if library.passed.isEmpty && library.posted.isEmpty {
        EmptyNote(text: "Posted videos and past ideas will appear here.")
      }
    case .trends: EmptyView()
    }
  }

  private func filter(title: String) -> some View {
    let layout = typeSize >= .xxLarge
      ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4))
      : AnyLayout(HStackLayout(spacing: 8))
    return layout {
      SectionHeader(text: title)
      if typeSize < .xxLarge { Spacer(minLength: 0) }
      Menu {
        ForEach(PracticalFilter.allCases) { choice in
          Button {
            practical = choice
            showAllWork = false
            receipt = nil
          } label: {
            if practical == choice { Label(choice.rawValue, systemImage: "checkmark") }
            else { Text(choice.rawValue) }
          }
          .accessibilityIdentifier("ideas.filter.\(choice.id)")
        }
      } label: {
        Label(practical == .all ? "Filter" : practical.rawValue, systemImage: "line.3.horizontal.decrease.circle")
          .font(MayaFont.callout.weight(.semibold)).frame(minHeight: 44)
      }
      .accessibilityIdentifier("ideas.filter")
    }
  }

  private var noMatches: some View {
    VStack(alignment: .leading, spacing: 8) {
      Text("Nothing matches this filter yet.").font(MayaFont.body).foregroundStyle(Palette.ink)
      Button("Show all ideas") { practical = .all }
        .font(MayaFont.headline).frame(minHeight: 44).accessibilityIdentifier("ideas.clear")
    }
  }

  private var start: some View {
    VStack(alignment: .leading, spacing: 16) {
      MayaMark(size: 38)
      Text("Already filmed something?").font(MayaFont.title)
      Text("Give it a working title and pick up where you left off.").font(MayaFont.callout).foregroundStyle(Palette.muted)
      Button { addVideo = .filmed } label: {
        VideoActionLabel(title: "Start with my clips")
      }
      .buttonStyle(PressableStyle()).accessibilityIdentifier("ideas.clips")
      Button { router.tab = .today } label: {
        Label("Plan a shoot on Today", systemImage: "arrow.right")
          .labelStyle(TrailingIcon()).font(MayaFont.callout.weight(.semibold))
          .foregroundStyle(Palette.purple).frame(minHeight: 44)
      }
      .accessibilityIdentifier("ideas.today")
    }
    .foregroundStyle(Palette.ink)
    .padding(20)
    .background(Palette.wash, in: RoundedRectangle(cornerRadius: 24, style: .continuous))
  }

  private func retryNote(_ message: String) -> some View {
    VStack(alignment: .leading, spacing: 12) {
      ErrorNote(message: message)
      Button("Try again") { retry += 1 }.frame(minHeight: 44).accessibilityIdentifier("ideas.retry")
    }
  }

  private func group(title: String, items: [Idea]) -> some View {
    VStack(alignment: .leading, spacing: 12) {
      SectionHeader(text: title)
      rows(items)
    }
  }

  private func rows(_ items: [Idea]) -> some View {
    LazyVStack(alignment: .leading, spacing: 12) {
      ForEach(items) { idea in
        Button { selected = idea } label: {
          IdeaRow(idea: idea)
        }
        .buttonStyle(PressableStyle())
        .accessibilityIdentifier("ideas.video.\(idea.id)")
        .onScrollVisibilityChange(threshold: 0.2) { visible in markVisible(idea, visible) }
      }
    }
  }

  private func markVisible(_ idea: Idea, _ visible: Bool) {
    guard visible, idea.unseen == true else { return }
    Task { await Actions.markIdeasSeen([idea.id]) }
  }

  private func decide(_ idea: Idea, save: Bool) {
    guard !deciding, !awaitingSnapshot.contains(idea.id) else { return }
    deciding = true
    failed = false
    receipt = nil
    Task {
      defer { deciding = false }
      let ok = save ? await Actions.saveIdea(ideaId: idea.id) : await Actions.passIdea(ideaId: idea.id)
      guard ok else { failed = true; return }
      if case .value(let rows?) = ideas.state, rows.contains(where: { $0.id == idea.id && IdeaFilter.new.includes($0) }) {
        awaitingSnapshot.insert(idea.id)
      }
      if section == .current { receipt = save ? "Saved" : "Passed. Restore in History." }
    }
  }
}

struct LinkedID: Identifiable, Hashable { let id: String }

private enum IdeaSection: String, CaseIterable, Identifiable {
  case current = "For you", saved = "Saved", trends = "Trends", history = "History"
  var id: String { rawValue }
}

enum IdeaFilter {
  case new, saved, posted, passed

  func includes(_ idea: Idea) -> Bool {
    switch self {
    case .new: idea.isOpen && !idea.saved && idea.project == nil
    case .saved: idea.isOpen && (idea.saved || idea.project?.step == .parked)
    case .posted: idea.status == "posted"
    case .passed: idea.status == "passed" || idea.status == "expired"
    }
  }
}

struct IdeaLibrary {
  let work: [Idea]
  let suggestions: [Idea]
  let saved: [Idea]
  let posted: [Idea]
  let passed: [Idea]
  let hasOptions: Bool

  /// When the active queue is empty, show a bookmark before offering a new idea.
  /// A video set aside stays in Saved until the creator chooses to resume.
  var lead: [Idea] {
    if !work.isEmpty { return work }
    if let bookmark = saved.first(where: { $0.project == nil }) { return [bookmark] }
    return []
  }

  var leadTitle: String {
    if !work.isEmpty { return "In progress" }
    return lead.isEmpty ? "Suggestions" : "Saved"
  }

  init(rows: [Idea], practical: PracticalFilter, awaiting: Set<String> = []) {
    let candidates = rows.filter { IdeaFilter.new.includes($0) && !awaiting.contains($0.id) }
    hasOptions = !candidates.isEmpty
    work = Idea.working(rows).filter(practical.includes)
    suggestions = candidates.filter(practical.includes)
    saved = rows.filter(IdeaFilter.saved.includes).filter(practical.includes)
    posted = rows.filter(IdeaFilter.posted.includes)
    passed = rows.filter(IdeaFilter.passed.includes)
  }
}

extension Idea: Hashable {
  func hash(into hasher: inout Hasher) { hasher.combine(id) }
}

private struct IdeaRow: View {
  let idea: Idea
  @Environment(\.dynamicTypeSize) private var typeSize
  var body: some View {
    HStack(spacing: 14) {
      if !typeSize.isAccessibilitySize, let link = idea.evidenceLinks.first, PostPreview.publicURL(link) != nil {
        PostCover(url: link, stored: idea.firstCover, cornerRadius: 12)
          .frame(width: 57, height: 82).accessibilityHidden(true)
      }
      VStack(alignment: .leading, spacing: 8) {
        if idea.isOpen, let phase = idea.project?.step { ProjectPhase(stage: phase) }
        Text(idea.videoTitle).font(idea.inProgress ? MayaFont.title : MayaFont.headline).foregroundStyle(Palette.ink)
          .lineLimit(typeSize.isAccessibilitySize ? nil : 3).fixedSize(horizontal: false, vertical: true)
        if let detail = idea.libraryDetail {
          Text(detail).font(MayaFont.callout).foregroundStyle(Palette.muted)
            .lineLimit(typeSize.isAccessibilitySize ? nil : 2).fixedSize(horizontal: false, vertical: true)
        } else if let posted = idea.postedAt, idea.status == "posted" {
          Text(Date(timeIntervalSince1970: posted / 1000), style: .date).font(MayaFont.callout).foregroundStyle(Palette.muted)
        }
      }
      Spacer(minLength: 0)
      Image(systemName: "chevron.right").font(.caption.weight(.bold)).foregroundStyle(Palette.muted)
        .accessibilityHidden(true)
    }
    .multilineTextAlignment(.leading).padding(16)
    .background(idea.inProgress ? Palette.wash : Palette.panel, in: RoundedRectangle(cornerRadius: 19, style: .continuous))
    .overlay(RoundedRectangle(cornerRadius: 19, style: .continuous).stroke(idea.inProgress ? .clear : Palette.line))
    .contentShape(Rectangle())
  }
}

extension Idea {
  /// History can retain a project record. An old stage is no longer the next task.
  var libraryDetail: String? {
    guard isOpen, project?.step != .parked else { return nil }
    if let obstacle = project?.obstacle { return obstacle.label }
    if project == nil || project?.step == .planned {
      if let shot = shoot.shots.first, shot != videoTitle { return shot }
      return effort?.summary
    }
    return nil
  }
}

/// Only the visible suggestion reads its reference cover or receives a seen event.
private struct QuickIdea: View {
  let idea: Idea
  let secondary: Bool
  let open: () -> Void
  let decide: (Bool) -> Void
  @GestureState private var offset: CGFloat = 0
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @Environment(\.dynamicTypeSize) private var typeSize

  var body: some View {
    VStack(spacing: 12) {
      VStack(alignment: .leading, spacing: 13) {
        let layout = typeSize.isAccessibilitySize
          ? AnyLayout(VStackLayout(alignment: .leading, spacing: 14))
          : AnyLayout(HStackLayout(alignment: .top, spacing: 14))
        layout {
          VStack(alignment: .leading, spacing: 9) {
            if let handle = idea.evidenceLinks.first.flatMap(PostPreview.handle(of:)) {
              Text("Inspired by \(handle)").font(.subheadline).foregroundStyle(Palette.muted)
            }
            Text(idea.videoTitle).font(secondary ? MayaFont.headline : MayaFont.title)
              .foregroundStyle(Palette.ink).fixedSize(horizontal: false, vertical: true)
            if let effort = idea.effort {
              Label(effort.summary, systemImage: "clock").font(.subheadline).foregroundStyle(Palette.muted)
            }
          }
          if let link = idea.evidenceLinks.first, PostPreview.publicURL(link) != nil {
            PostCover(url: link, stored: idea.firstCover, cornerRadius: 14)
              .frame(width: 77, height: 120).accessibilityHidden(true)
          }
        }
        Divider()
        VStack(alignment: .leading, spacing: 6) {
          HStack {
            Text(idea.nextAction == idea.videoTitle ? "Open the idea" : idea.cueLabel)
              .font(MayaFont.callout.weight(.semibold))
            Spacer()
            Image(systemName: "arrow.right").accessibilityHidden(true)
          }
          .foregroundStyle(Palette.purple)
          if idea.nextAction != idea.videoTitle {
            Text(idea.nextAction).font(MayaFont.body).foregroundStyle(Palette.ink)
              .fixedSize(horizontal: false, vertical: true)
          }
        }
      }
      .padding(19)
      .frame(maxWidth: .infinity, alignment: .leading)
      .multilineTextAlignment(.leading)
      .background(Palette.panel, in: RoundedRectangle(cornerRadius: 23, style: .continuous))
      .overlay(RoundedRectangle(cornerRadius: 23, style: .continuous).stroke(Palette.line))
      .offset(x: reduceMotion ? 0 : offset)
      .overlay(alignment: offset > 0 ? .leading : .trailing) {
        if abs(offset) > 68 {
          Text(offset > 0 ? "Save" : "Pass").font(.callout.bold()).foregroundStyle(.white)
            .padding(.vertical, 8).padding(.horizontal, 12)
            .background(Palette.ink, in: Capsule()).accessibilityHidden(true)
        }
      }
      .contentShape(Rectangle())
      // A moving button can trigger its tap on release. Let the drag and the
      // tap compete with each other, while a vertical scroll can still win.
      .simultaneousGesture(swipe.exclusively(before: TapGesture().onEnded { open() }))
      .accessibilityElement(children: .combine)
      .accessibilityAddTraits(.isButton)
      .accessibilityIdentifier("ideas.suggestion")
      .accessibilityHint("Open the idea.")
      .accessibilityAction { open() }
      .accessibilityAction(named: "Save") { decide(true) }
      .accessibilityAction(named: "Pass") { decide(false) }

      let actions = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(spacing: 8)) : AnyLayout(HStackLayout(spacing: 12))
      actions {
        Button { decide(false) } label: {
          Label("Pass", systemImage: "xmark").frame(maxWidth: .infinity, minHeight: 44)
        }.buttonStyle(.bordered).accessibilityIdentifier("ideas.pass")
        if secondary { save.buttonStyle(.bordered) }
        else { save.buttonStyle(.borderedProminent) }
      }
      .font(MayaFont.headline)
      .buttonBorderShape(.roundedRectangle(radius: 16))
    }
  }

  private var save: some View {
    Button { decide(true) } label: {
      Label("Save", systemImage: "bookmark").frame(maxWidth: .infinity, minHeight: 44)
    }
    .accessibilityIdentifier("ideas.save")
  }

  private var swipe: some Gesture {
    DragGesture(minimumDistance: 24, coordinateSpace: .global)
      .updating($offset) { value, state, _ in
        if abs(value.translation.width) > 1.4 * abs(value.translation.height) {
          state = min(100, max(-100, value.translation.width))
        }
      }
      .onEnded { value in
        let x = value.translation.width
        if abs(x) >= 100, abs(x) > 1.4 * abs(value.translation.height) { decide(x > 0) }
      }
  }
}
