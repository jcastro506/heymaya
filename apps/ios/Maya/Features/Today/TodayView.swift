import Charts
import SwiftUI

/// An explicit project always wins. A suggestion can never silently replace it.
enum TodayFocus: Equatable {
  case work(Idea), suggestion(Idea), start, own

  init(ideas: [Idea], madeStarter: Bool) {
    if let active = Idea.working(ideas).first {
      self = .work(active)
    } else if let next = ideas.first(where: { $0.isOpen && $0.project == nil }) {
      self = .suggestion(next)
    } else {
      self = madeStarter ? .own : .start
    }
  }
}

/// Keep optional queries asleep until there is something to show.
struct TodayNeeds: Equatable {
  let calendar: Bool
  let reading: Bool
  let week: Bool

  init(_ today: Today?, now: Date = .now) {
    calendar = today?.nextBlock != nil
    reading = today?.linked == true && today?.dossier == false
    let recent = PostsSection.recent(today?.week ?? [], now: now)
    week = recent.contains { $0.createTime >= now.addingTimeInterval(-7 * 86_400).timeIntervalSince1970 * 1000 }
  }
}

struct TodayView: View {
  @State private var today = Live<Today?>("ui:today")
  @State private var ideas = Live<[Idea]?>("ui:ideas", args: ["unpostedOnly": false, "savedOnly": false])
  @State private var plan = Live<Plan?>("ui:plan")
  @State private var results = Live<Results?>("ui:results")
  @State private var reading = Live<ReadingState?>("onboarding/start:reading")
  @State private var engage = Live<EngageRound?>("engage/round:today")
  @Environment(\.dynamicTypeSize) private var typeSize
  @Environment(Router.self) private var router
  @State private var linkedPost: LinkedID?
  @State private var linkedIdea: LinkedID?
  @State private var addVideo: ProjectStage?
  @State private var retry = 0
  @State private var asking = false
  @State private var chatUnavailable = false
  @State private var firstShoot = false
  @State private var chooseCalendar = false
  @State private var starter = OnboardingModel(preview: Fixtures.enabled ? .connect : nil)

  private var needs: TodayNeeds {
    if case .value(let t) = today.state { return TodayNeeds(t) }
    return TodayNeeds(nil)
  }

  var body: some View {
    Screen(title: "Today") {
      Button { addVideo = .planned } label: {
        Label("Add a video", systemImage: "plus")
      }.accessibilityIdentifier("today.add")
    } content: {
      switch today.state {
      case .loading:
        SkeletonRows(count: 4)
      case .failed(let message):
        retryNote(message)
      case .value(nil):
        NoAccountNote()
      case .value(let t?):
        content(t)
      }
      Color.clear.frame(height: 0)
        .navigationDestination(item: $linkedPost) { PostByIdView(id: $0.id) }
        .navigationDestination(item: $linkedIdea) { IdeaByIdView(id: $0.id) }
    }
    .sheet(item: $addVideo) { stage in
      AddProjectSheet(stage: stage) { id in linkedIdea = LinkedID(id: id) }
    }
    .sheet(isPresented: $firstShoot) {
      StarterStep(model: starter, fromToday: true) { firstShoot = false }
        .environment(starter)
        .background(Palette.ground.ignoresSafeArea())
    }
    .onChange(of: router.pendingPost, initial: true) { _, id in
      guard let id else { return }
      linkedPost = LinkedID(id: id)
      router.pendingPost = nil
    }
    // A link can open the explanation. It cannot grant calendar access.
    .sheet(isPresented: $chooseCalendar) { CalendarChooser() }
    .onChange(of: router.pendingCalendar, initial: true) { _, pending in
      guard pending else { return }
      router.pendingCalendar = false
      chooseCalendar = true
    }
    .alert("Couldn’t open Messages", isPresented: $chatUnavailable) {
      Button("OK", role: .cancel) {}
    } message: {
      Text("Try again or open your conversation with Maya in Messages.")
    }
    .task(id: retry) { await today.run() }
    .task(id: retry) { await ideas.run() }
    .task(id: needs.calendar) { if needs.calendar { await plan.run() } }
    .task(id: needs.week) { if needs.week { await results.run() } }
    .task(id: needs.reading) { if needs.reading { await reading.run() } }
    .task { await engage.run() }
  }

  private func retryNote(_ message: String) -> some View {
    VStack(alignment: .leading, spacing: 12) {
      ErrorNote(message: message)
      Button("Try again") { retry += 1 }.accessibilityIdentifier("today.retry")
    }
  }

  @ViewBuilder
  private func content(_ t: Today) -> some View {
    switch ideas.state {
    case .loading: SkeletonRows(count: 2)
    case .failed(let message): retryNote(message)
    case .value(nil): NoAccountNote()
    case .value(let all?):
      focus(TodayFocus(ideas: all, madeStarter: t.starter == true), today: t)
    }

    if !t.paired { EmptyNote(text: t.statusLine) }
    if needs.calendar { comingUp(t) }
    if needs.reading, case .value(let r?) = reading.state { ReadingCard(state: r) }
    if case .value(let round?) = engage.state, !round.items.isEmpty { EngageCard(round: round) }

    if !t.week.isEmpty {
      let recent = PostsSection.recent(t.week)
      if recent.isEmpty {
        PostsSection.history(t.week)
      } else {
        PostsSection(posts: recent, reading: !t.dossier)
        if needs.week { weekCard }
      }
    }
  }

  @ViewBuilder
  private func focus(_ focus: TodayFocus, today: Today) -> some View {
    VStack(alignment: .leading, spacing: 16) {
      Text(Date.now.formatted(.dateTime.weekday(.wide).month(.wide).day()))
        .font(MayaFont.callout).foregroundStyle(Palette.muted)
      switch focus {
      case .work(let idea):
        video(idea, active: true)
        if today.canOpenMessages { ask(idea) }
      case .suggestion(let idea):
        video(idea, active: false)
        ownClips
      case .start:
        TodayPaper {
          FirstShootStrip()
          if today.canOpenMessages {
            Text("What could you film?").font(.system(.title, design: .rounded).bold())
            Text("Text Maya one idea. Your three shots will appear here.")
              .font(MayaFont.body)
            ResumeConversation(unavailable: $chatUnavailable)
          } else {
            Text("Got ten minutes?").font(.system(.title, design: .rounded).bold())
            Button { firstShoot = true } label: {
              VideoActionLabel(title: "Plan a quick shoot")
            }
            .buttonStyle(PressableStyle()).accessibilityIdentifier("today.start")
          }
        }
        if today.canOpenMessages {
          Button { firstShoot = true } label: {
            TodayRow(icon: "list.number", title: "Plan a shoot here", detail: "Choose a subject and a style.")
          }
          .buttonStyle(PressableStyle()).accessibilityIdentifier("today.start")
        }
        ownClips
      case .own:
        TodayPaper {
          FirstShootStrip()
          Text("What’s on your camera roll?").font(.system(.title, design: .rounded).bold())
          Text("An idea, a few clips, a rough cut. Pick up wherever you are.").font(MayaFont.body)
          Button { addVideo = .planned } label: {
            VideoActionLabel(title: "Add my video", icon: "plus")
          }
          .buttonStyle(PressableStyle()).accessibilityIdentifier("today.own")
        }
        if case .value(let all?) = ideas.state,
           let parked = all.first(where: { $0.isOpen && $0.project?.step == .parked }) {
          NavigationLink { OpenIdea(idea: parked) } label: {
            TodayRow(icon: "arrow.uturn.backward", title: "Set aside", detail: parked.videoTitle)
          }.buttonStyle(PressableStyle()).accessibilityIdentifier("today.parked")
        }
      }
    }
    .foregroundStyle(Palette.ink)
    .multilineTextAlignment(.leading)
  }

  private func video(_ idea: Idea, active: Bool) -> some View {
    NavigationLink {
      OpenIdea(idea: idea)
    } label: {
      TodayPaper {
        if active, let stage = idea.project?.step {
          ProjectPhase(stage: stage)
        } else {
          HStack(spacing: 9) {
            MayaMark(size: 24)
            Text("An idea for you").font(MayaFont.callout.weight(.semibold))
          }
        }

        let layout = typeSize.isAccessibilitySize
          ? AnyLayout(VStackLayout(alignment: .leading, spacing: 12))
          : AnyLayout(HStackLayout(alignment: .top, spacing: 14))
        layout {
          VStack(alignment: .leading, spacing: 9) {
            Text(idea.videoTitle).font(.system(.title, design: .rounded).bold())
              .lineLimit(typeSize.isAccessibilitySize ? nil : 5)
              .fixedSize(horizontal: false, vertical: true)
            if let effort = idea.effort, !active || idea.project?.step == .planned {
              Label(effort.summary, systemImage: "clock")
                .font(.subheadline).foregroundStyle(Palette.ink.opacity(0.8))
            }
          }
          if !active, let reference = idea.evidenceLinks.first {
            PostCover(url: reference, stored: idea.firstCover, cornerRadius: 14)
              .frame(width: 72, height: 112).accessibilityHidden(true)
          }
        }

        VStack(alignment: .leading, spacing: 7) {
          Divider().padding(.bottom, 7)
          Text(idea.cueLabel).font(MayaFont.callout.weight(.semibold))
          Text(idea.nextAction).font(MayaFont.body)
            .lineLimit(typeSize.isAccessibilitySize ? nil : 4)
            .fixedSize(horizontal: false, vertical: true)
        }

        VideoActionLabel(title: idea.openLabel)
      }
    }
    .buttonStyle(PressableStyle())
    .accessibilityIdentifier(active ? "today.video" : "today.idea")
  }

  private var ownClips: some View {
    Button { addVideo = .filmed } label: {
      TodayRow(icon: "film.stack", title: "I already have clips", detail: "Add a title and plan the edit.")
    }.buttonStyle(PressableStyle()).accessibilityIdentifier("today.clips")
  }

  private func ask(_ idea: Idea) -> some View {
    Button {
      asking = true
      Task {
        defer { asking = false }
        chatUnavailable = !(await Actions.askMaya(kind: "idea", id: idea.id))
      }
    } label: {
      TodayRow(icon: "message", title: "Text Maya",
        detail: idea.project?.step == .planned ? "Talk through this shoot in Messages." : "Share a rough cut or up to four clips.",
        busy: asking)
    }
    .buttonStyle(PressableStyle()).disabled(asking)
    .accessibilityIdentifier("today.ask")
    .accessibilityHint("Opens Messages. You choose what to send.")
  }

  // MARK: coming up

  @ViewBuilder
  private func comingUp(_ today: Today) -> some View {
    if case .value(let p?) = plan.state {
      let now = Date.now.timeIntervalSince1970 * 1000
      let upcoming = p.blocks.filter { $0.start >= now && ["confirmed", "moved", "proposed"].contains($0.status) }
      if !upcoming.isEmpty {
        VStack(alignment: .leading, spacing: 14) {
          SectionHeader(text: "Coming up")
          ForEach(IdeaSessions.group(upcoming).prefix(3)) { g in
            HStack(alignment: .top, spacing: 14) {
              DateTile(ms: g.firstStart).accessibilityHidden(true)
              VStack(alignment: .leading, spacing: 4) {
                Text(g.title).font(MayaFont.headline).foregroundStyle(Palette.ink)
                Text(g.when).font(MayaFont.callout).foregroundStyle(Palette.muted)
                Text(g.waiting ? "Suggested time" : "Booked")
                  .font(MayaFont.caption.weight(.medium)).foregroundStyle(g.waiting ? Palette.ink : Palette.ok)
              }
            }
            .accessibilityElement(children: .combine)
            .accessibilityLabel("\(Format.day(g.firstStart)), \(g.title), \(g.when), \(g.waiting ? "suggested time" : "booked")")
            .accessibilityIdentifier(g.waiting ? "today.proposed" : "today.booked")
          }
          if today.canOpenMessages && upcoming.contains(where: { $0.status == "proposed" }) {
            Text("Tell Maya in Messages which time works for you.")
              .font(MayaFont.callout).foregroundStyle(Palette.muted)
          }
          if p.deviceCalendar == nil, !p.connected, upcoming.contains(where: { $0.status != "proposed" }) {
            CalendarAsk()
          }
        }
      }
    } else if let block = today.nextBlock, block.start >= Date.now.timeIntervalSince1970 * 1000 {
      VStack(alignment: .leading, spacing: 7) {
        SectionHeader(text: block.status == "proposed" ? "Suggested time" : "Coming up")
        Text(block.title).font(MayaFont.headline)
        Label("\(Format.day(block.start)) at \(Format.time(block.start))", systemImage: "calendar")
          .font(MayaFont.callout).foregroundStyle(Palette.muted)
      }
    }
  }

  // MARK: the week

  @ViewBuilder
  private var weekCard: some View {
    if case .value(let r?) = results.state {
      WeekCard(results: r)
    }
  }
}

// MARK: - Pieces

/// Asked once, when there's something to put on the calendar (calendar/device).
struct CalendarAsk: View {
  @State private var choosing = false
  var body: some View {
    Button {
      choosing = true
    } label: {
      HStack(spacing: 10) {
        Image(systemName: "calendar.badge.plus")
        Text("Choose a calendar for these sessions").font(MayaFont.callout.weight(.semibold))
        Spacer()
      }
      .padding(14)
      .background(RoundedRectangle(cornerRadius: 14).fill(Palette.wash))
      .foregroundStyle(Palette.purple)
    }
    .buttonStyle(PressableStyle())
    .sheet(isPresented: $choosing) { CalendarChooser() }
  }
}

/// Only a current, foreground tap can open the conversation. Changing tabs,
/// locking the phone or receiving a new project cancels a pending handoff.
private struct ResumeConversation: View {
  @Binding var unavailable: Bool
  @Environment(\.openURL) private var openURL
  @Environment(\.scenePhase) private var phase
  @State private var attempt = DraftAttempt()
  @State private var preparing: Task<Void, Never>?

  var body: some View {
    Button {
      guard phase == .active, let id = attempt.begin() else { return }
      Haptics.tap()
      preparing = Task { @MainActor in
        let url = await Actions.conversation()
        guard attempt.end(id), !Task.isCancelled, phase == .active else { return }
        guard let url else { unavailable = true; return }
        openURL(url) { if !$0 { unavailable = true } }
      }
    } label: {
      VideoActionLabel(title: "Text Maya", icon: "message.fill", saving: attempt.active != nil)
    }
    .buttonStyle(PressableStyle())
    .disabled(attempt.active != nil)
    .accessibilityIdentifier("today.messages")
    .accessibilityHint("Opens Messages. You choose what to send.")
    .onChange(of: phase) { _, state in if state != .active { cancel() } }
    .onDisappear { cancel() }
    .task(id: attempt.active) {
      guard let id = attempt.active else { return }
      do { try await Task.sleep(for: .seconds(10)) } catch { return }
      guard attempt.end(id) else { return }
      preparing?.cancel()
      unavailable = true
    }
  }

  private func cancel() {
    attempt.cancel()
    preparing?.cancel()
    preparing = nil
  }
}

private struct TodayPaper<Content: View>: View {
  @ViewBuilder var content: Content
  var body: some View {
    VStack(alignment: .leading, spacing: 19) { content }
      .padding(21)
      .frame(maxWidth: .infinity, alignment: .leading)
      .background(
        LinearGradient(colors: [Palette.wash, Palette.wash.opacity(0.67), Palette.coral.opacity(0.07)],
                       startPoint: .topLeading, endPoint: .bottomTrailing),
        in: RoundedRectangle(cornerRadius: 28, style: .continuous))
      .overlay(RoundedRectangle(cornerRadius: 28, style: .continuous).stroke(Palette.line, lineWidth: 1))
      .contentShape(RoundedRectangle(cornerRadius: 28, style: .continuous))
  }
}

private struct TodayRow: View {
  let icon: String
  let title: String
  let detail: String
  var busy = false

  var body: some View {
    HStack(spacing: 12) {
      Image(systemName: icon)
        .font(.title3.weight(.medium)).foregroundStyle(Palette.purple)
        .frame(width: 44, height: 44).background(Palette.wash, in: Circle())
        .accessibilityHidden(true)
      VStack(alignment: .leading, spacing: 3) {
        Text(title).font(MayaFont.headline)
        Text(detail).font(.subheadline).foregroundStyle(Palette.muted)
      }
      Spacer(minLength: 0)
      if busy { ProgressView() }
      else {
        Image(systemName: "chevron.right").font(.caption.weight(.bold)).foregroundStyle(Palette.muted)
          .accessibilityHidden(true)
      }
    }
    .padding(.horizontal, 7).padding(.vertical, 8)
    .contentShape(Rectangle())
  }
}

/// The home page's iced latte, drawn as three little frames of a first shoot.
struct FirstShootStrip: View {
  var body: some View {
    HStack(spacing: 7) {
      ForEach(0..<3, id: \.self) { index in
        frame(index)
          .background([Color(hex: 0xDFD3FC), Color(hex: 0xFFD6BC), Color(hex: 0xFFAC94)][index])
          .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
          .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(.white, lineWidth: 3))
          .shadow(color: Palette.ink.opacity(0.12), radius: 4, y: 4)
          .rotationEffect(.degrees(Double(index - 1) * 6))
          .offset(y: index == 1 ? -3 : 3)
      }
    }
    .frame(width: 226, height: 98)
    .padding(.vertical, 8)
    .frame(maxWidth: .infinity).accessibilityHidden(true)
  }

  private func frame(_ index: Int) -> some View {
    Canvas { ctx, size in
      ctx.scaleBy(x: size.width / 70, y: size.height / 98)
      let coffee = Color(hex: 0x693632)
      let cream = Color(hex: 0xFFF6DF)
      let ice = Color(hex: 0xA095ED)
      let glass = Path { p in
        p.move(to: CGPoint(x: 12, y: 34))
        p.addLine(to: CGPoint(x: 16, y: 80))
        p.addQuadCurve(to: CGPoint(x: 22, y: 86), control: CGPoint(x: 16, y: 86))
        p.addLine(to: CGPoint(x: 48, y: 86))
        p.addQuadCurve(to: CGPoint(x: 54, y: 80), control: CGPoint(x: 54, y: 86))
        p.addLine(to: CGPoint(x: 58, y: 34))
        p.closeSubpath()
      }
      ctx.fill(Path(ellipseIn: CGRect(x: 8, y: 81, width: 59, height: 9)), with: .color(Palette.ink.opacity(0.13)))
      ctx.fill(glass, with: .color(.white.opacity(0.55)))
      ctx.drawLayer { context in
        context.clip(to: glass)
        if index > 0 {
          context.fill(Path(CGRect(x: 12, y: 42, width: 46, height: 46)), with: .color(coffee))
          let swirl = Path { p in
            p.move(to: CGPoint(x: 8, y: 40))
            p.addCurve(to: CGPoint(x: 65, y: 58), control1: CGPoint(x: 42, y: 41), control2: CGPoint(x: 34, y: 79))
            p.addLine(to: CGPoint(x: 65, y: 77))
            p.addCurve(to: CGPoint(x: 8, y: 48), control1: CGPoint(x: 27, y: 94), control2: CGPoint(x: 40, y: 48))
            p.closeSubpath()
          }
          context.fill(swirl, with: .color(index == 2 ? cream : Color(hex: 0xDE8353)))
        }
      }
      for i in 0..<4 {
        ctx.drawLayer { cube in
          let y = index == 0 ? [69, 69, 52, 18][i] : [52, 52, 41, 43][i]
          cube.translateBy(x: [27, 43, 29, 42][i], y: CGFloat(y))
          cube.rotate(by: .degrees([20, -12, -24, 34][i]))
          let square = Path(roundedRect: CGRect(x: -7, y: -7, width: 14, height: 14), cornerRadius: 3)
          cube.fill(square, with: .color(index == 0 ? ice : cream.opacity(0.65)))
          cube.stroke(square, with: .color(cream), lineWidth: 1.5)
        }
      }
      ctx.stroke(glass, with: .color(cream), style: StrokeStyle(lineWidth: 2.5, lineJoin: .round))
      if index == 1 {
        ctx.fill(Path(roundedRect: CGRect(x: 30, y: -4, width: 8, height: 55), cornerRadius: 4), with: .color(cream))
      } else if index == 2 {
        ctx.stroke(Path { p in
          p.move(to: CGPoint(x: 39, y: 56))
          p.addLine(to: CGPoint(x: 49, y: 15))
          p.addLine(to: CGPoint(x: 63, y: 9))
        }, with: .color(Palette.ink), style: StrokeStyle(lineWidth: 4, lineCap: .round, lineJoin: .round))
      }
    }
  }
}

struct DateTile: View {
  let ms: Double
  var body: some View {
    let d = Date(timeIntervalSince1970: ms / 1000)
    VStack(spacing: 0) {
      Text(d.formatted(.dateTime.weekday(.abbreviated)).uppercased()).font(.caption2.weight(.bold)).foregroundStyle(Palette.coral)
      Text(d.formatted(.dateTime.day())).font(.title3.weight(.bold)).foregroundStyle(Palette.ink)
    }
    .frame(width: 48, height: 52)
    .background(Palette.panel, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
    .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(Palette.line))
  }
}

/// Your last posts: a chart against your normal, then the posts themselves as covers.
struct PostsSection: View {
  /// Avoid judging creators on stale captures. The historical records stay in Analytics.
  nonisolated static func recent(_ posts: [OwnPost], now: Date = .now) -> [OwnPost] {
    let stamp = now.timeIntervalSince1970 * 1000
    return posts.filter { $0.metricsAsOf >= stamp - 48 * 3_600_000 && $0.metricsAsOf <= stamp + 300_000 }
  }

  static func history(_ posts: [OwnPost]) -> some View {
    let last = posts.map(\.metricsAsOf).filter { $0 > 0 && $0 <= Date.now.timeIntervalSince1970 * 1000 }.max()
    return NavigationLink { AnalyticsView() } label: {
      TodayRow(icon: "chart.bar", title: "Past numbers",
        detail: last.map { "Last updated \(Date(timeIntervalSince1970: $0 / 1000).formatted(date: .abbreviated, time: .omitted))" }
          ?? "No recent numbers yet.")
        .foregroundStyle(Palette.ink).multilineTextAlignment(.leading)
    }.buttonStyle(PressableStyle()).accessibilityIdentifier("today.history")
  }

  let posts: [OwnPost]
  let reading: Bool

  var body: some View {
    VStack(alignment: .leading, spacing: 12) {
      NavigationLink { AnalyticsView() } label: {
        HStack(alignment: .firstTextBaseline) {
          SectionHeader(text: "Your numbers")
          Spacer()
          Label("See all", systemImage: "chevron.right").labelStyle(TrailingIcon())
            .font(MayaFont.callout.weight(.semibold)).foregroundStyle(Palette.purple)
        }
      }
      .buttonStyle(.plain)
      if posts.isEmpty {
        EmptyNote(text: reading ? "She's watching your posts now." : "No posts watched yet.")
      } else {
        if let oldest = posts.map(\.metricsAsOf).min() {
          Text("Numbers checked within the last \(max(1, Int(ceil((Date.now.timeIntervalSince1970 * 1000 - oldest) / 3_600_000))))h")
            .font(MayaFont.caption).foregroundStyle(Palette.muted)
        }
        if let normal = Self.normal(posts) {
          NavigationLink { AnalyticsView() } label: { chart(normal: normal) }.buttonStyle(.plain)
        }
        ScrollView(.horizontal, showsIndicators: false) {
          HStack(spacing: 10) {
            ForEach(posts) { PostTile(post: $0) }
          }
          .scrollTargetLayout()
        }
        .scrollTargetBehavior(.viewAligned)
        .scrollClipDisabled()
      }
    }
  }

  private func chart(normal: Double) -> some View {
    VStack(alignment: .leading, spacing: 8) {
      Chart {
        ForEach(Array(posts.reversed().enumerated()), id: \.offset) { i, p in
          BarMark(x: .value("Post", String(i)), y: .value("Views", p.views), width: .ratio(0.62))
            .foregroundStyle(p.views >= normal ? Palette.purple : Palette.purple.opacity(0.25))
            .clipShape(RoundedRectangle(cornerRadius: 5))
        }
      }
      .chartXAxis(.hidden)
      .chartYAxis(.hidden)
      .frame(height: 84)
      HStack(spacing: 14) {
        LegendDot(filled: true, text: "above your normal")
        LegendDot(filled: false, text: "below")
        Spacer()
        Text("normal ≈ \(Format.count(normal))").font(MayaFont.caption.monospacedDigit()).foregroundStyle(Palette.muted)
      }
    }
    .accessibilityElement(children: .ignore)
    .accessibilityLabel("Views of your last \(posts.count) posts; \(posts.filter { $0.views >= normal }.count) were above your normal of \(Format.count(normal))")
  }

  /// Their normal, recovered from the server's multiples (views ÷ multiple), median of those.
  static func normal(_ posts: [OwnPost]) -> Double? {
    let normals = posts.compactMap { p -> Double? in
      guard let m = p.multiple, m > 0 else { return nil }
      return p.views / m
    }.sorted()
    return normals.isEmpty ? nil : normals[normals.count / 2]
  }
}

struct LegendDot: View {
  let filled: Bool
  let text: String
  var body: some View {
    HStack(spacing: 5) {
      RoundedRectangle(cornerRadius: 3).fill(filled ? Palette.purple : Palette.purple.opacity(0.25)).frame(width: 10, height: 10)
      Text(text).font(MayaFont.caption).foregroundStyle(Palette.muted)
    }
  }
}

struct PostTile: View {
  let post: OwnPost
  var body: some View {
    NavigationLink {
      PostNumbersView(post: AnalyticsPost(
        id: post.id, url: post.url, platform: post.platform, createTime: post.createTime, contentType: "video",
        cover: post.cover, headline: Headline(value: post.views, what: "views", basis: "public", asOfHours: nil),
        multiple: post.multiple.map { Multiple(value: $0, basis: "views") }, diagnosis: nil))
    } label: {
      PostCover(url: post.url, stored: post.cover, cornerRadius: 14) { _ in
        ZStack(alignment: .bottomLeading) {
          CoverScrim()
          PlatformMark(platform: post.platform).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topTrailing).padding(8)
          VStack(alignment: .leading, spacing: 4) {
            if let m = post.multiple {
              Text(Format.multiple(m))
                .font(.caption.weight(.bold).monospacedDigit())
                .padding(.horizontal, 7).padding(.vertical, 3)
                .background(m >= 1.5 ? Palette.ok : .black.opacity(0.35), in: Capsule())
            }
            Text(Format.count(post.views)).font(.headline.monospacedDigit())
            Text(Format.day(post.createTime)).font(.caption2)
          }
          .foregroundStyle(.white)
          .padding(10)
        }
        .dynamicTypeSize(...DynamicTypeSize.xLarge) // text over a fixed-size cover can't grow forever
      }
      .frame(width: 124, height: 220)
    }
    .buttonStyle(PressableStyle())
    .accessibilityElement(children: .ignore)
    .accessibilityLabel("Post from \(Format.day(post.createTime)), \(Format.count(post.views)) views\(post.multiple.map { ", \(Format.multiple($0)) your normal" } ?? "")")
  }
}

/// How the week went, in her words, with the Sunday review a tap away (not pasted inline).
struct WeekCard: View {
  let results: Results
  @Environment(\.dynamicTypeSize) private var typeSize
  @State private var showReview = false

  var body: some View {
    VStack(alignment: .leading, spacing: 12) {
      SectionHeader(text: "Your week")
      VStack(alignment: .leading, spacing: 14) {
        Text(RungWords.headline(results.rung.rung)).font(MayaFont.title).foregroundStyle(Palette.ink)
        let layout = typeSize >= .xxLarge
          ? AnyLayout(VStackLayout(alignment: .leading, spacing: 8))
          : AnyLayout(HStackLayout(spacing: 10))
        layout {
          StatTile(value: results.rung.planned.map { "\(Int(results.rung.posted)) of \(Int($0))" } ?? "\(Int(results.rung.posted))", label: "posted")
          if let multiple = results.rung.medianMultiple {
            StatTile(value: Format.multiple(multiple), label: "vs your usual")
          }
          if results.lane.usable, let median = results.lane.medianViews {
            StatTile(value: Format.count(median), label: "peer median")
          }
        }
        if results.lastReview != nil || !results.experiments.isEmpty {
          Button {
            showReview = true
          } label: {
            HStack {
              FlowerMark(size: 22)
              Text("Open my weekly review").font(MayaFont.headline)
              Spacer()
              Image(systemName: "chevron.right").font(.caption.weight(.bold))
            }
            .foregroundStyle(Palette.ink)
            .padding(14)
            .background(Palette.wash, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
          }
          .buttonStyle(PressableStyle())
        }
      }
      .padding(18)
      .background(Palette.panel, in: RoundedRectangle(cornerRadius: 24, style: .continuous))
      .overlay(RoundedRectangle(cornerRadius: 24, style: .continuous).stroke(Palette.line))
    }
    .sheet(isPresented: $showReview) { ReviewSheet(results: results) }
  }
}

struct StatTile: View {
  let value: String
  let label: String
  var body: some View {
    VStack(alignment: .leading, spacing: 2) {
      Text(value).font(.title3.weight(.bold).monospacedDigit()).foregroundStyle(Palette.ink)
        .minimumScaleFactor(0.7).lineLimit(1)
      Text(label).font(MayaFont.caption).foregroundStyle(Palette.muted)
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .padding(12)
    .background(Palette.ground, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
  }
}

struct ReviewSheet: View {
  let results: Results
  @Environment(\.dismiss) private var dismiss

  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: 24) {
          if let review = results.lastReview {
            Text(Format.day(review.ts)).font(MayaFont.kicker).foregroundStyle(Palette.muted)
            BriefNotes(text: review.body)
          }
          if !results.experiments.isEmpty {
            VStack(alignment: .leading, spacing: 10) {
              SectionHeader(text: "Ideas to try")
              ForEach(results.experiments) { e in
                HStack(alignment: .top, spacing: 12) {
                  Image(systemName: e.result == "held" ? "checkmark.circle.fill" : e.result == "failed" ? "xmark.circle" : "circle.dashed")
                    .foregroundStyle(e.result == "held" ? Palette.ok : e.result == "failed" ? Palette.err : Palette.purple)
                  Text(e.text).font(MayaFont.callout).foregroundStyle(Palette.ink)
                }
              }
            }
          }
        }
        .padding(20)
      }
      .background(Palette.ground.ignoresSafeArea())
      .navigationTitle("Weekly review")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
    }
    .presentationDetents([.medium, .large])
    .presentationBackground(Palette.ground)
  }
}

enum RungWords {
  static func headline(_ rung: String) -> String {
    switch rung {
    case "L0": "A lighter week"
    case "L1": "Views dipped this week"
    case "L2": "Fewer interactions per view"
    case "healthy": "Views held up this week"
    default: "Too early to call"
    }
  }
}

struct TrailingIcon: LabelStyle {
  func makeBody(configuration: Configuration) -> some View {
    HStack(spacing: 4) { configuration.title; configuration.icon }
  }
}

/// A gentle press: scale down a touch, spring back.
struct PressableStyle: ButtonStyle {
  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .scaleEffect(configuration.isPressed ? 0.97 : 1)
      .animation(.spring(duration: 0.25, bounce: 0.3), value: configuration.isPressed)
  }
}

struct NoAccountNote: View {
  var body: some View {
    EmptyNote(text: "This sign-in isn't linked to a Maya account yet. Finish setting up and she'll start here.")
  }
}

/// Day one: while her first read runs, show the work on their own posts (live counts, the last one
/// she watched); once it lands, what she saw, for a few days. Nothing to do here; it's a receipt.
struct ReadingState: Decodable, Equatable {
  let stage: String
  let posts: Double
  let watched: Double
  let toWatch: Double
  let lastWatched: String?
  let summary: String?
  let topFormat: String?
  let readAt: Double?
}

struct ReadingCard: View {
  let state: ReadingState
  @State private var retrying = false
  @State private var problem: String?

  var body: some View {
    if state.stage == "empty" || state.stage == "failed" {
      Card {
        VStack(alignment: .leading, spacing: 8) {
          Text(state.stage == "empty" ? "No posts to review yet" : "Maya couldn’t finish reviewing your posts")
            .font(MayaFont.headline).foregroundStyle(Palette.ink)
          Text("Your account is connected. You can make a video now, or check for posts again later.")
            .font(MayaFont.callout).foregroundStyle(Palette.muted)
          if let problem { Text(problem).font(MayaFont.caption).foregroundStyle(Palette.err) }
          Button(retrying ? "Trying again…" : "Try again") {
            Task {
              retrying = true
              let result = try? await convex.mutation("onboarding/start:retryReading", with: [:]) as RetryResult
              problem = result?.ok == true ? nil : result?.error ?? "Couldn’t start a new check. Try again later."
              retrying = false
            }
          }
            .font(MayaFont.callout.weight(.semibold)).foregroundStyle(Palette.purple)
            .disabled(retrying)
        }
      }
    } else if state.stage != "read" {
      Card {
        HStack(alignment: .top, spacing: 12) {
          ProgressView().padding(.top, 2)
          VStack(alignment: .leading, spacing: 6) {
            Text("Maya’s looking through your posts").font(MayaFont.headline).foregroundStyle(Palette.ink)
            Text(progressLine).font(MayaFont.callout).foregroundStyle(Palette.muted)
            if let last = state.lastWatched, !last.isEmpty {
              Text("Just watched: \u{201C}\(last)\u{201D}").font(MayaFont.caption).foregroundStyle(Palette.muted).lineLimit(2)
            }
          }
        }
      }
    }
  }

  private var progressLine: String {
    if state.posts == 0 { return "Pulling in your posts now." }
    let read = "\(Int(state.posts)) posts in"
    return state.toWatch > 0 ? "\(read), watched \(Int(state.watched)) of \(Int(state.toWatch))." : "\(read), watching them now."
  }
}

private struct RetryResult: Decodable {
  let ok: Bool
  let error: String?
}

/// The engagement round: up to five fresh posts from accounts she watches for them. They open one,
/// comment themselves and optionally keep track of the ones they visited.
struct EngageRound: Decodable, Equatable {
  struct Item: Decodable, Equatable, Identifiable {
    let platform: String
    let handle: String
    let postId: String
    let url: String
    let hoursAgo: Double
    let views: Double
    let comments: Double
    let caption: String?
    let why: String
    let done: Bool
    /// From her lane-wide sweep: a creator they don't watch yet.
    var fromLane: Bool? = nil
    var id: String { "\(platform):\(postId)" }
  }
  let items: [Item]
  let doneToday: Double
  let goal: Double
  let streak: Double
}

struct EngageCard: View {
  let round: EngageRound
  @Environment(\.openURL) private var openURL

  var body: some View {
    VStack(alignment: .leading, spacing: 12) {
      HStack(alignment: .firstTextBaseline) {
        SectionHeader(text: "Worth a comment today")
        Spacer()
        Text(progress).font(MayaFont.caption.monospacedDigit()).foregroundStyle(Palette.muted)
      }
      Card {
        VStack(spacing: 0) {
          ForEach(Array(round.items.enumerated()), id: \.element.id) { index, item in
            if index > 0 { Divider().padding(.vertical, 10) }
            HStack(alignment: .top, spacing: 12) {
              Button {
                Haptics.tap()
                if let url = URL(string: item.url) { openURL(url) }
              } label: {
                VStack(alignment: .leading, spacing: 3) {
                  HStack(spacing: 6) {
                    Text("@\(item.handle)").font(MayaFont.headline).foregroundStyle(Palette.ink)
                    if item.fromLane == true { Chip(text: "New to you") }
                  }
                  if let caption = item.caption, !caption.isEmpty {
                    Text(caption).font(MayaFont.callout).foregroundStyle(Palette.ink).lineLimit(2).multilineTextAlignment(.leading)
                  }
                  Text("\(age(item.hoursAgo)) · \(Format.count(item.views)) views · \(item.why.replacingOccurrences(of: "new to you, in your lane: ", with: ""))")
                    .font(MayaFont.caption).foregroundStyle(Palette.muted).multilineTextAlignment(.leading)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
              }
              .buttonStyle(.plain)
              .accessibilityHint("Opens the post")
              Button {
                guard !item.done else { return }
                Task { await Actions.markCommented(platform: item.platform, postId: item.postId, handle: item.handle) }
              } label: {
                Image(systemName: item.done ? "checkmark.circle.fill" : "circle")
                  .font(.title2)
                  .foregroundStyle(item.done ? Palette.ok : Palette.line)
              }
              .buttonStyle(.plain)
              .accessibilityLabel(item.done ? "Commented" : "Mark as commented")
            }
          }
        }
      }
      Text("Open a post if it interests you. Leave a comment if you have something to add.")
        .font(MayaFont.caption).foregroundStyle(Palette.muted)
    }
  }

  private var progress: String {
    round.doneToday > 0 ? "\(Int(round.doneToday)) comments today" : "Optional"
  }

  private func age(_ hours: Double) -> String {
    hours < 1 ? "just now" : hours < 24 ? "\(Int(hours))h ago" : "\(Int(hours / 24))d ago"
  }
}
