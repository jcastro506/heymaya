import EventKit
import SwiftUI

/// The account side of Maya, behind the gear on You: how she texts you, your accounts,
/// your plan, sign out, delete your account.
struct SettingsView: View {
  let settings: CreatorSettings
  @State private var confirmSignOut = false
  @State private var confirmDelete = false
  @State private var confirmation = ""
  @State private var deleting = false
  @State private var deleteProblem: String?
  @State private var connecting = false
  @State private var connectProblem: String?

  var body: some View {
    List {
      Section("How she texts you") {
        NavigationLink { ContactSettingsView(initial: settings) } label: {
          LabeledContent("Messages & quiet hours", value: settings.contactLabel)
        }
        row("Tone", settings.tone.capitalized)
        row("Time zone", settings.timezone.replacingOccurrences(of: "_", with: " "))
      }
      Section("Your accounts") {
        if let tiktok = settings.handles.tiktok {
          row("TikTok", "@\(tiktok)")
        } else {
          Button("Connect TikTok") {
            Task {
              connecting = true
              defer { connecting = false }
              connectProblem = await OnboardingModel().connect(platform: "tiktok")
            }
          }
          .disabled(connecting || Fixtures.enabled)
          if let connectProblem { Text(connectProblem).font(MayaFont.caption).foregroundStyle(Palette.err) }
        }
      }
      Section {
        CalendarRow()
      } header: {
        Text("Your calendar")
      } footer: {
        Text("iPhone shares busy times for 21 days from one calendar. Google Calendar also shares short event titles, which Maya can review for filming ideas. If both are connected, sessions go on Google.")
      }
      if !Fixtures.enabled { AccountExportSection() }
      Section("Plan") {
        if settings.beta == true { LabeledContent("Creator beta", value: "Complimentary") }
        else { NavigationLink { PlanView() } label: { LabeledContent("Your plan", value: settings.planName) } }
      }
      Section {
        if Fixtures.enabled {
          Text("Preview mode: sign-in is skipped, so there's nothing to sign out of.")
            .font(MayaFont.caption).foregroundStyle(Palette.muted)
        } else {
          Button("Sign out", role: .destructive) { confirmSignOut = true }
        }
      } footer: {
        Text("Signing out leaves your message preferences in place. You can pause texts in Messages & quiet hours.")
      }
      if !Fixtures.enabled {
        Section {
          Button(role: .destructive) { confirmation = ""; confirmDelete = true } label: {
            HStack {
              Text("Delete account")
              if deleting { Spacer(); ProgressView() }
            }
          }
          .disabled(deleting)
        } footer: {
          Text(deleteProblem ?? "Stops Maya’s texts, cancels any subscription and removes your account, projects, messages and saved files from Maya. Payment records and the messages on your phone may remain.")
        }
      }
    }
    .scrollContentBackground(.hidden)
    .background(Palette.ground)
    .navigationTitle("Settings")
    .navigationBarTitleDisplayMode(.inline)
    .confirmationDialog("Sign out of Maya on this phone?", isPresented: $confirmSignOut, titleVisibility: .visible) {
      Button("Sign out", role: .destructive) { Task { await SessionActions.signOut() } }
    }
    .alert("Delete your Maya account?", isPresented: $confirmDelete) {
      TextField("Type DELETE", text: $confirmation).textInputAutocapitalization(.characters).autocorrectionDisabled()
      Button("Cancel", role: .cancel) { confirmation = "" }
      Button("Delete account", role: .destructive) {
        Task {
          deleting = true
          deleteProblem = await SessionActions.deleteAccount()
          deleting = false
        }
      }
      .disabled(confirmation.trimmingCharacters(in: .whitespacesAndNewlines).uppercased() != "DELETE")
    } message: {
      Text("This can’t be undone. Save a copy first if you want one. Type DELETE to confirm.")
    }
  }

  private func row(_ label: String, _ value: String) -> some View {
    LabeledContent(label, value: value)
  }
}

/// Google Calendar (connected, needs a reconnect, or not) and the iPhone calendar (on, off in iPhone Settings,
/// or not asked yet). With Google connected, sessions go there and the phone keeps no second copy.
private struct CalendarRow: View {
  @State private var granted = CalendarSync.granted
  @State private var choosing = false
  @State private var stopPhone = false
  @State private var google: GoogleCalendar.Status?
  @State private var busy = false
  @State private var problem: String?
  @State private var confirmDisconnect = false
  @Environment(\.scenePhase) private var phase
  @State private var revoking = CalendarSync.pendingDisconnect

  var body: some View {
    Group {
      if google?.connected == true {
        LabeledContent("Google Calendar", value: "Connected")
        Button("Disconnect Google Calendar", role: .destructive) { confirmDisconnect = true }.disabled(busy)
      } else {
        Button(google?.needsReconnect == true ? "Reconnect Google Calendar" : "Connect Google Calendar") {
          Task { busy = true; problem = await GoogleCalendar.connect(); google = await GoogleCalendar.status(); busy = false }
        }
        .disabled(busy)
      }
      if granted {
        let selected = CalendarSync.writable().first { $0.id == CalendarSync.chosenId }
        LabeledContent("iPhone calendar", value: selected?.title ?? "Connected")
        Button("Change iPhone calendar") { choosing = true }.disabled(busy)
        Button("Disconnect iPhone calendar", role: .destructive) { stopPhone = true }.disabled(busy)
      } else if revoking {
        Text("Sync is off on this phone. Reconnect to the internet to remove previously shared busy times.")
        Button("Retry disconnect") {
          Task { busy = true; revoking = !(await CalendarSync.disconnect()); busy = false }
        }.disabled(busy)
      } else {
        Button("Choose an iPhone calendar") { choosing = true }.disabled(busy)
      }
      if let problem { Text(problem).font(MayaFont.caption).foregroundStyle(Palette.err) }
    }
    .task { google = await GoogleCalendar.status() }
    .onChange(of: phase) { _, phase in
      if phase == .active { granted = CalendarSync.granted; revoking = CalendarSync.pendingDisconnect }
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
        Task { busy = true; await GoogleCalendar.disconnect(); google = await GoogleCalendar.status(); await CalendarSync.sync(); busy = false }
      }
    } message: {
      Text("Your upcoming sessions come off Google and go on your iPhone's calendar instead, if it's on.")
    }
  }
}

@MainActor
enum SessionActions {
  /// Through the Convex client, so its auth state flips to signed-out (and RootView shows
  /// the welcome screen) as well as ending the Clerk session.
  static func signOut() async {
    CalendarSync.forget()
    ShareSetup.forget() // the share extension stops sending as them
    // The skipped-step marks belong to this person, not the phone.
    for key in ["connectSeen", "watchSeen", "calendarSeen", "nearbySeen", "meetSkipped"] { UserDefaults.standard.removeObject(forKey: "onboarding.\(key)") }
    await convex.logout()
  }

  /// Deletion runs on the server (cancel the plan, disconnect everything, purge every row, then the
  /// sign-in itself); the app signs out as soon as it's accepted. Returns a problem to show, or nil.
  static func deleteAccount() async -> String? {
    struct R: Decodable { let ok: Bool; let reason: String? }
    do {
      let r: R = try await convex.mutation("account/deletion:requestDelete", with: ["confirm": "DELETE"])
      guard r.ok else { return "That didn't go through: \(r.reason ?? "try again in a moment")." }
      await signOut()
      return nil
    } catch {
      return "That didn't go through. Check your connection and try again."
    }
  }
}
