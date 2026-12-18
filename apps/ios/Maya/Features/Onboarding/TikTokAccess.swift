import SwiftUI

/// Only the current authenticated account's server state can finish this step.
/// A browser return, a public handle or an old "connected" string cannot.
struct SocialStatus: Decodable, Equatable {
  struct Account: Decodable, Equatable {
    let platform: String
    let username: String?
    let needsReconnect: Bool
    var canFetchAnalytics: Bool? = nil

    var handle: String? {
      guard var value = username?.trimmingCharacters(in: .whitespacesAndNewlines) else { return nil }
      if value.hasPrefix("@") { value.removeFirst() }
      guard value.range(of: #"^[A-Za-z0-9._]{1,64}$"#, options: .regularExpression) != nil else { return nil }
      return "@" + value
    }
  }
  enum Access: String, Equatable {
    case ready, repair, waiting, unavailable, ambiguous, disconnecting, disconnected
  }
  let status: String
  let accounts: [Account]
  var access: String? = nil
  var cleanupPending: Bool? = nil

  var tiktoks: [Account] { accounts.filter { $0.platform == "tiktok" } }
  var state: Access {
    if cleanupPending == true || access == "disconnecting" { return .disconnecting }
    if access == "ambiguous" || tiktoks.count > 1 { return .ambiguous }
    if let access, Access(rawValue: access) == nil { return .unavailable }
    if status == "disconnected" { return .disconnected }
    if access == "repair" || status == "needs_reconnect" || tiktoks.first?.needsReconnect == true { return .repair }
    if access == "waiting" { return .waiting }
    if status == "connected", access == "ready" || access == nil,
       let account = tiktoks.first, account.handle != nil, account.canFetchAnalytics == true { return .ready }
    return .unavailable
  }
  var readable: Account? { state == .ready ? tiktoks.first : nil }
  static let unlinked = SocialStatus(status: "disconnected", accounts: [])

  static func consentURL(_ url: String?) -> URL? {
    guard let url, let parsed = URLComponents(string: url), parsed.scheme == "https",
          let host = parsed.host?.lowercased(), parsed.user == nil, parsed.password == nil, parsed.port == nil,
          ["tiktok.com", "zernio.com", "getlate.dev"].contains(where: { host == $0 || host.hasSuffix("." + $0) })
    else { return nil }
    return parsed.url
  }
}

extension SocialStatus.Access {
  var summary: String {
    switch self {
    case .ready: "New numbers can take a day or two to show up."
    case .repair: "TikTok needs permission to share analytics again. Reconnect the same account."
    case .waiting: "Still waiting for TikTok. If you finished connecting, check again in a moment."
    case .unavailable: "Maya can’t verify your analytics yet. Check again before relying on the numbers."
    case .ambiguous: "There’s more than one TikTok here. Disconnect and choose one so Maya keeps their numbers separate."
    case .disconnecting: "Access is off. Finish disconnecting before linking another TikTok."
    case .disconnected: "Your personal TikTok works."
    }
  }

  var startLabel: String? {
    switch self {
    case .repair: "Reconnect TikTok"
    case .waiting: "Try connecting again"
    case .disconnected: "Connect TikTok"
    case .ready, .unavailable, .ambiguous, .disconnecting: nil
    }
  }
}

/// The setup step and Settings use the same health, consent and recovery language.
struct TikTokAccess: View {
  let social: SocialStatus
  let model: OnboardingModel
  var onboarding = false
  @State private var busy = false
  @State private var problem: String?
  @State private var removing = false

  private var state: SocialStatus.Access { social.state }
  private var offersSignup: Bool { state.startLabel != nil }
  private var account: String {
    if let handle = social.readable?.handle { return handle }
    return "TikTok"
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 12) {
      HStack(spacing: 12) {
        Image(systemName: state == .ready ? "checkmark.circle.fill" : "music.note")
          .font(.title3)
          .foregroundStyle(state == .ready ? Palette.ok : Palette.purple)
          .accessibilityHidden(true)
        VStack(alignment: .leading, spacing: 4) {
          Text(account).font(MayaFont.headline).foregroundStyle(Palette.ink)
          Text(state.summary).font(MayaFont.callout).foregroundStyle(Palette.muted)
            .accessibilityIdentifier("tiktok.status")
        }
        Spacer(minLength: 0)
        if busy { ProgressView().accessibilityLabel("Checking TikTok") }
      }
      if offersSignup {
        Text("Allow access to post stats, follower totals and comments. You can leave posting off. Maya never posts or replies for you.")
          .font(MayaFont.caption).foregroundStyle(Palette.muted)
      }
      if let problem {
        Text(problem).font(MayaFont.callout).foregroundStyle(Palette.err)
      }
      if let label = state.startLabel {
        Button(label) { perform { await model.connect(platform: "tiktok") } }
          .accessibilityIdentifier("tiktok.connect")
          .buttonStyle(.bordered)
      }
      if state == .unavailable || state == .waiting || state == .repair || state == .ambiguous || onboarding && state == .disconnected {
        Button(state == .disconnected ? "Already connected? Check again" : "Check again") {
          perform { await model.recheck() }
        }.buttonStyle(.borderless).accessibilityIdentifier("tiktok.recheck")
      }
      if state == .disconnecting {
        Button("Finish disconnecting") { perform { await model.disconnectTikTok() } }
          .buttonStyle(.bordered).accessibilityIdentifier("tiktok.finish")
      } else if state != .disconnected && (!onboarding || state != .ready) {
        Button("Disconnect TikTok", role: .destructive) { removing = true }
          .buttonStyle(.borderless).accessibilityIdentifier("tiktok.disconnect")
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .fixedSize(horizontal: false, vertical: true)
    .disabled(busy)
    .onChange(of: state) { _, _ in problem = nil; removing = false }
    .alert("Disconnect TikTok?", isPresented: $removing) {
      Button("Disconnect TikTok", role: .destructive) { perform { await model.disconnectTikTok() } }
      Button("Keep connected", role: .cancel) {}
    } message: {
      Text("Maya will stop syncing and clear imported posts, comments and follower history. Your TikTok posts stay where they are. Saved ideas, drafts, messages and notes stay in Maya.")
    }
  }

  private func perform(_ action: @escaping @MainActor () async -> String?) {
    guard !busy else { return }
    busy = true
    problem = nil
    Task { @MainActor in
      problem = await action()
      busy = false
    }
  }
}

struct TikTokSection: View {
  @State private var connection = Live<SocialStatus?>("connections/zernio:status")
  @State private var retry = 0
  @State private var model = OnboardingModel(preview: Fixtures.enabled ? .connect : nil)

  var body: some View {
    Section("Your accounts") {
      if Fixtures.enabled {
        TikTokAccess(social: model.social ?? .unlinked, model: model)
      } else {
        liveConnection
      }
    }
    .task(id: retry) { if !Fixtures.enabled { await connection.run() } }
  }

  @ViewBuilder private var liveConnection: some View {
    switch connection.state {
      case .loading: ProgressView("Checking TikTok")
      case .value(let value?):
        TikTokAccess(social: value, model: model)
      case .value(nil), .failed:
        Text("Couldn’t check your TikTok connection.").foregroundStyle(Palette.muted)
        Button("Try again") { retry += 1 }
    }
  }
}

#if DEBUG
extension SocialStatus {
  /// Fictional server responses for simulator journeys. No grant or provider is contacted.
  static func rehearsal(connected: Bool, arguments: [String] = ProcessInfo.processInfo.arguments) -> SocialStatus {
    let choice = arguments.firstIndex(of: "-MayaTikTok").flatMap { index in
      arguments.indices.contains(index + 1) ? Access(rawValue: arguments[index + 1]) : nil
    } ?? (connected || arguments.contains("-MayaLibrary") ? .ready : .disconnected)
    if choice == .disconnected { return .unlinked }
    let accounts = [Account(platform: "tiktok", username: "practice.bakes", needsReconnect: choice == .repair,
                            canFetchAnalytics: choice == .ready)]
    let status = choice == .ready ? "connected" : (choice == .repair ? "needs_reconnect" : "attention")
    return .init(status: status, accounts: choice == .ready || choice == .repair ? accounts : [],
                 access: choice.rawValue, cleanupPending: choice == .disconnecting)
  }
}
#endif
