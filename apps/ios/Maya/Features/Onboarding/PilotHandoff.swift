import SwiftUI

/// Keep the disclosure and the policy links identical at signup and in settings.
enum PilotLegal {
  static let aiLabel = "Allow AI assistance"
  static let aiDetails = "To reply, Maya shares your texts, clips you send, saved details and selected posts with Google Gemini and OpenRouter’s AI providers. She can make mistakes."

  // Release currently points at the pilot. Never construct a policy host from a supplied URL.
  static func site(for deployment: String) -> URL {
    let production = URL(string: deployment)?.host?.lowercased() == "resilient-mandrill-621.convex.cloud"
    return URL(string: production ? "https://hey-maya.ai" : "https://staging.hey-maya.ai")!
  }
  static let privacy = site(for: Env.convexURL).appendingPathComponent("privacy")
  static let terms = site(for: Env.convexURL).appendingPathComponent("terms")
}

/// The creator allows one draft to open. A response from the server can admit
/// them but can never authorize another launch after the app loses focus.
struct DraftAttempt: Equatable {
  private(set) var active: UUID?

  mutating func begin() -> UUID? {
    guard active == nil else { return nil }
    let id = UUID()
    active = id
    return id
  }
  mutating func end(_ id: UUID) -> Bool {
    guard active == id else { return false }
    active = nil
    return true
  }
  mutating func cancel() { active = nil }
}

/// A single step after authentication. The Convex receipt, never the button
/// tap or an OS success callback, determines whether Today is available.
struct PilotHandoff: View {
  let model: OnboardingModel
  @Environment(\.openURL) private var openURL
  @Environment(\.scenePhase) private var phase
  @FocusState private var typing: Bool
  @State private var code = ""
  @State private var adult = false
  @State private var aiConsent = false
  @State private var redeemed = false
  @State private var waiting = false
  @State private var problem: String?
  @State private var confirmDelete = false
  @State private var deleting = false
  @State private var draft = DraftAttempt()
  @State private var preparing: Task<Void, Never>?
  @State private var launch: UUID?

  private var admitted: Bool { redeemed || model.progress?.beta == true }
  private var closed: Bool { !admitted && model.progress?.enrollment != "open" }
  private var busy: Bool { draft.active != nil }
  private var invitation: String { code.trimmingCharacters(in: .whitespacesAndNewlines) }
  private var canContinue: Bool { !closed && !busy && (admitted || adult && aiConsent && !invitation.isEmpty) }

  var body: some View {
    GeometryReader { size in
      ScrollView {
        VStack(alignment: .leading, spacing: 0) {
          HStack {
            MayaMark(size: 36)
            Spacer()
            if deleting {
              ProgressView().accessibilityLabel("Deleting account")
            } else {
              Menu {
                Button("Sign out", systemImage: "rectangle.portrait.and.arrow.right") {
                  stopPreparing()
                  if !model.preview && !Fixtures.enabled { Task { await SessionActions.signOut() } }
                }
                Button("Delete account", systemImage: "trash", role: .destructive) {
                  stopPreparing()
                  typing = false
                  confirmDelete = true
                }
              } label: {
                HStack(spacing: 5) {
                  Text("Account").font(MayaFont.callout)
                  Image(systemName: "chevron.down").font(.caption2.weight(.semibold))
                }
                .foregroundStyle(Palette.muted).frame(minHeight: 44)
              }
              .accessibilityIdentifier("onboarding.account")
            }
          }
          .padding(.bottom, 32)
          if closed {
            title("Invitations are paused.")
            note("Keep your code for when spots reopen.")
          } else if admitted {
            title("Finish in Messages.")
            if waiting {
              note("Waiting for your text. Send the draft with its code to connect.")
                .accessibilityIdentifier("pair.pending")
            } else {
              note("Send the prefilled text to connect this phone.")
            }
            if let shot = model.progress?.firstShot {
              Label(shot, systemImage: "viewfinder")
                .foregroundStyle(Palette.ink)
                .font(MayaFont.headline)
                .fixedSize(horizontal: false, vertical: true)
                .padding(18).frame(maxWidth: .infinity, alignment: .leading)
                .background(Palette.wash, in: RoundedRectangle(cornerRadius: 18))
                .padding(.top, 24)
                .accessibilityIdentifier("pair.firstShot")
            }
          } else {
            title("Your invitation")
            note("Free during the beta. No card or automatic renewal.")
            invite.padding(.top, 20)
          }
          if let problem {
            Text(problem).font(MayaFont.callout).foregroundStyle(Palette.err)
              .fixedSize(horizontal: false, vertical: true)
              .accessibilityIdentifier("pair.problem")
              .padding(.top, 14)
          }
          Spacer(minLength: 24)
          if !closed { action }
        }
        .padding(.horizontal, 24).padding(.vertical, 16)
        .frame(minHeight: size.size.height, alignment: .topLeading)
      }
      .scrollDismissesKeyboard(.interactively)
      .scrollBounceBehavior(.basedOnSize)
    }
    .background(Palette.ground.ignoresSafeArea())
    .disabled(deleting)
    .modifier(AccountDeletionDialog(presented: $confirmDelete, deleting: $deleting, problem: $problem))
    .onChange(of: phase) { _, next in
      if next != .active { stopPreparing() }
    }
    .onDisappear { stopPreparing(); launch = nil }
    .task(id: draft.active) {
      guard let id = draft.active else { return }
      do { try await Task.sleep(for: .seconds(12)) } catch { return }
      guard draft.end(id) else { return }
      preparing?.cancel()
      problem = "That took too long. Check your connection and try again."
    }
  }

  private func title(_ text: String) -> some View {
    Text(text).font(MayaFont.display).foregroundStyle(Palette.ink).fixedSize(horizontal: false, vertical: true)
      .accessibilityAddTraits(.isHeader)
  }

  private func note(_ text: String) -> some View {
    Text(text).font(MayaFont.body).foregroundStyle(Palette.muted)
      .fixedSize(horizontal: false, vertical: true).padding(.top, 10)
  }

  private var invite: some View {
    VStack(alignment: .leading, spacing: 10) {
      SecureField("Invitation code", text: $code)
        .textContentType(.oneTimeCode)
        .accessibilityIdentifier("onboarding.invite")
        .textInputAutocapitalization(.characters).autocorrectionDisabled()
        .focused($typing)
        .submitLabel(.done).onSubmit { typing = false }
        .font(.body.monospaced()).foregroundStyle(Palette.ink).padding(16)
        .background(Palette.panel, in: RoundedRectangle(cornerRadius: 16))
        .overlay(RoundedRectangle(cornerRadius: 16).stroke(typing ? Palette.purple : Palette.line, lineWidth: typing ? 2 : 1))
      Toggle("I’m 18 or older", isOn: $adult)
        .foregroundStyle(Palette.ink)
        .accessibilityIdentifier("onboarding.adult")
        .frame(minHeight: 44)
        .onChange(of: adult) { _, _ in typing = false }
      Toggle(PilotLegal.aiLabel, isOn: $aiConsent)
        .foregroundStyle(Palette.ink)
        .accessibilityIdentifier("onboarding.aiConsent")
        .frame(minHeight: 44)
        .onChange(of: aiConsent) { _, _ in typing = false }
      Text(PilotLegal.aiDetails)
        .font(MayaFont.callout).foregroundStyle(Palette.muted)
        .fixedSize(horizontal: false, vertical: true)
        .accessibilityIdentifier("onboarding.aiDetails")
      HStack(spacing: 24) {
        Link("Privacy", destination: PilotLegal.privacy)
          .frame(minHeight: 44)
        Link("Terms", destination: PilotLegal.terms)
          .frame(minHeight: 44)
      }
      .font(MayaFont.callout)
    }
    .disabled(busy)
    .onChange(of: code) { _, _ in problem = nil }
  }

  private var action: some View {
    VStack(spacing: 12) {
      Button(action: prepare) {
        ZStack {
          Label(waiting ? "Open Messages again" : "Open Messages", systemImage: "message.fill")
            .font(MayaFont.headline).multilineTextAlignment(.center)
            .foregroundStyle(canContinue ? Color.white : Palette.muted)
            .fixedSize(horizontal: false, vertical: true)
            .opacity(busy ? 0 : 1)
          if busy { ProgressView().tint(.white).accessibilityLabel("Preparing your text") }
        }
        .frame(maxWidth: .infinity, minHeight: 48)
      }
      .buttonStyle(.borderedProminent)
      .buttonBorderShape(.roundedRectangle(radius: 16))
      .accessibilityIdentifier("pair.open")
      .disabled(!canContinue)
      Text("Press Send to agree to texts from Maya. Up to three check-ins a week, plus replies and requested reminders. Reply STOP anytime. Message and data rates may apply.")
        .font(MayaFont.caption).foregroundStyle(Palette.muted)
        .multilineTextAlignment(.center)
        .fixedSize(horizontal: false, vertical: true)
      if (waiting || problem != nil) && admitted && !model.preview && !Fixtures.enabled {
        PilotFeedbackLink(setup: true)
      }
    }
  }

  private func stopPreparing() {
    preparing?.cancel()
    preparing = nil
    draft.cancel()
  }

  private func prepare() {
    let session = model.preview ? nil : MayaAuthProvider.confirmedSession
    guard phase == .active, canContinue, let id = draft.begin() else { return }
    Haptics.tap()
    typing = false
    problem = nil
    launch = nil
    let current = model.progress?.account
    func valid() -> Bool {
      !Task.isCancelled && draft.active == id && current == model.progress?.account &&
        model.progress?.paired != true &&
        (model.preview || (session != nil && session == MayaAuthProvider.confirmedSession))
    }

    preparing = Task { @MainActor in
      defer { _ = draft.end(id) }
      guard valid() else { return }
      if !admitted {
        let error = await model.redeem(code: invitation, adult: adult, aiConsent: aiConsent)
        guard valid() else { return }
        if let error { problem = error; return }
        redeemed = true
        code = ""
      }
      let result = await model.meet()
      guard valid() else { return }
      if let error = result.problem { problem = error; return }
      guard let url = result.link else {
        if model.preview { waiting = true }
        return
      }
      launch = id
      waiting = true
      openURL(url) { opened in
        guard launch == id else { return }
        launch = nil
        if !opened {
          waiting = false
          problem = "Messages couldn’t open. Try on an iPhone with texting turned on."
        }
      }
    }
  }
}
