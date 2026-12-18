import ConvexMobile
import EventKit
import SwiftUI

/// Keep the same routes as the links Maya sends in Messages. A handle alone
/// never means the creator has granted Maya access to analytics.
struct SettingsView: View {
  let settings: CreatorSettings
  @State private var tiktok = Live<SocialStatus?>("connections/zernio:status")
  @State private var google: GoogleCalendar.Status?
  @State private var checkingGoogle = true
  @Environment(\.scenePhase) private var phase
  @State private var confirmSignOut = false
  @State private var confirmDelete = false
  @State private var deleting = false
  @State private var deleteProblem: String?

  var body: some View {
    List {
      Section {
        NavigationLink { ContactSettingsView(initial: settings) } label: {
          SettingsRow("Messages & quiet hours", icon: "moon", value: settings.messageChoice)
        }
        .accessibilityIdentifier("settings.messages")
        if let consent = settings.aiSharing {
          NavigationLink { AssistantSharingView(owner: consent.owner) } label: {
            SettingsRow("Privacy", icon: "hand.raised", value: "Assistant data")
          }
          .accessibilityIdentifier("settings.privacy")
        }
      }
      Section {
        NavigationLink { TikTokSettingsView() } label: {
          SettingsRow("TikTok", icon: "music.note", value: tiktokLabel)
        }
        .accessibilityIdentifier("settings.tiktok")
        NavigationLink { CalendarSettingsView() } label: {
          SettingsRow("Your calendar", icon: "calendar", value: calendarLabel)
        }
        .accessibilityIdentifier("settings.calendar")
        if !Fixtures.enabled {
          NavigationLink {
            List { NearbySection() }
              .settingsPage("Nearby event ideas")
          } label: {
            SettingsRow("Nearby event ideas", icon: "location", value: Nearby.shared.setting.label)
          }
          .accessibilityIdentifier("settings.nearby")
        }
      } header: { SectionHeader(text: "Your accounts") }
      Section {
        if settings.beta == true {
          SettingsRow("Creator beta", icon: "sparkles", value: "Complimentary")
          if !Fixtures.enabled { PilotFeedbackLink() }
        } else {
          NavigationLink { PlanView() } label: {
            SettingsRow("Your plan", icon: "creditcard", value: settings.planName)
          }
        }
      } header: { SectionHeader(text: "Plan") }
      if Fixtures.enabled {
        Text("You’re in preview mode. Sign-in is skipped.")
          .font(MayaFont.callout).foregroundStyle(Palette.muted)
      } else {
        AccountExportSection()
        accountActions
      }
    }
    .settingsPage("Settings")
    .task { if !Fixtures.enabled { await tiktok.run() } }
    .task(id: phase) {
      guard phase == .active else { return }
      checkingGoogle = true
      let status = await GoogleCalendar.status()
      guard !Task.isCancelled else { return }
      google = status
      checkingGoogle = false
    }
    .task(id: phase) { if phase == .active, !Fixtures.enabled { await Nearby.shared.inspect() } }
    .confirmationDialog("Sign out of Maya on this phone?", isPresented: $confirmSignOut, titleVisibility: .visible) {
      Button("Sign out", role: .destructive) { Task { await SessionActions.signOut() } }
    } message: {
      Text("Your message preferences stay in place. To pause texts, open Messages & quiet hours.")
    }
    .modifier(AccountDeletionDialog(presented: $confirmDelete, deleting: $deleting, problem: $deleteProblem))
  }

  private var accountActions: some View {
    Section {
      Button("Sign out", role: .destructive) { confirmSignOut = true }
      Button(role: .destructive) { confirmDelete = true } label: {
        HStack {
          Text("Delete account")
          if deleting { Spacer(); ProgressView() }
        }
      }
      if let deleteProblem {
        Text(deleteProblem).font(MayaFont.callout).foregroundStyle(Palette.err)
      }
    }
    .disabled(deleting)
  }

  private var tiktokLabel: String {
    #if DEBUG
    if Fixtures.enabled { return SocialStatus.rehearsal(connected: false).settingsLabel }
    #endif
    switch tiktok.state {
    case .loading: return "Checking…"
    case .value(let status?): return status.settingsLabel
    case .value(nil), .failed: return "Check access"
    }
  }

  private var calendarLabel: String {
    if CalendarSync.pendingDisconnect { return "Finish disconnecting" }
    if checkingGoogle { return "Checking…" }
    guard let google else { return "Check Google" }
    if google.needsReconnect { return "Reconnect Google" }
    if google.waiting { return "Sync delayed" }
    if google.connected { return CalendarSync.granted ? "Google and iPhone" : "Google" }
    return CalendarSync.granted ? "iPhone" : "Off"
  }
}

private extension SocialStatus {
  var settingsLabel: String {
    switch state {
    case .ready: readable?.handle ?? "Connected"
    case .repair: "Reconnect"
    case .waiting: "Waiting"
    case .unavailable: "Check access"
    case .ambiguous: "Choose one account"
    case .disconnecting: "Finish disconnecting"
    case .disconnected: "Not connected"
    }
  }
}

private extension Nearby.Setting {
  var label: String {
    switch self {
    case .off: "Off on this iPhone"
    case .thisPhone: "This iPhone"
    case .anotherPhone: "Another device"
    case .stopping: "Finish clearing city"
    }
  }
}

struct TikTokSettingsView: View {
  var body: some View {
    List { TikTokSection() }
      .settingsPage("TikTok")
  }
}

extension View {
  func settingsPage(_ title: String) -> some View {
    self
      .scrollContentBackground(.hidden)
      .listSectionSpacing(22)
      .background(Palette.ground)
      .tint(Palette.purple)
      .navigationTitle(title)
      .navigationBarTitleDisplayMode(.inline)
  }
}

/// A short value sits beside the title when possible. Long handles, time zones
/// and larger type use the full row width without truncating the current choice.
struct SettingsRow: View {
  let title: String
  let icon: String
  let value: String
  let accessory: String?
  @Environment(\.dynamicTypeSize) private var typeSize

  init(_ title: String, icon: String, value: String, accessory: String? = nil) {
    self.title = title
    self.icon = icon
    self.value = value
    self.accessory = accessory
  }

  var body: some View {
    HStack(spacing: 12) {
      if !typeSize.isAccessibilitySize {
        Image(systemName: icon)
          .foregroundStyle(Palette.purple).frame(width: 22)
          .accessibilityHidden(true)
      }
      let name = Text(title).font(MayaFont.body).foregroundStyle(Palette.ink)
      let choice = Text(value).font(.subheadline).foregroundStyle(Palette.muted)
      ViewThatFits(in: .horizontal) {
        HStack(spacing: 8) { name.fixedSize(); Spacer(minLength: 0); choice.fixedSize() }
        VStack(alignment: .leading, spacing: 3) { name; choice }
          .fixedSize(horizontal: false, vertical: true)
          .frame(maxWidth: .infinity, alignment: .leading)
      }
      if let accessory {
        Image(systemName: accessory).font(.callout.weight(.medium))
          .foregroundStyle(Palette.purple).accessibilityHidden(true)
      }
    }
    .frame(maxWidth: .infinity, minHeight: 32, alignment: .leading)
    .padding(.vertical, 2)
    .multilineTextAlignment(.leading)
    .contentShape(Rectangle())
    .accessibilityElement(children: .combine)
  }
}

/// Google Calendar (connected, needs a reconnect, or not) and the iPhone calendar (on, off in iPhone Settings,
/// or not asked yet). With Google connected, sessions go there and the phone keeps no second copy.
private struct CalendarSettingsView: View {
  @State private var granted = CalendarSync.granted
  @State private var choosing = false
  @State private var stopPhone = false
  @State private var google: GoogleCalendar.Status?
  @State private var checkingGoogle = true
  @State private var disconnectTarget: GoogleCalendar.Status?
  @State private var busy = false
  @State private var problem: String?
  @State private var confirmDisconnect = false
  @Environment(\.scenePhase) private var phase
  @State private var revoking = CalendarSync.pendingDisconnect

  var body: some View {
    List {
      Section {
        let scope = Text("Google shares busy times and short event titles that Maya can use for filming ideas. If both calendars are connected, Maya adds your sessions to Google.")
          .font(MayaFont.callout).foregroundStyle(Palette.muted).accessibilityIdentifier("calendar.google.scope")
        if google?.connected == true {
          DisclosureGroup("What Google shares") { scope }
        } else { scope }
        googleActions
        if let problem { Text(problem).font(MayaFont.callout).foregroundStyle(Palette.err) }
      } header: { SectionHeader(text: "Google Calendar") }
      Section {
        let scope = Text("Share 21 days of busy times from one calendar. Other event titles stay on your phone.")
          .font(MayaFont.callout).foregroundStyle(Palette.muted).accessibilityIdentifier("calendar.phone.scope")
        if granted {
          DisclosureGroup("What iPhone shares") { scope }
        } else if !revoking { scope }
        phoneActions
      } header: { SectionHeader(text: "iPhone calendar") }
    }
    .settingsPage("Your calendar")
    .task { await refreshGoogle() }
    .onChange(of: phase) { _, phase in
      if phase == .active {
        granted = CalendarSync.granted
        revoking = CalendarSync.pendingDisconnect
        if !busy, !confirmDisconnect { Task { await refreshGoogle() } }
      }
    }
    .sheet(isPresented: $choosing) { CalendarChooser { granted = true; revoking = false; problem = nil } }
    .confirmationDialog("Disconnect iPhone calendar?", isPresented: $stopPhone, titleVisibility: .visible) {
      Button("Disconnect", role: .destructive) {
        Task {
          busy = true
          revoking = !(await CalendarSync.disconnect())
          granted = false
          busy = false
        }
      }
    } message: {
      Text("Maya will stop syncing and clear busy times. Sessions already on this calendar will stay there.")
    }
    .confirmationDialog("Disconnect Google Calendar?", isPresented: $confirmDisconnect, titleVisibility: .visible) {
      Button("Disconnect", role: .destructive) {
        guard let target = disconnectTarget else { return }
        Task {
          busy = true
          let session = MayaAuthProvider.confirmedSession
          problem = await GoogleCalendar.disconnect(target)
          await refreshGoogle()
          busy = false
          if problem == nil, let session, session == MayaAuthProvider.confirmedSession { await CalendarSync.sync() }
        }
      }
    } message: {
      Text("Maya will stop syncing and try to remove upcoming sessions from Google. If Google access has expired, copies may remain there. Your iPhone calendar takes over if it's on.")
    }
  }

  @ViewBuilder private var googleActions: some View {
    if let connection = google {
      if connection.connected {
        SettingsRow("Google Calendar", icon: "calendar", value: "Connected")
      } else {
        if connection.waiting {
          Text("Google Calendar couldn’t sync. Maya will retry.")
        } else if connection.needsReconnect {
          Text("Google Calendar needs access again. Reconnect or disconnect it to use your iPhone calendar.")
        }
        Button(connection.linked ? "Reconnect Google Calendar" : "Connect Google Calendar") {
          Task {
            busy = true
            problem = await GoogleCalendar.connect()
            await refreshGoogle()
            busy = false
          }
        }
        .disabled(busy || checkingGoogle)
        .accessibilityIdentifier("calendar.google.connect")
      }
      if connection.linked {
        Button("Disconnect Google Calendar", role: .destructive) {
          disconnectTarget = connection
          confirmDisconnect = true
        }
        .disabled(busy || checkingGoogle)
      }
    } else if checkingGoogle {
      ProgressView("Checking Google Calendar…")
    } else {
      Text("Couldn't check Google Calendar.")
      Button("Try again") { Task { await refreshGoogle() } }.disabled(busy)
    }
  }

  @ViewBuilder private var phoneActions: some View {
    if granted {
      let selected = CalendarSync.writable().first { $0.id == CalendarSync.chosenId }
      SettingsRow("iPhone calendar", icon: "calendar", value: selected?.title ?? "Connected")
      Button("Change iPhone calendar") { choosing = true }.disabled(busy)
      Button("Disconnect iPhone calendar", role: .destructive) { stopPhone = true }.disabled(busy)
    } else if revoking {
      Text("Sync is off on this phone. Reconnect to the internet to remove previously shared busy times.")
      Button("Retry disconnect") {
        Task { busy = true; revoking = !(await CalendarSync.disconnect()); busy = false }
      }.disabled(busy)
    } else {
      Button("Choose an iPhone calendar") { choosing = true }.disabled(busy)
        .accessibilityIdentifier("calendar.phone.choose")
    }
  }

  private func refreshGoogle() async {
    checkingGoogle = true
    google = await GoogleCalendar.status()
    checkingGoogle = false
  }
}

/// Available from the first signed-in screen. A code or a linked phone is
/// never required to remove the account. Confirmation belongs to this session.
struct AccountDeletionDialog: ViewModifier {
  @Binding var presented: Bool
  @Binding var deleting: Bool
  @Binding var problem: String?
  @State private var confirmation = ""
  @State private var owner: ShareSession?

  private var confirmed: Bool {
    confirmation.trimmingCharacters(in: .whitespacesAndNewlines).uppercased() == "DELETE"
  }

  func body(content: Content) -> some View {
    content
      .onChange(of: presented) { _, showing in
        if showing {
          confirmation = ""
          owner = Fixtures.enabled ? nil : MayaAuthProvider.confirmedSession
        }
      }
      .alert("Delete your Maya account?", isPresented: $presented) {
        TextField("Type DELETE", text: $confirmation)
          .textInputAutocapitalization(.characters).autocorrectionDisabled()
        Button("Cancel", role: .cancel) { confirmation = "" }
        Button("Delete account", role: .destructive) {
          guard confirmed, !deleting, !Fixtures.enabled else { return }
          confirmation = ""
          guard let owner, MayaAuthProvider.confirmedSession == owner else {
            problem = "Sign in again to delete this account."
            return
          }
          deleting = true
          Task {
            problem = await SessionActions.deleteAccount(for: owner)
            deleting = false
          }
        }
        .disabled(!confirmed || deleting)
      } message: {
        Text("This stops Maya’s texts, cancels any subscription and removes your account, projects, messages and saved files from Maya. Payment records and messages on your phone may remain.\n\nThis can’t be undone. Save a copy first if you want one. Type DELETE to confirm.")
      }
  }
}

@MainActor
enum SessionActions {
  /// Through the Convex client, so its auth state flips to signed-out (and RootView shows
  /// the welcome screen) as well as ending the Clerk session.
  static func signOut() async {
    guard !Fixtures.enabled else { return }
    CalendarSync.forget()
    ShareSetup.forget() // the share extension stops sending as them
    // The skipped-step marks belong to this person, not the phone.
    for key in ["connectSeen", "watchSeen", "calendarSeen", "nearbySeen", "meetSkipped"] { UserDefaults.standard.removeObject(forKey: "onboarding.\(key)") }
    await convex.logout()
  }

  /// Deletion runs on the server (cancel the plan, disconnect everything, purge every row, then the
  /// sign-in itself); the app signs out as soon as it's accepted. Returns a problem to show, or nil.
  static func deleteAccount(for session: ShareSession) async -> String? {
    guard !Fixtures.enabled, MayaAuthProvider.confirmedSession == session else {
      return "Sign in to manage your account."
    }
    struct R: Decodable { let ok: Bool; let reason: String? }
    do {
      let r: R = try await convex.mutation("account/deletion:requestDelete", with: ["confirm": "DELETE"])
      guard r.ok else { return "That didn't go through: \(r.reason ?? "try again in a moment")." }
      guard !Task.isCancelled, MayaAuthProvider.confirmedSession == session else { return nil }
      await signOut()
      return nil
    } catch {
      return "That didn't go through. Check your connection and try again."
    }
  }
}

/// A separate choice for event ideas. A calendar or a market selected in Deals never enables it.
private struct NearbySection: View {
  @Environment(\.scenePhase) private var phase
  @Environment(\.openURL) private var openURL
  @State private var starting = false
  @State private var stopping = false
  @State private var problem: String?
  private let nearby = Nearby.shared

  var body: some View {
    Section {
      SettingsRow("City sharing", icon: "location", value: nearby.setting.label)
      switch nearby.setting {
      case .off:
        scope
        Button("Share my city") {
          let session = MayaAuthProvider.confirmedSession
          starting = true
          problem = nil
          Task {
            let ok = await nearby.ask(for: session)
            guard session == MayaAuthProvider.confirmedSession else { return }
            starting = false
            if ok { await nearby.refresh() }
            else if nearby.setting == .off, !stopping {
              problem = "Check your connection and iPhone location permission, then try again."
            }
          }
        }.disabled(starting || stopping)
        if problem != nil, let url = URL(string: UIApplication.openSettingsURLString) {
          Button("Open iPhone Settings") { openURL(url) }
        }
      case .thisPhone, .anotherPhone:
        stopButton("Stop sharing and forget city")
        DisclosureGroup("How city sharing works") { scope }
      case .stopping:
        Text("Sharing has stopped on this phone. Maya still needs a connection to clear the city on your account. We’ll retry when you reopen the app.")
        stopButton("Retry clearing city")
      }
      if let problem { Text(problem).font(MayaFont.callout).foregroundStyle(Palette.err) }
    }
    .task(id: phase) { if phase == .active { await nearby.inspect() } }
  }

  private var scope: some View {
    VStack(alignment: .leading, spacing: 10) {
      Text("On days you open Maya, your phone can share your city and region for event searches and suggestions. Maya and her search and language providers never get your coordinates.")
      Text("Your city and matches expire after a week without a refresh. Saved ideas stay on your list.")
    }
    .font(MayaFont.callout).foregroundStyle(Palette.muted)
  }

  private func stopButton(_ title: String) -> some View {
    Button(title, role: .destructive) {
      let session = MayaAuthProvider.confirmedSession
      stopping = true
      problem = nil
      Task {
        let ok = await nearby.stop(for: session)
        guard session == MayaAuthProvider.confirmedSession else { return }
        stopping = false
        if !ok, nearby.setting == .anotherPhone {
          problem = "Your sharing settings changed on another device. Check them before trying again."
        }
      }
    }.disabled(stopping)
  }
}

/// The saved server setting is authoritative, including changes from a second phone.
private struct AssistantSharingView: View {
  let owner: String
  @State private var live = Live<CreatorSettings?>("ui:settings")
  @State private var preview: CreatorSettings.AISharing?
  @State private var saving = false
  @State private var retry = 0
  @State private var problem: String?

  var body: some View {
    List {
      Section {
        switch live.state {
        case .loading: ProgressView()
        case .failed:
          Text("Couldn’t load your choice.")
          Button("Try again") { retry += 1 }
        case .value(let settings):
          if let choice = preview ?? settings?.aiSharing, choice.owner == owner {
            Text(PilotLegal.aiDetails).font(MayaFont.callout)
              .accessibilityIdentifier("privacy.details")
            Toggle(PilotLegal.aiLabel, isOn: Binding(
              get: { choice.enabled },
              set: { enabled in
                guard !saving, enabled != choice.enabled else { return }
                problem = nil
                saving = true
                Task { await save(choice, enabled: enabled) }
              }
            ))
            .accessibilityIdentifier("privacy.permission")
            .disabled(saving)
            if saving { ProgressView() }
            if let problem { Text(problem).font(MayaFont.callout).foregroundStyle(Palette.err) }
          } else {
            Text("Reopen Settings to check your account.")
          }
        }
      } header: {
        SectionHeader(text: "Assistant data")
      } footer: {
        Text("Turning this off pauses Maya’s replies and new requests to these providers. Your saved work stays here. It won’t recall anything already shared.")
      }
      Section {
        Link("Privacy policy", destination: PilotLegal.privacy)
        Link("Terms", destination: PilotLegal.terms)
      }
    }
    .settingsPage("Privacy")
    .task(id: retry) { await live.run() }
  }

  private func save(_ choice: CreatorSettings.AISharing, enabled: Bool) async {
    defer { saving = false }
    if Fixtures.enabled {
      preview = .init(owner: owner, enabled: enabled, revision: choice.revision + 1)
      return
    }
    struct Result: Decodable { let ok: Bool }
    do {
      let result: Result = try await convex.mutation("core/aiConsent:set", with: [
        "owner": choice.owner, "enabled": enabled, "revision": choice.revision
      ])
      if !result.ok { problem = "Your settings changed. Check your choice and try again." }
    } catch {
      problem = "Couldn’t confirm this change. Check your connection and try again."
    }
  }
}
