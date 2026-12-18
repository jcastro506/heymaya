import ClerkKit
@preconcurrency import ConvexMobile
import Foundation
import Observation

/// A session can disappear and be replaced while Clerk or Convex is awaiting a response.
/// A new ticket on every boundary also rejects an old A response after A → B → A.
@MainActor
@Observable
final class SessionAuthorization {
  struct Ticket: Equatable {
    let session: ShareSession
    let id = UUID()
  }

  private(set) var expected: Ticket?
  private(set) var confirmed: ShareSession?

  @discardableResult
  func change(to session: ShareSession?) -> Ticket? {
    confirmed = nil
    expected = session.map { Ticket(session: $0) }
    return expected
  }

  func confirm(_ ticket: Ticket, current: ShareSession?) {
    if expected == ticket, current == ticket.session { confirmed = current }
  }
}

/// Clerk → Convex. The server expects the "convex" template, including its audience.
/// Only a successful client login for the still-active Clerk session can unlock account UI.
@MainActor
final class MayaAuthProvider: AuthProvider {
  typealias T = String
  static let template = "convex"
  private static let access = SessionAuthorization()
  private static let signOutKey = "maya.pendingSignOut.v1"
  private static weak var bound: MayaAuthProvider?

  private var onIdToken: (@Sendable (String?) -> Void)?
  private var refreshTask: Task<Void, Never>?
  private var sessionTask: Task<Void, Never>?
  private var transition: Task<Void, Never>?
  private var retryingSignOut = false
  private weak var client: ConvexClientWithAuth<String>?

  private static func scope(_ session: Session?) -> ShareSession? {
    guard let session, session.status == .active, let user = session.user else { return nil }
    return ShareSession(subject: user.id, sessionID: session.id)
  }

  static var confirmedSession: ShareSession? {
    guard !Fixtures.enabled, let confirmed = access.confirmed, confirmed == scope(Clerk.shared.session) else { return nil }
    return confirmed
  }

  static var confirmedSubject: String? {
    confirmedSession == nil ? nil : Clerk.shared.session?.user?.id
  }

  func bind(client: ConvexClientWithAuth<String>) {
    Self.bound = self
    self.client = client
    sessionTask?.cancel()
    sessionTask = Task { @MainActor [weak self] in
      let events = Clerk.shared.auth.events
      self?.sync(old: nil, new: Clerk.shared.session)
      for await event in events {
        guard let self, !Task.isCancelled else { break }
        switch event {
        case .sessionChanged(let old, let new): self.sync(old: old, new: new)
        case .tokenRefreshed: self.refreshToken()
        default: break
        }
      }
    }
  }

  func login(onIdToken: @Sendable @escaping (String?) -> Void) async throws -> String { try await start(onIdToken) }
  func loginFromCache(onIdToken: @Sendable @escaping (String?) -> Void) async throws -> String { try await start(onIdToken) }

  func logout() async throws {
    // Passive expiry is already disconnected. An explicit logout ends only the original
    // session, even if Clerk switched to a new account before this callback ran.
    guard let ticket = Self.access.expected else { return }
    reset(to: nil)
    guard let session = Clerk.shared.session, Self.scope(session) == ticket.session else { return }
    UserDefaults.standard.set(ticket.session.binding, forKey: Self.signOutKey)
    await finishSignOut(session: session, binding: ticket.session.binding)
  }

  private func finishSignOut(session: Session, binding: String) async {
    guard !retryingSignOut else { return }
    retryingSignOut = true
    defer { retryingSignOut = false }
    // Offline logout still clears Convex, the extension and the widget immediately.
    // Keep the failed session blocked locally until Clerk confirms it has ended.
    do { try await Clerk.shared.auth.signOut(sessionId: session.id) } catch { return }
    if Self.scope(Clerk.shared.session)?.binding != binding,
       UserDefaults.standard.string(forKey: Self.signOutKey) == binding {
      UserDefaults.standard.removeObject(forKey: Self.signOutKey)
    }
  }

  nonisolated func extractIdToken(from authResult: String) -> String { authResult }

  private func start(_ onIdToken: @Sendable @escaping (String?) -> Void) async throws -> String {
    guard let ticket = Self.access.expected else { throw NoActiveSession() }
    let token = try await fetch(for: ticket)
    guard Self.access.expected == ticket, !Task.isCancelled else { throw NoActiveSession() }
    self.onIdToken = onIdToken
    return token
  }

  private func fetch(for ticket: SessionAuthorization.Ticket) async throws -> String {
    guard let session = Clerk.shared.session, Self.scope(session) == ticket.session,
          let token = try? await session.getToken(.init(template: Self.template)),
          !Task.isCancelled, Self.access.expected == ticket, Self.scope(Clerk.shared.session) == ticket.session
    else { throw NoActiveSession() }
    return token
  }

  private func refreshToken() {
    guard refreshTask == nil, let ticket = Self.access.expected,
          Self.confirmedSession == ticket.session, let callback = onIdToken else { return }
    refreshTask = Task { [weak self] in
      guard let self else { return }
      defer { if Self.access.expected == ticket { self.refreshTask = nil } }
      guard let token = try? await self.fetch(for: ticket), !Task.isCancelled,
            Self.confirmedSession == ticket.session else { return }
      callback(token)
    }
  }

  struct NoActiveSession: Error {}

  private func reset(to next: ShareSession?) {
    refreshTask?.cancel()
    refreshTask = nil
    onIdToken = nil
    Self.access.change(to: next)
    ShareSetup.accountChanged(to: next)
    Nearby.shared.accountDidChange()
  }

  /// Reconcile on foreground and on Clerk's initial load, including a cold signed-out
  /// launch that never emits a sessionChanged event. Never clear on the SDK's loading nil.
  static func reconcile() {
    guard !Fixtures.enabled, Clerk.shared.isLoaded else { return }
    bound?.synchronize()
  }

  static func authorizationLost() {
    if access.confirmed != nil { bound?.reset(to: nil) }
  }

  private func sync(old: Session?, new: Session?) {
    if old?.id != nil || new?.user?.id != nil {
      CalendarSync.accountChanged(to: new?.user?.id)
    }
    // Fast app switching may queue several events before this task resumes.
    // Honor the intervening boundary even when the live session is back to A.
    if let previous = Self.scope(old), previous == Self.access.expected?.session,
       previous != Self.scope(new), previous == Self.scope(Clerk.shared.session) {
      reset(to: nil)
    }
    if old != nil || new != nil || Clerk.shared.isLoaded { synchronize() }
  }

  private func synchronize() {
    let session = Clerk.shared.session
    var next = Self.scope(session)
    if let session, let binding = next?.binding,
       UserDefaults.standard.string(forKey: Self.signOutKey) == binding {
      next = nil
      Task { await self.finishSignOut(session: session, binding: binding) }
    }
    if next == Self.access.expected?.session {
      if next == nil { ShareSetup.forget() }
      return
    }
    reset(to: next)
    let ticket = Self.access.expected
    // Keep Convex callback replacements ordered, but invalidate the previous user
    // synchronously. Waiting for a slow login must not hold up logout or sharing cleanup.
    let previous = transition
    transition = Task { @MainActor [weak self] in
      await previous?.value
      guard let client = self?.client, Self.access.expected == ticket else { return }
      guard let ticket else { await client.logout(); return }
      guard Self.scope(Clerk.shared.session) == ticket.session else { return }
      let result = await client.loginFromCache()
      guard Self.access.expected == ticket else { return }
      if case .success = result {
        Self.access.confirm(ticket, current: Self.scope(Clerk.shared.session))
      } else {
        self?.reset(to: nil)
      }
    }
  }
}
