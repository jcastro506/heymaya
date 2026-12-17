import ConvexMobile
import SwiftUI

struct PilotStudy: Decodable, Equatable {
  let owner: String
  let revision: Double
  let version: Double
  let enabled: Bool
  let until: Double?
  let hasPost: Bool
  let useful: String?
  let feeling: String?

  var lease: [String: ConvexEncodable?] {
    ["owner": owner, "revision": revision, "version": version]
  }

  func active(at date: Date) -> Bool {
    guard enabled, let until, until.isFinite else { return false }
    return until > date.timeIntervalSince1970 * 1000
  }

  enum Response: String, CaseIterable {
    case helpful, off, proud, unsure, no
    var field: String {
      switch self {
      case .helpful, .off: "useful"
      case .proud, .unsure, .no: "feeling"
      }
    }
    var title: String {
      switch self {
      case .helpful: "Yes, it helped"
      case .off: "It missed the mark"
      case .proud: "Yes, I am"
      case .unsure: "I’m not sure yet"
      case .no: "No"
      }
    }
  }
  func selected(_ choice: Response) -> Bool {
    (choice.field == "useful" ? useful : feeling) == choice.rawValue
  }
  func update(_ choice: Response) -> [String: ConvexEncodable?] {
    var input = lease
    input[choice.field] = selected(choice) ? "clear" : choice.rawValue
    return input
  }
}

/// No dashboard tracking, background subscription or prompt until they tap.
struct PilotFeedbackLink: View {
  var setup = false
  var posted = false
  @State private var showing = false
  var body: some View {
    Button { showing = true } label: {
      if posted {
        Text("Give feedback on your first post").font(MayaFont.callout)
      } else if setup {
        Text("Optional · Help improve Maya").font(MayaFont.callout)
      } else {
        Label("Help improve Maya", systemImage: "bubble.left.and.text.bubble.right")
      }
    }
    .accessibilityIdentifier("study.open")
    .sheet(isPresented: $showing) { PilotFeedbackView() }
  }
}

private struct PilotFeedbackView: View {
  @Environment(\.dismiss) private var dismiss
  @State private var info = Live<PilotStudy?>("account/usage:settings")
  @State private var working = false
  @State private var error: String?
  @State private var retry = 0
  var body: some View {
    NavigationStack {
      List {
        switch info.state {
        case .loading: ProgressView("Checking your choice…")
        case .failed:
          Text("Couldn’t check your choice. Connect to the internet and try again.")
          Button("Retry") { retry += 1 }
        case .value(nil):
          Text("This option is available during the creator beta.")
        case .value(let snapshot?):
          controls(snapshot)
        }
        if let error {
          Text(error).foregroundStyle(Palette.err).accessibilityIdentifier("study.error")
        }
      }
      .navigationTitle("Help improve Maya")
      .navigationBarTitleDisplayMode(.inline)
      .interactiveDismissDisabled(working)
      .toolbar {
        ToolbarItem(placement: .confirmationAction) {
          Button("Done") { dismiss() }.disabled(working)
        }
      }
      .task(id: retry) { await info.run() }
    }
  }

  @ViewBuilder private func controls(_ snapshot: PilotStudy) -> some View {
    let on = snapshot.active(at: .now)
    Section {
      Text("Maya works the same either way. If you join, we count the days you open a brief, work on a video, use Messages or explore brand opportunities. We also count pairing, pauses and deliveries. You can answer two optional questions.")
      Text("These counts stay linked to your account for up to 35 days. They leave out your words, videos, links and location. The team sees group results.")
      if on, let until = snapshot.until {
        LabeledContent("Sharing ends", value: Date(timeIntervalSince1970: until / 1000).formatted(date: .abbreviated, time: .omitted))
        Button("Stop and erase my feedback", role: .destructive) {
          choose(snapshot, enabled: false)
        }
        .accessibilityIdentifier("study.withdraw")
      } else {
        Button("Share progress for 35 days") { choose(snapshot, enabled: true) }
          .accessibilityIdentifier("study.join")
      }
    } header: {
      Text(on ? "Sharing progress" : "Optional feedback is off")
    } footer: {
      Text("Turning this off erases these counts and answers. Your projects and messages stay put. You can change this in Settings.")
    }
    .disabled(working)

    if on {
      choices("Was Maya’s last suggestion useful?", [.helpful, .off], snapshot)
      if snapshot.hasPost {
        choices("Think of the first video you marked posted since joining the study. Are you glad you made it?", [.proud, .unsure, .no], snapshot)
      }
    }
    if working { ProgressView("Saving…") }
  }

  private func choices(_ title: String, _ options: [PilotStudy.Response], _ snapshot: PilotStudy) -> some View {
    Section {
      ForEach(options, id: \.self) { option in
        let selected = snapshot.selected(option)
        Button {
          send("account/usage:feedback", input: snapshot.update(option))
        } label: {
          HStack {
            Text(option.title)
            Spacer()
            if selected { Image(systemName: "checkmark") }
          }
        }
        .accessibilityIdentifier("study." + option.rawValue)
        .accessibilityAddTraits(selected ? .isSelected : [])
      }
    } header: { Text(title) }
      footer: { Text("Optional. Tap a selected answer to clear it.") }
      .disabled(working)
  }

  private func choose(_ snapshot: PilotStudy, enabled: Bool) {
    var input = snapshot.lease
    input["enabled"] = enabled
    send("account/usage:choose", input: input)
  }

  private func send(_ mutation: String, input: [String: ConvexEncodable?]) {
    guard !working, !Fixtures.enabled, let session = MayaAuthProvider.confirmedSession else {
      error = "Sign in again to save this choice."
      return
    }
    working = true
    error = nil
    Task { @MainActor in
      defer { working = false }
      guard !Task.isCancelled, session == MayaAuthProvider.confirmedSession else { return }
      do {
        let ok: Bool = try await convex.mutation(mutation, with: input)
        guard session == MayaAuthProvider.confirmedSession else { return }
        if !ok { error = "Your settings changed. Check the current choice and try again." }
      } catch {
        guard session == MayaAuthProvider.confirmedSession else { return }
        self.error = "Couldn’t confirm this change. Check your connection and try again."
      }
    }
  }
}

/// Keep the work itself usable offline. Only an active opt-in can submit
/// that a full brief opened. A scrolled card is a different interaction.
struct PilotBrief: View {
  let idea: String
  let posted: Bool
  @State private var status = Live<PilotStudy?>("account/usage:settings")

  private var current: PilotStudy? {
    guard case .value(let snapshot?) = status.state, snapshot.active(at: .now) else { return nil }
    return snapshot
  }

  var body: some View {
    VStack {
      if posted, let choice = current, choice.hasPost, choice.feeling == nil {
        PilotFeedbackLink(posted: true)
      }
    }
    .task { if !Fixtures.enabled { await status.run() } }
    .task(id: current?.revision) {
      guard let snapshot = current, !Fixtures.enabled,
            MayaAuthProvider.confirmedSession != nil, !Task.isCancelled else { return }
      var input = snapshot.lease
      input["idea"] = idea
      let _: Bool? = try? await convex.mutation("account/usage:briefOpened", with: input)
    }
  }
}
