import ConvexMobile
import EventKit
import Foundation
import Observation

/// Invited creators go straight from admission to Messages. The server receipt
/// completes setup, including after a canceled draft, reinstall or phone change.
/// Existing subscribers keep the original set of optional setup steps.
enum OnboardingStep: Equatable, CaseIterable {
  case name, plan, connect, watch, calendar, nearby, meet, done

  struct Facts: Equatable {
    var planStatus: String?
    var connectedAccounts: Int
    /// They tapped Continue on Connect (so connecting one account doesn't rush them past the other).
    var connectSeen: Bool
    var paired: Bool
    var watchSeen: Bool
    /// They told her what to call them (the first screen). Someone already texting her isn't stopped for it.
    var nameConfirmed: Bool = true
    /// They answered the calendar screen (yes, no, or not now). Apple doesn't let an app require it.
    var calendarSeen: Bool = true
    /// They answered the location screen (yes or not now). Optional, like the calendar.
    var nearbySeen: Bool = true
    /// Accounts they already watch (so a returning user on a new phone isn't asked again).
    var watching: Int = 0
    var starter = false
    var beta = false
    var invitations = false
  }

  static let readyPlans: Set<String> = ["trialing", "active", "comped"]

  /// Pure: the first step that isn't done. Someone already texting her with a plan, an account and
  /// people to watch is finished; the phone-only marks cover the steps a fresh install can't know.
  static func decide(_ f: Facts) -> OnboardingStep {
    let planReady = f.planStatus.map { readyPlans.contains($0) } ?? false
    if f.beta { return f.paired ? .done : (planReady ? .meet : .plan) }
    if f.invitations && !f.paired && !planReady { return .plan }
    if !f.nameConfirmed && !f.paired { return .name }
    if !planReady && !f.paired { return .plan }
    if f.starter { return f.paired ? .done : .meet }
    if f.connectedAccounts == 0 || !(f.connectSeen || f.paired) { return .connect }
    if !(f.watchSeen || f.paired) { return .watch }
    // Before texting her (2026-10-02): her first plan arrives minutes after START, ready to go on their calendar.
    if !(f.calendarSeen || f.paired) { return .calendar }
    // With the calendar (2026-11-13): her weekly look for what's on near them, wherever they are.
    if !(f.nearbySeen || f.paired) { return .nearby }
    // Texting her is required (operator, 2026-10-02): she works over Messages, so there's no way past it but to text.
    if !f.paired { return .meet }
    return .done
  }

  /// The dots across the top: seven real steps.
  var index: Int { [.name: 1, .plan: 2, .connect: 3, .watch: 4, .calendar: 5, .nearby: 6, .meet: 7][self] ?? 7 }
  static let count = 7
}

struct OnboardingProgress: Decodable, Equatable {
  let paired: Bool
  let planStatus: String
  let phone: String?
  let posts: Double
  /// From sign-in, or what they typed on the first screen.
  var firstName: String? = nil
  var nameConfirmed: Bool? = nil
  /// The account (servers from 2026-11-23): the calendar screen is remembered per account, not per phone.
  var account: String? = nil
  /// A Google or iPhone calendar is already connected for this account: the screen has nothing to ask.
  var calendarConnected: Bool? = nil
  var enrollment: String? = nil
  var beta: Bool? = nil
  var starter: Bool? = nil
  var firstShot: String? = nil
}

struct Watched: Decodable, Equatable, Identifiable {
  let id: String
  let platform: String
  let handle: String
}

@MainActor
@Observable
final class OnboardingModel {
  private(set) var progress: OnboardingProgress?
  private(set) var social: SocialStatus?
  private(set) var watched: [Watched] = []
  private(set) var loaded = false
  private(set) var loadFailed = false
  var pilot: Bool { progress?.beta == true || progress?.enrollment == "open" || progress?.enrollment == "closed" }
  /// Never offer a checkout to a new invitee or ask existing subscribers
  /// to redeem another membership when enrollment opens.
  var enteringPilot: Bool { pilot && (step == .plan || (progress?.beta == true && step == .meet)) }
  var totalSteps: Int { progress?.starter == true ? 4 : OnboardingStep.count }
  var stepNumber: Int { step == .meet ? totalSteps : min(step.index, totalSteps) }
  /// Set when they finish in this session, so they see "You're in" once before the tabs.
  var celebrate = false
  /// They were shown a step in this session (a returning, finished user never is).
  var sawSteps = false

  private func answered(_ name: String) -> Bool {
    guard !preview, let account = progress?.account else { return false }
    return UserDefaults.standard.bool(forKey: Self.key(name + "." + account))
  }
  private func remember(_ name: String, _ value: Bool) {
    guard !preview, let account = progress?.account else { return }
    UserDefaults.standard.set(value, forKey: Self.key(name + "." + account))
  }
  var connectSeen: Bool { didSet { remember("connectSeen", connectSeen) } }
  var watchSeen: Bool { didSet { remember("watchSeen", watchSeen) } }
  /// Answered for THIS account (2026-11-23: keyed by phone, a second account never got the calendar choice).
  private var calendarAnswered = false
  var calendarSeen: Bool {
    get {
      calendarAnswered || progress?.calendarConnected == true
        || (progress?.account).map { UserDefaults.standard.bool(forKey: Self.key("calendarSeen.\($0)")) } ?? false
    }
    set {
      calendarAnswered = newValue
      if !preview, let account = progress?.account { UserDefaults.standard.set(newValue, forKey: Self.key("calendarSeen.\(account)")) }
    }
  }
  var nearbySeen: Bool { didSet { remember("nearbySeen", nearbySeen) } }

  /// Debug only (`-MayaOnboarding plan|connect|watch|meet`): every screen with made-up data, no network,
  /// and nothing saved to the phone (a preview must never skip a real run's steps).
  let preview: Bool

  init(preview: OnboardingStep? = nil) {
    self.preview = preview != nil
    connectSeen = false
    watchSeen = false
    nearbySeen = false
    if let start = preview {
      connectSeen = ![.name, .plan, .connect].contains(start)
      watchSeen = [.calendar, .nearby, .meet, .done].contains(start)
      calendarSeen = [.nearby, .meet, .done].contains(start)
      nearbySeen = [.meet, .done].contains(start)
      progress = OnboardingProgress(paired: start == .done, planStatus: [.name, .plan].contains(start) ? "onboarding" : "trialing", phone: nil, posts: 24, firstName: "Riley", nameConfirmed: start != .name)
      progress?.enrollment = "off"
      if ProcessInfo.processInfo.arguments.contains("-MayaPilot") {
        progress?.enrollment = ProcessInfo.processInfo.arguments.contains("-MayaPaused") ? "closed" : "open"
        progress?.beta = ![.name, .plan].contains(start)
        if ProcessInfo.processInfo.arguments.contains("-MayaPriorShot") {
          progress?.starter = true
          progress?.firstShot = "Film the ice hitting the glass."
        }
      }
      #if DEBUG
      social = .rehearsal(connected: ![.name, .plan, .connect].contains(start))
      #endif
      loaded = true
    }
  }

  private static func key(_ name: String) -> String { "onboarding.\(name)" }

  var facts: OnboardingStep.Facts {
    .init(planStatus: progress?.planStatus, connectedAccounts: social?.readable == nil ? 0 : 1, connectSeen: connectSeen, paired: progress?.paired ?? false, watchSeen: watchSeen, nameConfirmed: progress?.nameConfirmed ?? true, calendarSeen: calendarSeen, nearbySeen: nearbySeen, watching: watched.count, starter: progress?.starter == true, beta: progress?.beta == true, invitations: pilot)
  }

  var step: OnboardingStep { OnboardingStep.decide(facts) }

  /// Back goes to the previous step that is still theirs to change. Payment and pairing are facts on
  /// the server, so there's no going "back" past them.
  var canGoBack: Bool {
    switch step {
    case .watch, .calendar, .nearby: return true
    case .meet: return progress?.beta != true && progress?.starter != true && !(progress?.paired ?? false)
    default: return false
    }
  }

  func back() {
    switch step {
    case .watch: connectSeen = false
    case .calendar: watchSeen = false
    case .nearby: calendarSeen = false
    case .meet: if progress?.beta != true { nearbySeen = false }
    default: break
    }
  }

  /// Makes their account (idempotent), then follows the three things that decide the step.
  func run() async {
    guard !preview else { return }
    struct Ensured: Decodable { let ok: Bool }
    loadFailed = false
    guard let result: Ensured = try? await convex.mutation("onboarding/start:ensureCreator", with: ["timezone": TimeZone.current.identifier]), result.ok else {
      if !Task.isCancelled { loadFailed = true }
      return
    }
    guard !Task.isCancelled else { return }
    await withTaskGroup(of: Void.self) { group in
      group.addTask { await self.follow("onboarding/start:progress", OnboardingProgress?.self) { value in
        let changed = value?.account != self.progress?.account
        self.progress = value
        if changed {
          self.connectSeen = self.answered("connectSeen")
          self.watchSeen = self.answered("watchSeen")
          self.calendarAnswered = false
          self.nearbySeen = self.answered("nearbySeen")
        }
        self.loaded = value != nil
        self.loadFailed = value == nil
      } }
      group.addTask { await self.follow("connections/zernio:status", SocialStatus?.self) { self.social = $0 ?? .init(status: "attention", accounts: [], access: "unavailable") } }
      group.addTask { await self.follow("onboarding/admired:list", [Watched]?.self) { self.watched = $0 ?? [] } }
    }
  }

  private func follow<T: Decodable & Equatable>(_ name: String, _ type: T.Type, _ apply: @escaping @MainActor (T) -> Void) async {
    let stream = convex.subscribe(to: name, yielding: T.self).removeDuplicates().values
    do {
      for try await next in stream {
        guard !Task.isCancelled else { return }
        apply(next)
      }
    } catch {
      if !Task.isCancelled && name == "onboarding/start:progress" { loadFailed = true }
      if !Task.isCancelled && name == "connections/zernio:status" {
        social = .init(status: "attention", accounts: [], access: "unavailable")
      }
    }
  }

  // MARK: - Actions (each one the same server function the old web onboarding called)

  struct UrlResult: Decodable { let ok: Bool; let url: String?; let reason: String? }

  private struct Saved: Decodable { let ok: Bool; let error: String? }

  func redeem(code: String, adult: Bool, aiConsent: Bool) async -> String? {
    guard adult else { return "The beta is for people 18 and older." }
    guard aiConsent else { return "Maya needs your permission to process what you share. Your code is still available." }
    if preview {
      guard code == "PRACTICE" else { return "Check your invitation. This code is invalid, used or expired." }
      progress = OnboardingProgress(paired: false, planStatus: "comped", phone: nil, posts: 0, firstName: progress?.firstName, nameConfirmed: progress?.nameConfirmed, enrollment: "open", beta: true)
      return nil
    }
    guard let r: Saved = try? await convex.mutation("onboarding/beta:redeem", with: [
      "code": code, "adult": adult, "aiConsent": aiConsent
    ]) else { return "Couldn't check your invitation. Please try again." }
    return r.ok ? nil : r.error ?? "Check the code and try again."
  }

  func firstShoot(subject: String, format: String, camera: String, minutes: Double) async -> String? {
    if preview {
      progress?.starter = true
      progress?.firstShot = "Hold a steady shot of " + subject.replacingOccurrences(of: #"(?i)^my "#, with: "your ", options: .regularExpression) + " for two seconds."
      return nil
    }
    guard let r: Saved = try? await convex.mutation("onboarding/starter:create", with: ["subject": subject, "format": format, "camera": camera, "minutes": minutes]) else { return "Couldn't save your shoot. Try again." }
    return r.ok ? nil : r.error ?? "Check the idea and try again."
  }

  func checkout(tier: String, interval: String) async -> String? {
    if preview { progress = OnboardingProgress(paired: false, planStatus: "trialing", phone: nil, posts: 24); return nil }
    do {
      let r: UrlResult = try await convex.action("billing/checkout:createCheckout", with: ["tier": tier, "interval": interval, "returnTo": "app_onboarding"])
      guard r.ok, let url = r.url.flatMap(URL.init(string:)) else { return Self.plain(r.reason) }
      await WebSheet.open(url)
      return nil
    } catch {
      return "Checkout didn't open. Try again in a moment."
    }
  }

  /// The first screen: what Maya should call them. Returns a problem to show, or nil.
  func saveName(_ name: String) async -> String? {
    let clean = name.trimmingCharacters(in: .whitespaces)
    guard !clean.isEmpty else { return "What should she call you?" }
    if preview { progress = OnboardingProgress(paired: false, planStatus: "onboarding", phone: nil, posts: 24, firstName: clean, nameConfirmed: true, enrollment: progress?.enrollment); return nil }
    struct R: Decodable { let ok: Bool; let firstName: String?; let error: String? }
    do {
      let r: R = try await convex.mutation("onboarding/start:setName", with: ["firstName": clean])
      return r.ok ? nil : Self.plain(r.error)
    } catch {
      return "That didn't save. Try again in a moment."
    }
  }

  func connect(platform: String) async -> String? {
    guard platform == "tiktok" else { return "Choose TikTok to connect." }
    if preview {
      #if DEBUG
      social = .rehearsal(connected: true, arguments: [])
      #endif
      return nil
    }
    guard !Fixtures.enabled, let session = MayaAuthProvider.confirmedSession else { return Self.plain("no account") }
    do {
      let r: UrlResult = try await convex.action("connections/zernio:startConnect", with: ["platform": platform, "returnTo": "app"])
      guard session == MayaAuthProvider.confirmedSession, !Task.isCancelled else { return nil }
      guard r.ok, let url = SocialStatus.consentURL(r.url) else {
        return r.ok ? "Couldn’t verify the TikTok sign-in link. Try again." : Self.plain(r.reason)
      }
      // Don't carry an earlier creator's TikTok session into a new account.
      _ = await WebSheet.open(url, ephemeral: true)
      guard session == MayaAuthProvider.confirmedSession, !Task.isCancelled else { return nil }
      return await recheck()
    } catch {
      return "TikTok didn’t open. Try again in a moment."
    }
  }

  /// The live status decides what they can use. The browser result cannot unlock the app.
  func recheck() async -> String? {
    guard !preview, !Fixtures.enabled else { return nil }
    guard let session = MayaAuthProvider.confirmedSession else { return Self.plain("no account") }
    struct R: Decodable { let accounts: Double; let status: String }
    guard let result: R = try? await convex.action("connections/zernio:reconcile") else {
      return "Couldn’t check TikTok. Try again in a moment."
    }
    guard session == MayaAuthProvider.confirmedSession, !Task.isCancelled else { return nil }
    if result.status == "unreadable" { return SocialStatus.Access.unavailable.summary }
    if result.accounts == 0 && result.status == "disconnected" { return "No TikTok is connected yet." }
    return nil
  }

  func disconnectTikTok() async -> String? {
    if preview { social = .unlinked; return nil }
    guard !Fixtures.enabled, let session = MayaAuthProvider.confirmedSession else { return Self.plain("no account") }
    struct R: Decodable { let ok: Bool }
    let result: R? = try? await convex.action("connections/zernio:disconnect")
    guard session == MayaAuthProvider.confirmedSession, !Task.isCancelled else { return nil }
    return result?.ok == true ? nil : "Couldn’t finish disconnecting. Check your connection and try again."
  }

  func addOwn(platform: String, handle: String) async -> String? {
    let clean = handle.trimmingCharacters(in: .whitespaces).replacingOccurrences(of: "@", with: "")
    guard !clean.isEmpty else { return nil }
    if preview { watched.append(.init(id: "\(platform):\(clean)", platform: platform, handle: clean)); return nil }
    struct Checked: Decodable { let ok: Bool; let handle: String?; let reason: String? }
    struct Added: Decodable { let ok: Bool; let error: String? }
    guard let c: Checked = try? await convex.action("onboarding/admired:validate", with: ["platform": platform, "handle": clean]) else { return "I couldn't check that account. Try again." }
    guard c.ok, let h = c.handle else { return c.reason ?? "I couldn't find that account." }
    guard let a: Added = try? await convex.mutation("onboarding/admired:add", with: ["platform": platform, "handle": h, "addedBy": "creator"]), a.ok else { return "I couldn't add that one." }
    return nil
  }


  /// The link that opens Messages with START and a one-time code to her. Texting it is what pairs
  /// them (the server reads their number from that text), so nothing here asks for a phone number.
  func meet() async -> (link: URL?, problem: String?) {
    if preview {
      if ProcessInfo.processInfo.arguments.contains("-MayaDelayedPair") {
        try? await Task.sleep(for: .seconds(3))
      }
      if ProcessInfo.processInfo.arguments.contains("-MayaOfflinePair") {
        return (nil, "Couldn’t prepare your text. Try again in a moment.")
      }
      return (nil, nil)
    }
    guard !Fixtures.enabled, let session = MayaAuthProvider.confirmedSession else {
      return (nil, "Sign in again to connect Messages.")
    }
    struct Pairing: Decodable {
      let ok: Bool
      let deepLink: String?
      let kind: String?
      let lineNumber: String?
      let token: String?
    }
    do {
      let pairing: Pairing = try await convex.mutation("core/pairing:createPairingLink")
      guard session == MayaAuthProvider.confirmedSession, !Task.isCancelled else { return (nil, nil) }
      guard pairing.ok, let link = MessagesDraft.pairing(
        pairing.deepLink, kind: pairing.kind, number: pairing.lineNumber, token: pairing.token
      ) else { return (nil, "Couldn’t prepare your text. Try again in a moment.") }
      return (link, nil)
    } catch {
      return (nil, "That didn't go through. Try again in a moment.")
    }
  }

  /// Server reasons are short and lowercase; make them read like a sentence.
  static func plain(_ reason: String?) -> String {
    guard let r = reason, !r.isEmpty else { return "Something went wrong. Try again in a moment." }
    if r == "no account" { return "We couldn't confirm your sign-in. Close the app and open it again." }
    return r.prefix(1).uppercased() + r.dropFirst() + (r.hasSuffix(".") ? "" : ".")
  }
}
