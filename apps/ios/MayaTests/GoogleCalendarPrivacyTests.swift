import Foundation
import XCTest
@testable import Maya

final class GoogleCalendarPrivacyTests: XCTestCase {
  @MainActor
  func testOnlyTheInitiatingSessionAndExactSuccessCallbackCanComplete() {
    let first = ShareSession(subject: "fixture", sessionID: "session-a")
    let second = ShareSession(subject: "fixture", sessionID: "session-b")
    let another = ShareSession(subject: "someone-else", sessionID: "session-c")
    let callback = URL(string: "maya://calendar/google")
    XCTAssertTrue(GoogleCalendar.canFinish(callback, started: first, current: first))
    for current in [second, another, nil] {
      XCTAssertFalse(GoogleCalendar.canFinish(callback, started: first, current: current))
    }
    for value in ["maya://calendar/declined", "maya://onboarding/paid", "maya://calendar/google?untrusted=1", "https://example.invalid"] {
      XCTAssertFalse(GoogleCalendar.canFinish(URL(string: value), started: first, current: first))
    }
    XCTAssertFalse(GoogleCalendar.canFinish(nil, started: first, current: first))
  }

  @MainActor
  func testConsentPageRequiresCalendarOnlyScopesAndMatchingProof() throws {
    let verifier = String(repeating: "v", count: 43)
    let challenge = GoogleCalendar.challenge(verifier)
    let request = "https://accounts.google.com/o/oauth2/v2/auth?code_challenge_method=S256&code_challenge=" + challenge
      + "&redirect_uri=https%3A%2F%2Fexample.invalid%2Fapi%2Fgoogle-calendar%2Fcallback&include_granted_scopes=false"
      + "&scope=https%3A%2F%2Fwww.googleapis.com%2Fauth%2Fcalendar.readonly+https%3A%2F%2Fwww.googleapis.com%2Fauth%2Fcalendar.events"
    func accepted(_ url: String) -> Bool {
      GoogleCalendar.Start(ok: true, url: url, verifier: verifier, requestId: "fixture", reason: nil).consentURL != nil
    }
    XCTAssertTrue(accepted(request))
    XCTAssertTrue(accepted(request.replacingOccurrences(of: "+", with: "%20")))
    XCTAssertFalse(accepted(request.replacingOccurrences(of: "accounts.google.com", with: "example.invalid")))
    XCTAssertFalse(accepted(request.replacingOccurrences(of: "calendar.events", with: "gmail.send")))
    XCTAssertFalse(accepted(request.replacingOccurrences(of: "scopes=false", with: "scopes=true")))
    XCTAssertFalse(accepted(request.replacingOccurrences(of: challenge, with: "invalid")))
    XCTAssertFalse(accepted(request + "&scope=extra"))
  }

  @MainActor
  func testAttentionAndReconnectStillOfferDisconnectWithoutClaimingSuccess() throws {
    for state in ["connected", "attention", "needs_reconnect", "disconnected"] {
      let bytes = Data(#"{"status":"\#(state)","grant":"synthetic","lastSyncedAt":null}"#.utf8)
      let status = try JSONDecoder().decode(GoogleCalendar.Status.self, from: bytes)
      XCTAssertEqual(status.linked, state != "disconnected")
      XCTAssertEqual(status.waiting, state == "attention")
      XCTAssertEqual(status.needsReconnect, state == "needs_reconnect")
      XCTAssertEqual(status.connected, state == "connected")
      XCTAssertEqual(status.grant, "synthetic")
    }
  }
}
