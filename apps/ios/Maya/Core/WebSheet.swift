import AuthenticationServices
import ClerkKit
import UIKit

/// Stripe Checkout and the TikTok connect page, opened in the system's sign-in sheet
/// (Apple Pay and saved passwords work there). Our return page sends `maya://…`, which closes the
/// sheet by itself; closing it by hand is fine too, because each onboarding step watches the
/// server for the result instead of trusting this callback.
@MainActor
enum WebSheet {
  private static var session: ASWebAuthenticationSession?
  private static let anchor = Anchor()
  private static var active: UUID?
  private static var monitor: Task<Void, Never>?
  private static var continuation: CheckedContinuation<URL?, Never>?

  /// Returns the `maya://` URL it came back with, or nil if they closed it.
  @discardableResult
  static func open(_ url: URL, ephemeral: Bool = false) async -> URL? {
    guard session == nil, !Task.isCancelled else { return nil }
    let request = UUID()
    return await withTaskCancellationHandler {
      await withCheckedContinuation { done in
        active = request
        continuation = done
        let sheet = ASWebAuthenticationSession(url: url, callbackURLScheme: "maya") { back, _ in
          Task { @MainActor in
            guard active == request else { return }
            finish(back)
          }
        }
        sheet.presentationContextProvider = anchor
        sheet.prefersEphemeralWebBrowserSession = ephemeral
        session = sheet
        if ephemeral {
          let events = Clerk.shared.auth.events
          monitor = Task { @MainActor in
            for await event in events {
              guard active == request, !Task.isCancelled else { break }
              if case let .sessionChanged(old, new) = event,
                 old?.id != new?.id || old?.user?.id != new?.user?.id || new?.status != .active {
                cancel()
                break
              }
            }
          }
        }
        if !sheet.start() {
          finish(nil)
        }
      }
    } onCancel: {
      Task { @MainActor in if active == request { cancel() } }
    }
  }

  private static func cancel() {
    let sheet = session
    finish(nil)
    sheet?.cancel()
  }

  private static func finish(_ callback: URL?) {
    monitor?.cancel()
    monitor = nil
    active = nil
    session = nil
    let done = continuation
    continuation = nil
    done?.resume(returning: callback)
  }

  private final class Anchor: NSObject, ASWebAuthenticationPresentationContextProviding {
    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
      MainActor.assumeIsolated {
        UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.flatMap(\.windows).first { $0.isKeyWindow } ?? ASPresentationAnchor()
      }
    }
  }
}
