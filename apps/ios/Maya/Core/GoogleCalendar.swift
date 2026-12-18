import Combine
import CryptoKit
import ConvexMobile
import Foundation

/// The Google callback stages a short-lived code. The initiating, still-authenticated
/// phone completes the exchange. An existing connection is never proof of a new one.
@MainActor
enum GoogleCalendar {
  struct Status: Decodable, Equatable {
    let status: String
    let lastSyncedAt: Double?
    var grant: String? = nil
    var connected: Bool { status == "connected" }
    var needsReconnect: Bool { status == "needs_reconnect" }
    var waiting: Bool { status == "attention" }
    var linked: Bool { connected || needsReconnect || waiting }
  }

  struct Start: Decodable {
    let ok: Bool
    let url: String?
    let verifier: String?
    let requestId: String?
    let reason: String?

    var consentURL: URL? {
      guard ok, let url, let parsed = URLComponents(string: url), parsed.scheme == "https",
            parsed.host == "accounts.google.com", parsed.user == nil, parsed.password == nil,
            parsed.port == nil, parsed.fragment == nil, parsed.path == "/o/oauth2/v2/auth",
            let verifier, verifier.utf8.count == 43,
            let requestId, !requestId.isEmpty,
            let query = parsed.queryItems, query.count == Set(query.map(\.name)).count
      else { return nil }
      let fields = Dictionary(uniqueKeysWithValues: query.map { ($0.name, $0.value ?? "") })
      let scopes: Set<String> = ["https://www.googleapis.com/auth/calendar.readonly", "https://www.googleapis.com/auth/calendar.events"]
      guard let redirect = fields["redirect_uri"].flatMap({ URLComponents(string: $0) }),
            redirect.scheme == "https", redirect.host != nil, redirect.user == nil, redirect.password == nil,
            redirect.query == nil, redirect.fragment == nil, redirect.path == "/api/google-calendar/callback",
            fields["code_challenge_method"] == "S256", fields["code_challenge"] == GoogleCalendar.challenge(verifier),
            fields["include_granted_scopes"] == "false",
            let scope = fields["scope"], Set(scope.replacingOccurrences(of: "+", with: " ").split(separator: " ").map(String.init)) == scopes else { return nil }
      return parsed.url
    }
  }

  nonisolated static func challenge(_ verifier: String) -> String {
    Data(SHA256.hash(data: Data(verifier.utf8))).base64EncodedString()
      .replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_")
      .replacingOccurrences(of: "=", with: "")
  }

  private struct Result: Decodable { let ok: Bool; let reason: String? }
  private static let changed = "Open Maya and start connecting again."
  private static let unavailable = "Google Calendar didn't connect. Check your connection and try again."

  static func canFinish(_ callback: URL?, started: ShareSession, current: ShareSession?) -> Bool {
    started == current && callback?.absoluteString == "maya://calendar/google"
  }

  static func connect() async -> String? {
    if Fixtures.enabled { return nil }
    guard let session = MayaAuthProvider.confirmedSession, let account = MayaAuthProvider.confirmedSubject else { return changed }
    do {
      let attempt: Start = try await convex.mutation("calendar/oauth:connectApp", with: ["account": account])
      guard !Task.isCancelled, MayaAuthProvider.confirmedSession == session else { return changed }
      guard let url = attempt.consentURL, let id = attempt.requestId, let verifier = attempt.verifier else {
        return attempt.ok ? changed : (attempt.reason ?? unavailable)
      }
      let callback = await WebSheet.open(url, ephemeral: true)
      guard !Task.isCancelled, MayaAuthProvider.confirmedSession == session else { return changed }
      guard canFinish(callback, started: session, current: MayaAuthProvider.confirmedSession) else {
        // The pending code expires independently, including when the phone is offline.
        Task {
          guard MayaAuthProvider.confirmedSession == session else { return }
          try? await convex.mutation("calendar/oauth:cancelApp", with: ["account": account, "requestId": id])
        }
        return "Google Calendar wasn't connected. You can try again later."
      }
      let result: Result = try await convex.action("calendar/oauth:finishApp", with: [
        "account": account, "requestId": id, "verifier": verifier,
      ])
      guard !Task.isCancelled, MayaAuthProvider.confirmedSession == session else { return changed }
      return result.ok ? nil : (result.reason ?? unavailable)
    } catch {
      return unavailable
    }
  }

  static func disconnect(_ status: Status) async -> String? {
    if Fixtures.enabled { return nil }
    guard let grant = status.grant, let session = MayaAuthProvider.confirmedSession,
          let account = MayaAuthProvider.confirmedSubject else { return changed }
    let result: Result? = try? await convex.action("calendar/oauth:disconnect", with: ["account": account, "grant": grant])
    guard !Task.isCancelled, MayaAuthProvider.confirmedSession == session else { return changed }
    guard result?.ok == true else { return "Couldn't confirm the disconnect. Refresh Calendar and try again." }
    return nil
  }

  /// Show an unavailable state if a subscription cannot confirm access.
  static func status() async -> Status? {
    if Fixtures.enabled { return Status(status: "disconnected", lastSyncedAt: nil) }
    guard let session = MayaAuthProvider.confirmedSession, let account = MayaAuthProvider.confirmedSubject else { return nil }
    let stream = convex.subscribe(to: "calendar/oauth:statusApp", with: ["account": account], yielding: Status?.self)
      .timeout(.seconds(10), scheduler: DispatchQueue.main).values
    do {
      for try await next in stream {
        return !Task.isCancelled && session == MayaAuthProvider.confirmedSession ? next : nil
      }
    } catch { return nil }
    return nil
  }
}
