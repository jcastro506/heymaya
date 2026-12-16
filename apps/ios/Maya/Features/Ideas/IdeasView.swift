import SwiftUI

/// The swipe file. New ideas are a stack you swipe through; everything else is a cover grid.
struct IdeasView: View {
  @State private var ideas = Live<[Idea]?>("ui:ideas", args: ["unpostedOnly": false, "savedOnly": false])
  @State private var trends = Live<[Trend]?>("ui:trends")
  @State private var trend: Trend?
  @State private var filter: IdeaFilter = .new
  @State private var addVideo = false
  @State private var practical: PracticalFilter = .all
  @State private var swipeError: String?
  @State private var handled: Set<String> = []
  @State private var selected: Idea?
  @State private var linked: LinkedID?
  @Environment(Router.self) private var router
  @Namespace private var zoom

  var body: some View {
    Screen(title: "Ideas") {
      NavigationLink { EditsView() } label: {
        Label("Edits", systemImage: "scissors").labelStyle(.titleAndIcon)
      }.accessibilityIdentifier("ideas.edits")
    } content: {
      HStack {
        Menu {
          Picker("Show", selection: $practical) {
            ForEach(PracticalFilter.allCases) { choice in Text(choice.rawValue).tag(choice) }
          }
        } label: {
          Label(practical.rawValue, systemImage: "line.3.horizontal.decrease.circle")
        }
        Spacer()
        Button { addVideo = true } label: { Label("Add a video", systemImage: "plus") }
      }.font(MayaFont.callout.weight(.semibold))
      .sheet(isPresented: $addVideo) {
        AddProjectSheet { id in practical = .all; filter = .new; linked = LinkedID(id: id) }
      }
      if let swipeError { Text(swipeError).font(MayaFont.caption).foregroundStyle(Palette.err) }
      Picker("Show", selection: $filter) {
        ForEach(IdeaFilter.allCases) { Text($0.label).tag($0) }
      }
      .pickerStyle(.segmented)
      .onChange(of: filter) { _, value in if value != .new { practical = .all } }
      .onChange(of: practical) { _, value in if value != .all { filter = .new } }
      .navigationDestination(item: $selected) { idea in
        OpenIdea(idea: idea)
      }
      .navigationDestination(item: $linked) { IdeaByIdView(id: $0.id) }
      .navigationDestination(item: $trend) { TrendDetailView(trend: $0) }

      if filter == .trending {
        switch trends.state {
        case .loading: SkeletonRows(count: 3)
        case .failed(let message): ErrorNote(message: message)
        case .value(nil): NoAccountNote()
        case .value(let all?): TrendingList(trends: all, open: { trend = $0 })
        }
      } else {
      switch ideas.state {
      case .loading:
        SkeletonRows(count: 3)
      case .failed(let message):
        ErrorNote(message: message)
      case .value(nil):
        NoAccountNote()
      case .value(let all?):
        let shown = all.filter { filter.includes($0) && !(filter == .new && handled.contains($0.id)) }
        if filter == .new && practical != .all {
          let matches = all.filter { $0.isOpen && practical.includes($0) }
          if matches.isEmpty { EmptyNote(text: "No matching shoots yet. Try another filter or add your own video.") }
          ForEach(matches) { workRow($0) }
        } else if filter == .new {
          let working = Idea.working(all)
          if !working.isEmpty {
            SectionHeader(text: "In progress")
            ForEach(working) { workRow($0) }
          }
          if !shown.isEmpty || working.isEmpty {
          IdeaStack(ideas: shown, zoom: zoom, open: { selected = $0 }, decided: { idea, save in
            handled.insert(idea.id)
            swipeError = nil
            Task {
              let ok = save ? await Actions.saveIdea(ideaId: idea.id) : await Actions.passIdea(ideaId: idea.id)
              if !ok {
                handled.remove(idea.id)
                swipeError = "That change didn’t save. Try again."
              }
            }
          })
          }
        } else if shown.isEmpty {
          EmptyNote(text: filter.empty)
        } else {
          LazyVGrid(columns: [GridItem(.flexible(), spacing: 12), GridItem(.flexible(), spacing: 12)], spacing: 12) {
            ForEach(shown) { idea in
              Button { selected = idea } label: { IdeaTile(idea: idea) }
                .task { if idea.unseen == true { await Actions.markIdeasSeen([idea.id]) } }
                .buttonStyle(PressableStyle())
                .matchedTransitionSource(id: idea.id, in: zoom)
            }
          }
        }
      }
      }
    }
    .task { await ideas.run() }
    .task { await trends.run() }
    .onChange(of: router.pendingIdea, initial: true) { _, id in
      guard let id else { return }
      linked = LinkedID(id: id)
      router.pendingIdea = nil
    }
  }

  private func workRow(_ idea: Idea) -> some View {
    Button { selected = idea } label: {
      HStack(spacing: 12) {
        Image(systemName: "film").foregroundStyle(Palette.purple)
        VStack(alignment: .leading, spacing: 5) {
          Text(idea.hook ?? "Your video").font(MayaFont.headline).foregroundStyle(Palette.ink)
          Text(idea.project?.step?.label ?? idea.effort?.summary ?? idea.fitWhy)
            .font(MayaFont.caption).foregroundStyle(Palette.muted)
        }
        Spacer()
        Image(systemName: "chevron.right").foregroundStyle(Palette.muted)
      }
      .multilineTextAlignment(.leading).padding()
      .background(Palette.wash, in: RoundedRectangle(cornerRadius: 18))
    }.buttonStyle(PressableStyle())
  }
}

/// An id from a link, pushable as a navigation item.
struct LinkedID: Identifiable, Hashable { let id: String }

enum IdeaFilter: String, CaseIterable, Identifiable {
  case new, trending, saved, posted, passed
  var id: String { rawValue }
  var label: String { rawValue.capitalized }

  func includes(_ i: Idea) -> Bool {
    switch self {
    case .new: i.isOpen && !i.saved && i.project == nil
    case .trending: false // its own list (ui:trends), not ideas
    case .saved: i.saved || i.project?.step == .parked
    case .posted: i.status == "posted"
    case .passed: i.status == "passed" || i.status == "expired"
    }
  }

  var empty: String {
    switch self {
    case .new: "Share a reference with Maya, or add a video you’re already making."
    case .trending: ""
    case .saved: "Nothing saved yet. Swipe right on an idea to keep it."
    case .posted: "Nothing posted from her ideas yet. Tap \"I posted it\" on one and she learns from how it does."
    case .passed: "Nothing here. Ideas you pass on, or that go stale, collect here."
    }
  }
}

extension Idea: Hashable {
  func hash(into hasher: inout Hasher) { hasher.combine(id) }
}

// MARK: - The stack

struct IdeaStack: View {
  let ideas: [Idea]
  let zoom: Namespace.ID
  let open: (Idea) -> Void
  let decided: (Idea, Bool) -> Void
  @State private var drag: CGSize = .zero

  var body: some View {
    if ideas.isEmpty {
      VStack(spacing: 14) {
        FlowerMark(size: 56)
        Text("You're all caught up").font(MayaFont.title).foregroundStyle(Palette.ink)
        Text(IdeaFilter.new.empty).font(MayaFont.callout).foregroundStyle(Palette.muted).multilineTextAlignment(.center)
      }
      .frame(maxWidth: .infinity)
      .padding(.vertical, 60)
    } else {
      VStack(spacing: 18) {
        ZStack {
          ForEach(Array(ideas.prefix(3).enumerated().reversed()), id: \.element.id) { index, idea in
            IdeaCard(idea: idea, drag: index == 0 ? drag : .zero, isTop: index == 0)
              .matchedTransitionSource(id: idea.id, in: zoom)
              .scaleEffect(1 - CGFloat(index) * 0.05)
              .offset(y: CGFloat(index) * 14)
              .offset(index == 0 ? drag : .zero)
              .rotationEffect(.degrees(index == 0 ? Double(drag.width / 22) : 0))
              .allowsHitTesting(index == 0)
              .gesture(index == 0 ? swipe(idea) : nil)
              .onTapGesture { if index == 0 { open(idea) } }
              .task(id: index == 0 ? idea.id : "") { if index == 0, idea.unseen == true { await Actions.markIdeasSeen([idea.id]) } }
              .accessibilityAddTraits(.isButton)
              .accessibilityHint("Swipe right to save, left if it's not for you")
          }
        }
        .frame(height: 500)
        .animation(.spring(duration: 0.4, bounce: 0.25), value: ideas.map(\.id))

        HStack(spacing: 22) {
          RoundAction(icon: "xmark", tint: Palette.muted, label: "Not for me") { fling(ideas[0], save: false) }
          RoundAction(icon: "arrow.up.right", tint: Palette.purple, label: "Open", small: true) { open(ideas[0]) }
          RoundAction(icon: "bookmark.fill", tint: Palette.coral, label: "Save") { fling(ideas[0], save: true) }
        }
        Text("\(ideas.count) to go").font(MayaFont.caption).foregroundStyle(Palette.muted)
      }
      .sensoryFeedback(.selection, trigger: ideas.count)
    }
  }

  private func swipe(_ idea: Idea) -> some Gesture {
    DragGesture()
      .onChanged { drag = $0.translation }
      .onEnded { value in
        if value.translation.width > 110 { fling(idea, save: true) }
        else if value.translation.width < -110 { fling(idea, save: false) }
        else { withAnimation(.spring(duration: 0.35, bounce: 0.35)) { drag = .zero } }
      }
  }

  private func fling(_ idea: Idea, save: Bool) {
    withAnimation(.easeIn(duration: 0.22)) { drag = CGSize(width: save ? 600 : -600, height: 40) }
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.22) {
      decided(idea, save)
      drag = .zero
    }
  }
}

struct IdeaCard: View {
  let idea: Idea
  var drag: CGSize = .zero
  var isTop = true

  var body: some View {
    let cover = idea.evidenceLinks.first ?? ""
    PostCover(url: cover, stored: idea.firstCover, cornerRadius: 28) { preview in
      // Cards waiting underneath show only their cover; text on them would bleed together.
      if isTop { content(preview) }
    }
    .frame(maxWidth: .infinity)
    .frame(height: 480)
    .shadow(color: .black.opacity(0.12), radius: 18, y: 10)
  }

  private func content(_ preview: PostPreview?) -> some View {
      ZStack(alignment: .bottomLeading) {
        LinearGradient(colors: [.black.opacity(0.1), .clear, .black.opacity(0.8)], startPoint: .top, endPoint: .bottom)
        VStack(alignment: .leading, spacing: 10) {
          HStack(spacing: 6) {
            if idea.newForYou { CoverChip(text: "not your usual", tint: Palette.coral) }
            if idea.unseen == true { CoverChip(text: "new", tint: Palette.purple) }
            else if let sent = idea.sentAt { CoverChip(text: Format.ago(sent), tint: .black.opacity(0.35)) }
            Spacer()
          }
          Spacer()
          if let handle = preview?.handle ?? idea.features?.account {
            Text("Inspired by \(handle)").font(.caption.weight(.semibold)).foregroundStyle(.white.opacity(0.85))
          }
          Text(idea.hook ?? idea.messageText)
            .font(.system(.title, design: .rounded).weight(.bold))
            .foregroundStyle(.white)
            .lineLimit(4)
            .minimumScaleFactor(0.8)
          Text(idea.fitWhy).font(.callout).foregroundStyle(.white.opacity(0.85)).lineLimit(2)
          IdeaMeta(idea: idea, onDark: true)
        }
        .padding(20)
        .dynamicTypeSize(...DynamicTypeSize.xxxLarge) // over a fixed-size card; the brief shows it full size

        // Swipe stamps
        Stamp(text: "SAVE", color: Palette.coral).opacity(Double(max(0, drag.width) / 110)).rotationEffect(.degrees(-12))
          .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading).padding(24)
        Stamp(text: "NOT FOR ME", color: .white).opacity(Double(max(0, -drag.width) / 110)).rotationEffect(.degrees(12))
          .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topTrailing).padding(24)
      }
  }
}

struct IdeaTile: View {
  let idea: Idea
  var body: some View {
    PostCover(url: idea.evidenceLinks.first ?? "", stored: idea.firstCover, cornerRadius: 18) { _ in
      ZStack(alignment: .bottomLeading) {
        CoverScrim()
        VStack(alignment: .leading, spacing: 6) {
          CoverChip(text: idea.project?.step?.label ?? IdeaStatus.label(idea.status, saved: idea.saved), tint: IdeaStatus.color(idea.status))
          Spacer()
          Text(idea.hook ?? idea.messageText)
            .font(.system(.subheadline, design: .rounded).weight(.bold))
            .foregroundStyle(.white).lineLimit(4).multilineTextAlignment(.leading)
        }
        .padding(12)
        .dynamicTypeSize(...DynamicTypeSize.xLarge)
      }
    }
    .aspectRatio(9 / 14, contentMode: .fit)
  }
}

struct IdeaMeta: View {
  let idea: Idea
  var onDark = false
  var body: some View {
    let items: [String] = [
      idea.version?.lengthSec.map { "\(Int($0))s" },
      idea.features?.format.flatMap { $0 == "unknown" || $0 == "other" ? nil : $0 },
      idea.version?.sound.flatMap { $0.isEmpty ? nil : $0 },
    ].compactMap { $0 }
    HStack(spacing: 6) {
      ForEach(items, id: \.self) { item in
        Text(item).font(.caption.weight(.semibold))
          .padding(.horizontal, 8).padding(.vertical, 4)
          .foregroundStyle(onDark ? .white : Palette.ink)
          .background(onDark ? AnyShapeStyle(.white.opacity(0.18)) : AnyShapeStyle(Palette.wash), in: Capsule())
      }
    }
  }
}

struct CoverChip: View {
  let text: String
  let tint: Color
  var body: some View {
    Text(text).font(.caption2.weight(.bold)).textCase(.uppercase)
      .padding(.horizontal, 8).padding(.vertical, 4)
      .foregroundStyle(.white)
      .background(tint, in: Capsule())
  }
}

struct Stamp: View {
  let text: String
  let color: Color
  var body: some View {
    Text(text).font(.system(.title2, design: .rounded).weight(.heavy))
      .foregroundStyle(color)
      .padding(.horizontal, 12).padding(.vertical, 6)
      .overlay(RoundedRectangle(cornerRadius: 8).stroke(color, lineWidth: 3))
  }
}

struct RoundAction: View {
  let icon: String
  let tint: Color
  let label: String
  var small = false
  let action: () -> Void
  var body: some View {
    Button(action: action) {
      Image(systemName: icon)
        .font(.system(size: small ? 18 : 22, weight: .bold))
        .foregroundStyle(tint)
        .frame(width: small ? 50 : 62, height: small ? 50 : 62)
        .background(Palette.panel, in: Circle())
        .overlay(Circle().stroke(Palette.line))
        .shadow(color: .black.opacity(0.06), radius: 8, y: 4)
    }
    .buttonStyle(PressableStyle())
    .accessibilityLabel(label)
  }
}

enum IdeaStatus {
  static func label(_ s: String, saved: Bool = false) -> String {
    if saved && (s == "sent" || s == "hearted") { return "saved" }
    switch s {
    case "sent": return "new"
    case "hearted": return "loved"
    default: return s
    }
  }

  static func color(_ s: String) -> Color {
    switch s {
    case "posted": Palette.ok
    case "hearted": Palette.coral
    case "passed", "expired": .black.opacity(0.4)
    default: Palette.purple
    }
  }
}
