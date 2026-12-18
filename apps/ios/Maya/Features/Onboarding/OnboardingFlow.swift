import SwiftUI

/// Signed in, not set up yet: the four steps, then the tabs. Each screen moves on when the server
/// says it's done (the plan lands from payment, an account from the connect, pairing from their text).
struct OnboardingGate: View {
  @State private var model: OnboardingModel
  @State private var attempt = 0
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  init(preview: OnboardingStep? = nil) {
    _model = State(initialValue: OnboardingModel(preview: preview))
  }

  private var waitingForAccount: Bool {
    #if DEBUG
    if model.preview && attempt == 0 && ProcessInfo.processInfo.arguments.contains("-MayaDelayedStart") {
      return true
    }
    #endif
    return !model.loaded
  }

  var body: some View {
    Group {
      if model.loadFailed {
        ContentUnavailableView {
          Label("Couldn’t load your account", systemImage: "wifi.exclamationmark")
        } description: {
          Text("Check your connection and try again.")
        } actions: {
          Button("Try again") { attempt += 1 }.buttonStyle(.borderedProminent)
          Button("Sign out") { Task { await SessionActions.signOut() } }
        }
      } else if waitingForAccount {
        LaunchView(retry: { attempt += 1 }, signOut: { Task { await SessionActions.signOut() } })
      } else if model.step == .done && !model.celebrate {
        MainTabs()
      } else {
        OnboardingFlow(model: model)
      }
    }
    .animation(reduceMotion ? nil : .smooth(duration: 0.25), value: model.step)
    .task(id: attempt) { await model.run() }
    // "You're in" once, only for someone who went through the steps here (not a returning user), and
    // only if they skipped texting her: when their START lands they're in Messages, and coming back
    // to the app should land on Home with nothing left to tap.
    .onChange(of: model.step) { old, new in
      if new == .done, old != .done, model.sawSteps, !(model.progress?.paired ?? false) { model.celebrate = true; Haptics.success() }
    }
  }
}

struct OnboardingFlow: View {
  @Bindable var model: OnboardingModel

  var body: some View {
    ZStack {
      Palette.ground.ignoresSafeArea()
      Group { switch model.step {
      case .name: NameStep(model: model)
      case .plan:
        if model.pilot { InviteStep(model: model) } else { PlanStep(model: model) }
      case .connect: ConnectStep(model: model)
      case .watch: WatchStep(model: model)
      case .calendar: CalendarStep(model: model)
      case .nearby: NearbyStep(model: model)
      case .meet: MeetStep(model: model)
      case .done: DoneStep(paired: model.progress?.paired ?? false) { model.celebrate = false }
      } }
      .environment(model)
    }
    .onAppear { model.sawSteps = true }
  }
}

// MARK: - The frame every step shares

private struct StepFrame<Content: View, Footer: View>: View {
  @Environment(OnboardingModel.self) private var model
  @Environment(\.dynamicTypeSize) private var type
  @Environment(\.verticalSizeClass) private var verticalSize
  private var scrollFooter: Bool { type.isAccessibilitySize || verticalSize == .compact }
  let step: OnboardingStep
  let kicker: String
  let title: String
  let subtitle: String
  var showSteps = true
  @ViewBuilder var content: Content
  @ViewBuilder var footer: Footer

  var body: some View {
    VStack(spacing: 0) {
      if showSteps {
        HStack(spacing: 10) {
          if model.canGoBack {
            Button { Haptics.tap(); model.back() } label: {
              Image(systemName: "chevron.left").font(.headline).foregroundStyle(Palette.ink).frame(width: 44, height: 44)
            }
            .accessibilityLabel("Back")
          }
          HStack(spacing: 6) {
            ForEach(1...model.totalSteps, id: \.self) { i in
              Capsule().fill(i <= model.stepNumber ? Palette.purple : Palette.line).frame(height: 4)
            }
          }
          .accessibilityElement(children: .ignore)
          .accessibilityLabel("Step \(model.stepNumber) of \(model.totalSteps)")
          MayaMark(size: 29).padding(.leading, 6)
        }
        .frame(minHeight: 44)
        .padding(.horizontal, 24)
        .padding(.top, 6)
      }

      ScrollView {
        VStack(alignment: .leading, spacing: 20) {
          VStack(alignment: .leading, spacing: 8) {
            Text(kicker.uppercased()).font(MayaFont.kicker).kerning(0.8).foregroundStyle(Palette.purple)
            Text(title).font(MayaFont.display).foregroundStyle(Palette.ink).fixedSize(horizontal: false, vertical: true)
              .accessibilityAddTraits(.isHeader)
            Text(subtitle).font(MayaFont.body).foregroundStyle(Palette.muted).lineSpacing(2).fixedSize(horizontal: false, vertical: true)
          }
          content
          if scrollFooter { VStack(spacing: 12) { footer }.frame(maxWidth: .infinity) }
        }
        .padding(.horizontal, 24)
        .padding(.top, 24)
        .padding(.bottom, 24)
        .frame(maxWidth: .infinity, alignment: .leading)
      }
      .scrollDismissesKeyboard(.interactively)

      if !scrollFooter {
        VStack(spacing: 10) { footer }
          .padding(.horizontal, 24)
          .padding(.top, 12)
          .padding(.bottom, 8)
          .background(Palette.ground)
      }
    }
  }
}

private struct PrimaryButton: View {
  let title: String
  var busy = false
  var disabled = false
  let action: () -> Void

  var body: some View {
    Button {
      Haptics.tap()
      action()
    } label: {
      ZStack {
        Text(title).opacity(busy ? 0 : 1)
        if busy { ProgressView().tint(.white) }
      }
      .font(MayaFont.headline)
      .frame(maxWidth: .infinity, minHeight: 48)
    }
    .buttonStyle(.borderedProminent)
    .buttonBorderShape(.roundedRectangle(radius: 16))
    .disabled(disabled || busy)
  }
}

private struct Problem: View {
  let text: String?
  var body: some View {
    if let text { Text(text).font(MayaFont.callout).foregroundStyle(Palette.err).frame(maxWidth: .infinity, alignment: .leading) }
  }
}

// MARK: - 1. Plan

// MARK: - 0. Their name

/// What Maya should call them (2026-10-02): required, pre-filled from sign-in, one tap when it's right.
private struct NameStep: View {
  let model: OnboardingModel
  @State private var name = ""
  @State private var busy = false
  @State private var problem: String?
  @FocusState private var focused: Bool

  var body: some View {
    StepFrame(step: .name, kicker: "Hi", title: "What should Maya call you?", subtitle: "Your first name, or what friends call you.") {
      VStack(alignment: .leading, spacing: 10) {
        TextField("First name", text: $name)
          .textContentType(.givenName)
          .textInputAutocapitalization(.words)
          .autocorrectionDisabled()
          .submitLabel(.continue)
          .font(MayaFont.title)
          .padding(16)
          .background(RoundedRectangle(cornerRadius: 16).fill(Palette.panel))
          .overlay(RoundedRectangle(cornerRadius: 16).stroke(focused ? Palette.purple : Palette.line, lineWidth: focused ? 2 : 1))
          .focused($focused)
          .onSubmit(save)
        Problem(text: problem)
      }
    } footer: {
      PrimaryButton(title: "Continue", busy: busy, disabled: name.trimmingCharacters(in: .whitespaces).isEmpty, action: save)
    }
    .onAppear {
      if name.isEmpty { name = model.progress?.firstName ?? "" }
      focused = name.isEmpty
    }
  }

  private func save() {
    guard !busy else { return }
    focused = false
    busy = true
    Task { problem = await model.saveName(name); busy = false }
  }
}

private struct InviteStep: View {
  let model: OnboardingModel
  @State private var code = ""
  @State private var adult = false
  @FocusState private var typingCode: Bool
  @State private var busy = false
  @State private var problem: String?

  var body: some View {
    let paused = model.progress?.enrollment == "closed"
    StepFrame(step: .plan, kicker: "Creator pilot", title: "Your invitation",
      subtitle: paused ? "New spots are paused. Please try again later." : "Try every feature free during the pilot. No card or automatic renewal.") {
      if !paused {
        SecureField("Invitation code", text: $code)
          .textContentType(.oneTimeCode)
          .accessibilityIdentifier("onboarding.invite")
          .textInputAutocapitalization(.characters).autocorrectionDisabled()
          .focused($typingCode)
          .font(.body.monospaced()).foregroundStyle(Palette.ink)
          .padding(16)
          .background(Palette.panel, in: RoundedRectangle(cornerRadius: 16))
          .overlay(RoundedRectangle(cornerRadius: 16).stroke(typingCode ? Palette.purple : Palette.line, lineWidth: typingCode ? 2 : 1))
        Toggle("I’m 18 or older", isOn: $adult)
          .accessibilityIdentifier("onboarding.adult")
          .onChange(of: adult) { _, _ in typingCode = false }
        Text("Maya is a software assistant. She can make mistakes. You decide what to share and post.")
          .font(MayaFont.callout).foregroundStyle(Palette.muted)
        HStack(spacing: 18) {
          Link("Privacy", destination: URL(string: "https://hey-maya.ai/privacy")!)
          Link("Terms", destination: URL(string: "https://hey-maya.ai/terms")!)
        }
        Problem(text: problem)
      }
    } footer: {
      if !paused {
        PrimaryButton(title: "Join the pilot", busy: busy, disabled: !adult || code.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty) {
          typingCode = false
          busy = true
          Task { problem = await model.redeem(code: code.trimmingCharacters(in: .whitespacesAndNewlines), adult: adult); busy = false }
        }
      }
      Button("Sign out") { Task { await SessionActions.signOut() } }
    }
  }
}

private struct ShootPickerStyle: ViewModifier {
  let large: Bool
  @ViewBuilder func body(content: Content) -> some View {
    if large { content.pickerStyle(.menu) }
    else { content.pickerStyle(.segmented) }
  }
}

struct StarterStep: View {
  let model: OnboardingModel
  var fromToday = false
  var back: () -> Void
  @State private var format = "change"
  @State private var subject = ""
  @FocusState private var typingSubject: Bool
  @Environment(\.dynamicTypeSize) private var type
  @State private var camera = "hands"
  @State private var minutes = 10.0
  @State private var problem: String?
  @State private var busy = false
  private var example: String {
    switch format {
    case "pick": return "my two favorite sneakers"
    case "routine": return "my morning coffee routine"
    default: return "my desk setup"
    }
  }

  var body: some View {
    StepFrame(step: .connect, kicker: "A first shoot", title: "Make one small video.",
      subtitle: "Pick something already in front of you. You’ll get a three-shot plan you can try in ten minutes.", showSteps: !fromToday) {
      Picker("What to film", selection: $format) {
        Text("A change").tag("change")
        Text("A routine").tag("routine")
        Text("A choice").tag("pick")
      }.modifier(ShootPickerStyle(large: type.isAccessibilitySize))
      VStack(alignment: .leading, spacing: 8) {
        Text(format == "pick" ? "What two things are you choosing between?" : format == "routine" ? "Which routine?" : "What would you change?")
          .font(MayaFont.headline)
        TextField("For example, " + example, text: $subject, axis: .vertical)
          .accessibilityIdentifier("starter.subject")
          .lineLimit(1...3).textFieldStyle(.roundedBorder).textInputAutocapitalization(.never)
          .focused($typingSubject)
        Text("Leave out names, addresses and private details.").font(MayaFont.caption).foregroundStyle(Palette.muted)
      }
      VStack(alignment: .leading, spacing: 8) {
        Text("How would you like to film?").font(MayaFont.headline)
        Picker("How to film", selection: $camera) {
          Text("Hands only").tag("hands")
          Text("Voiceover").tag("voice")
          Text("On camera").tag("face")
        }.modifier(ShootPickerStyle(large: type.isAccessibilitySize))
      }
      VStack(alignment: .leading, spacing: 8) {
        Text("Time you usually have").font(MayaFont.headline)
        Picker("Available time", selection: $minutes) {
          Text("10 min").tag(10.0)
          Text("30 min").tag(30.0)
          Text("1 hour").tag(60.0)
        }.modifier(ShootPickerStyle(large: type.isAccessibilitySize))
      }
      Problem(text: problem)
    } footer: {
      PrimaryButton(title: "Save my shoot", busy: busy, disabled: subject.trimmingCharacters(in: .whitespacesAndNewlines).count < 2) {
        Task {
          busy = true
          typingSubject = false
          problem = await model.firstShoot(subject: subject, format: format, camera: camera, minutes: minutes)
          busy = false
          if fromToday && problem == nil { back() }
        }
      }
      Button("Go back", action: back).disabled(busy)
    }
  }
}

private struct PlanStep: View {
  let model: OnboardingModel
  @State private var plans = Live<Plans?>("ui:plans")
  /// Nil until they tap one; the server's first offered plan until then.
  @State private var picked: String?
  private var chosen: String { Plans.chosen(picked, from: tiers) }
  @State private var annual = false
  @State private var busy = false
  @State private var problem: String?

  private var tiers: [Plans.Tier] {
    if model.preview { return Fixtures.load("ui:plans", as: Plans.self)?.tiers ?? [] }
    if case .value(let p?) = plans.state { return p.tiers }
    return []
  }

  var body: some View {
    StepFrame(step: .plan, kicker: "Your plan", title: "Try Maya free for a week.", subtitle: "Seven days free. If she's not worth it, cancel in one tap.") {
      Picker("Billing", selection: $annual) {
        Text("Monthly").tag(false)
        Text("Yearly · 2 months free").tag(true)
      }
      .pickerStyle(.segmented)

      if tiers.isEmpty {
        SkeletonRows(count: 3)
      } else {
        VStack(spacing: 12) {
          ForEach(tiers) { t in
            TierCard(tier: t, annual: annual, selected: chosen == t.tier) { picked = t.tier }
          }
        }
      }
      Problem(text: problem)
    } footer: {
      PrimaryButton(title: "Start my free week", busy: busy, disabled: tiers.isEmpty) {
        Task {
          busy = true
          problem = await model.checkout(tier: chosen, interval: annual ? "annual" : "monthly")
          busy = false
        }
      }
      Text("You'll add a card on the next screen. Apple Pay works too.")
        .font(MayaFont.caption).foregroundStyle(Palette.muted)
    }
    .task { if !model.preview { await plans.run() } }
  }

}

private struct TierCard: View {
  let tier: Plans.Tier
  let annual: Bool
  let selected: Bool
  let choose: () -> Void

  var body: some View {
    Button(action: { Haptics.tap(); choose() }) {
      HStack(alignment: .top, spacing: 12) {
        Image(systemName: selected ? "checkmark.circle.fill" : "circle")
          .font(.title3)
          .foregroundStyle(selected ? Palette.purple : Palette.line)
        VStack(alignment: .leading, spacing: 4) {
          HStack(alignment: .firstTextBaseline) {
            Text(tier.label).font(MayaFont.headline).foregroundStyle(Palette.ink)
            Spacer()
            Text(annual ? tier.annual : tier.monthly).font(MayaFont.headline.monospacedDigit()).foregroundStyle(Palette.ink)
            Text(annual ? "/yr" : "/mo").font(MayaFont.caption).foregroundStyle(Palette.muted)
          }
          Text(tier.blurb).font(MayaFont.callout).foregroundStyle(Palette.muted).multilineTextAlignment(.leading)
        }
      }
      .padding(16)
      .background(RoundedRectangle(cornerRadius: 18).fill(selected ? Palette.wash : Palette.panel))
      .overlay(RoundedRectangle(cornerRadius: 18).stroke(selected ? Palette.purple : Palette.line, lineWidth: selected ? 2 : 1))
    }
    .buttonStyle(.plain)
    .accessibilityAddTraits(selected ? .isSelected : [])
  }
}

// MARK: - 2. Connect

/// Starter invitations and existing subscribers have different entry paths.
enum ConnectWords {
  static let title = "Connect your TikTok."
  static let subtitle = "Maya can use your posts to help plan your next video."
}

private struct ConnectStep: View {
  let model: OnboardingModel
  @State private var first = false
  private var hasStarter: Bool { model.pilot || model.progress?.enrollment != nil }
  private var ready: Bool { model.social?.readable != nil }

  var body: some View {
    if first {
      StarterStep(model: model) { first = false }
    } else {
      options
    }
  }

  private var options: some View {
    StepFrame(step: .connect, kicker: "Your first video", title: model.pilot ? "Where do we start?" : ConnectWords.title,
      subtitle: model.pilot ? "Use the posts you’ve already made or start with something you can film today." : ConnectWords.subtitle) {
      if hasStarter {
        Button { first = true } label: {
          HStack(spacing: 14) {
            Image(systemName: "camera.fill").foregroundStyle(Palette.purple).frame(width: 44, height: 44).background(Palette.panel, in: Circle())
            VStack(alignment: .leading, spacing: 4) {
              Text("Plan my first video").font(MayaFont.headline).foregroundStyle(Palette.ink)
              Text("Three shots. No TikTok needed.").font(MayaFont.caption).foregroundStyle(Palette.muted)
            }
            Spacer()
            Image(systemName: "chevron.right")
          }.padding(16).background(Palette.wash, in: RoundedRectangle(cornerRadius: 18))
        }.buttonStyle(.plain).accessibilityIdentifier("onboarding.starter")
      }
      if let status = model.social {
        TikTokAccess(social: status, model: model, onboarding: true)
          .padding(16)
          .background(RoundedRectangle(cornerRadius: 18).fill(Palette.panel))
          .overlay(RoundedRectangle(cornerRadius: 18).stroke(ready ? Palette.ok.opacity(0.5) : Palette.line))
      } else {
        ProgressView("Checking TikTok")
      }
    } footer: {
      if ready {
        PrimaryButton(title: "Continue with TikTok") { model.connectSeen = true }
      } else if hasStarter {
        Text("Haven’t posted yet? Start with a video. You can connect later in Settings.")
          .font(MayaFont.caption).foregroundStyle(Palette.muted)
      }
    }
  }
}

// MARK: - 3. Meet her

private struct MeetStep: View {
  let model: OnboardingModel
  @Environment(\.openURL) private var openURL
  @State private var busy = false
  @State private var waiting = false
  @State private var problem: String?
  var body: some View {
    StepFrame(step: .meet, kicker: "Last step", title: "Finish in Messages.",
      subtitle: "Tap Text Maya, then send the draft to connect this phone. Maya will reply there.") {
      VStack(alignment: .leading, spacing: 14) {
        if let shot = model.progress?.firstShot {
          VStack(alignment: .leading, spacing: 8) {
            Label("Your first shot", systemImage: "viewfinder")
              .font(MayaFont.headline).foregroundStyle(Palette.purple)
            Text(shot).font(MayaFont.body).foregroundStyle(Palette.ink)
              .fixedSize(horizontal: false, vertical: true)
            Text("Find the rest of your shot list in Today after you connect.")
              .font(MayaFont.callout).foregroundStyle(Palette.muted)
          }
          .frame(maxWidth: .infinity, alignment: .leading)
          .padding(18).background(Palette.wash, in: RoundedRectangle(cornerRadius: 20))
          .accessibilityIdentifier("pair.firstShot")
        } else {
          Label("Text a draft, a TikTok link or a question whenever you need help.", systemImage: "paperclip")
            .font(MayaFont.body).foregroundStyle(Palette.ink)
        }
        if waiting {
          Text("Waiting for your text. Keep the code in the draft so Maya can recognize you.")
            .font(MayaFont.callout).foregroundStyle(Palette.muted)
            .accessibilityIdentifier("pair.pending")
        }
        Problem(text: problem)
        if model.progress?.beta == true && !model.preview && !Fixtures.enabled {
          PilotFeedbackLink(setup: true)
        }
      }
    } footer: {
      PrimaryButton(title: waiting ? "Open Messages again" : "Text Maya", busy: busy) {
        Task {
          busy = true
          let r = await model.meet()
          busy = false
          guard !Task.isCancelled, model.step == .meet else { return }
          problem = r.problem
          if let link = r.link {
            waiting = true
            openURL(link) { opened in
              if !opened { waiting = false; problem = "Messages couldn’t open. Try on an iPhone with texting turned on." }
            }
          } else if model.preview { waiting = true }
        }
      }
      .accessibilityIdentifier("pair.open")
      Text(model.progress?.beta == true
        ? "Send to agree to texts from Maya. After setup, up to three check-ins a week, plus replies and requested reminders. Change this in You. Reply STOP anytime. Message and data rates may apply."
        : "By texting Maya you agree to get texts from her. Message and data rates may apply. Reply STOP anytime.")
        .font(MayaFont.caption).foregroundStyle(Palette.muted).multilineTextAlignment(.center)
    }
  }
}

// MARK: - 4. Favorites (theirs; she offers more by text once her read is done)

private struct WatchStep: View {
  let model: OnboardingModel
  @State private var handle = ""
  @State private var busy = false
  @State private var problem: String?

  var body: some View {
    StepFrame(step: .watch, kicker: "Your favorites", title: "Who do you love watching?", subtitle: "Add a few creators you like. She watches them for ideas.") {
      VStack(alignment: .leading, spacing: 10) {
        HStack(spacing: 8) {
          platformIcon.accessibilityLabel("TikTok")
          TextField("@handle", text: $handle)
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
            .submitLabel(.done)
            .padding(12)
            .background(RoundedRectangle(cornerRadius: 12).fill(Palette.panel))
            .overlay(RoundedRectangle(cornerRadius: 12).stroke(Palette.line))
            .onSubmit(add)
          Button("Add", action: add)
            .buttonStyle(.bordered)
            .disabled(handle.trimmingCharacters(in: .whitespaces).isEmpty || busy)
        }
        if !model.watched.isEmpty {
          ForEach(model.watched) { w in
            HStack(spacing: 10) {
              Image(systemName: "music.note").foregroundStyle(Palette.purple).frame(width: 20)
              Text("@\(w.handle)").font(MayaFont.headline).foregroundStyle(Palette.ink)
              Spacer()
              Image(systemName: "checkmark.circle.fill").foregroundStyle(Palette.ok)
            }
            .padding(12)
            .background(RoundedRectangle(cornerRadius: 12).fill(Palette.panel))
          }
        }
      }
      Problem(text: problem)
    } footer: {
      PrimaryButton(title: model.watched.isEmpty ? "Skip for now" : "Done") { model.watchSeen = true }
    }
  }

  private var platformIcon: some View {
    Image(systemName: "music.note")
      .frame(width: 44, height: 44)
      .background(RoundedRectangle(cornerRadius: 12).fill(Palette.wash))
      .foregroundStyle(Palette.purple)
  }

  private func add() {
    Task { busy = true; problem = await model.addOwn(platform: "tiktok", handle: handle); if problem == nil { handle = "" }; busy = false }
  }
}

// MARK: - 5. Calendar (asked here so her first plan can go straight on it; Apple doesn't let it be required)

/// The words, kept out of the view so the copy test can read them.
enum CalendarWords {
  static let title = "Make room to film."
  static let subtitle = "Maya can plan around your week and add sessions you book. You can also skip this."
  static let phone = "iPhone calendar"
  static let phoneHelp = "Share busy times from one calendar. Your other event titles stay on your phone."
  static let google = "Google Calendar"
  static let googleHelp = "Share times and short titles from your primary Google Calendar for filming ideas. Add sessions you book."
  static let pick = "Put sessions on"
}

private struct CalendarStep: View {
  let model: OnboardingModel
  @State private var busy: String?
  @State private var problem: String?
  @State private var phone = CalendarSync.granted
  @State private var google = false
  @State private var choosingCalendar = false

  var body: some View {
    StepFrame(step: .calendar, kicker: "Your calendar", title: CalendarWords.title, subtitle: CalendarWords.subtitle) {
      VStack(spacing: 12) {
        card(id: "phone", icon: "calendar", title: CalendarWords.phone, help: CalendarWords.phoneHelp, done: phone, doneLine: "On") {
          choosingCalendar = true
        }
        card(id: "google", icon: "g.circle", title: CalendarWords.google, help: CalendarWords.googleHelp, done: google, doneLine: "Connected. Sessions go here") {
          busy = "google"
          problem = model.preview ? nil : await GoogleCalendar.connect()
          google = problem == nil
          busy = nil
        }
      }
      Problem(text: problem)
    } footer: {
      PrimaryButton(title: "Continue", disabled: busy != nil || !(phone || google)) { model.calendarSeen = true }
      Button("Not now") { model.calendarSeen = true }
        .disabled(busy != nil)
        .font(MayaFont.callout).foregroundStyle(Palette.muted)
    }
    .sheet(isPresented: $choosingCalendar) { CalendarChooser(preview: model.preview) { phone = true } }
    .task { google = model.preview ? false : (await GoogleCalendar.status()?.connected ?? false) }
  }

  private func card(id: String, icon: String, title: String, help: String, done: Bool, doneLine: String, action: @escaping () async -> Void) -> some View {
    HStack(spacing: 14) {
      Image(systemName: icon)
        .font(.title3)
        .frame(width: 44, height: 44)
        .background(Circle().fill(Palette.wash))
        .foregroundStyle(Palette.purple)
      VStack(alignment: .leading, spacing: 2) {
        Text(title).font(MayaFont.headline).foregroundStyle(Palette.ink)
        Text(done ? doneLine : help).font(MayaFont.caption).foregroundStyle(done ? Palette.ok : Palette.muted)
      }
      Spacer()
      if done {
        Image(systemName: "checkmark.circle.fill").font(.title2).foregroundStyle(Palette.ok)
      } else {
        Button {
          Haptics.tap()
          problem = nil
          Task { await action() }
        } label: {
          if busy == id { ProgressView() } else { Text(id == "google" ? "Connect" : "Use").font(MayaFont.headline) }
        }
        .buttonStyle(.bordered)
        .disabled(busy != nil)
      }
    }
    .padding(16)
    .background(RoundedRectangle(cornerRadius: 18).fill(Palette.panel))
    .overlay(RoundedRectangle(cornerRadius: 18).stroke(done ? Palette.ok.opacity(0.5) : Palette.line))
  }
}

// MARK: - 6. Nearby (2026-11-13: what's on near them, wherever they are; "while using the app", a city only)

/// The words, kept out of the view so the copy test can read them.
enum NearbyWords {
  static let title = "Want ideas for events near you?"
  static let subtitle = "When you open Maya, share your city and region about once a day for event searches. The city expires after a week. Turn it off anytime in Maya’s Settings."
  static let allow = "Share my city"
  static let later = "City sharing couldn’t start. You can skip it and try again in Maya’s Settings."
}

private struct NearbyStep: View {
  let model: OnboardingModel
  @State private var busy = false
  @State private var problem: String?
  @State private var request: Task<Void, Never>?

  var body: some View {
    StepFrame(step: .nearby, kicker: "Near you", title: NearbyWords.title, subtitle: NearbyWords.subtitle) {
      Label("Change this any time in Settings.", systemImage: "location")
        .font(MayaFont.callout).foregroundStyle(Palette.muted)
      Problem(text: problem)
    } footer: {
      PrimaryButton(title: NearbyWords.allow, busy: busy) {
        let session = MayaAuthProvider.confirmedSession
        busy = true
        request = Task {
          let ok = model.preview ? true : await Nearby.shared.ask(for: session)
          guard !Task.isCancelled, model.preview || session == MayaAuthProvider.confirmedSession else { return }
          busy = false
          if ok {
            request = nil
            model.nearbySeen = true
            if !model.preview { await Nearby.shared.refresh() }
          } else { problem = NearbyWords.later }
        }
      }
      Button("Not now") {
        request?.cancel()
        model.nearbySeen = true
      }
      .font(MayaFont.callout).foregroundStyle(Palette.muted)
    }
    .onDisappear { request?.cancel() }
  }
}

// MARK: - Done

private struct DoneStep: View {
  let paired: Bool
  let finish: () -> Void

  var body: some View {
    VStack(spacing: 0) {
      Spacer()
      FlowerMark(size: 88).padding(.bottom, 24)
      Text("You're in.").font(MayaFont.display).foregroundStyle(Palette.ink)
      Text(paired
        ? "Your phone is paired. Open Today for your next step or text Maya a question."
        : "Your work lives in Today. Pair in Messages to ask Maya about it.")
        .font(MayaFont.body).foregroundStyle(Palette.muted)
        .multilineTextAlignment(.center)
        .padding(.top, 10)
        .padding(.horizontal, 32)
      Spacer()
      PrimaryButton(title: "Open Maya", action: finish)
        .padding(.horizontal, 24)
        .padding(.bottom, 28)
    }
  }
}
