import ConvexMobile
import Foundation
import UIKit
import WidgetKit

/// All credential changes are synchronous on the app's main actor. The only long wait
/// is the server mint. Each mint must still own its ticket after that wait.
@MainActor
final class ShareCoordinator {
  struct Minted: Decodable {
    let ok: Bool
    let token: String?
    let owner: String?
    let expiresAt: Double?
  }

  private let store: ShareStore
  private let deployment: String
  private let revoke: (ShareGrant) -> Void
  private let reload: () -> Void
  private var session: ShareSession?
  private var pending: UUID?
  private var retryAfter: Date?

  init(store: ShareStore, deployment: String, revoke: @escaping (ShareGrant) -> Void, reload: @escaping () -> Void) {
    self.store = store
    self.deployment = deployment
    self.revoke = revoke
    self.reload = reload
  }

  func observe(_ next: ShareSession?) {
    if session != next {
      pending = nil
      retryAfter = nil
      session = next
    }
    guard store.activeID != nil else { return }
    let previous = store.stored()
    if let next, let previous, previous.session == next, previous.valid(for: deployment) { return }
    store.clear()
    reload()
    if let previous, previous.valid(for: deployment) { revoke(previous) }
  }

  func refresh(confirmed: () -> ShareSession?, mint: (String) async throws -> Minted) async {
    guard let session, confirmed() == session, pending == nil,
          ShareLink.shareEndpoint(convexURL: deployment) != nil,
          retryAfter.map({ $0 <= .now }) ?? true else { return }
    if let current = store.current(for: deployment), current.session == session,
       current.expiresAt.timeIntervalSinceNow > 12 * 3600 { return }
    let ticket = UUID()
    pending = ticket
    defer { if pending == ticket { pending = nil } }
    guard let result = try? await mint(session.owner), result.ok,
          let token = result.token, let expiresAt = result.expiresAt else { return }
    let grant = ShareGrant(id: UUID(), session: session, deployment: deployment, token: token,
                           expiresAt: Date(timeIntervalSince1970: expiresAt / 1000))
    guard pending == ticket, !Task.isCancelled, session == self.session,
          confirmed() == session, result.owner == session.owner else {
      revoke(grant)
      return
    }
    guard store.install(grant) else {
      store.clear()
      retryAfter = .now.addingTimeInterval(60)
      revoke(grant)
      reload()
      return
    }
    reload()
  }
}

@MainActor
enum ShareSetup {
  private static let coordinator = ShareCoordinator(store: .shared, deployment: Env.convexURL, revoke: { grant in
    guard let request = ShareNetwork.request(.revoke, grant: grant, deployment: Env.convexURL) else { return }
    // The old bearer alone disconnects its matching grant, even after Clerk has signed out.
    Task { _ = try? await ShareNetwork.session.data(for: request) }
  }, reload: { WidgetCenter.shared.reloadAllTimelines() })

  static func accountChanged(to session: ShareSession?) {
    guard !Fixtures.enabled else { return }
    coordinator.observe(session)
  }

  static func ensureToken() {
    guard !Fixtures.enabled, UIApplication.shared.isProtectedDataAvailable,
          let session = MayaAuthProvider.confirmedSession else { return }
    coordinator.observe(session)
    Task {
      await coordinator.refresh(confirmed: { MayaAuthProvider.confirmedSession }) { owner in
        try await convex.mutation("share:mintShareToken", with: ["expectedOwner": owner])
      }
    }
  }

  static func forget() { accountChanged(to: nil) }
}
