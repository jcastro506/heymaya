import XCTest
@testable import Maya

final class TikTokAccessTests: XCTestCase {
  private var account: SocialStatus.Account {
    .init(platform: "tiktok", username: "@practice.bakes", needsReconnect: false, canFetchAnalytics: true)
  }

  func testOnlyExplicitReadPermissionAdvances() throws {
    let good = SocialStatus(status: "connected", accounts: [account], access: "ready")
    XCTAssertEqual(good.readable?.handle, "@practice.bakes")
    let old = #"{"status":"connected","accounts":[{"platform":"tiktok","username":"cooking","needsReconnect":false}]}"#
    XCTAssertEqual(try JSONDecoder().decode(SocialStatus.self, from: Data(old.utf8)).state, .unavailable)
    var noStats = account
    noStats.canFetchAnalytics = false
    XCTAssertNil(SocialStatus(status: "connected", accounts: [noStats], access: "ready").readable)
    XCTAssertNil(SocialStatus(status: "connected", accounts: [account], access: "future").readable)
    XCTAssertEqual(SocialStatus(status: "connected", accounts: [account, account], access: "ready").state, .ambiguous)
    XCTAssertEqual(SocialStatus(status: "connected", accounts: [account], access: "ready", cleanupPending: true).state, .disconnecting)
    for access in ["repair", "waiting", "ambiguous", "disconnecting", "unavailable", "disconnected"] {
      XCTAssertNil(SocialStatus(status: "connected", accounts: [account], access: access).readable)
    }
  }

  func testNoSpoofedAccountOrRedirect() {
    for invalid in ["@", "dana@elsewhere", "@@new", "a\nb", "+12025550121", "a/b"] {
      let a = SocialStatus.Account(platform: "tiktok", username: invalid, needsReconnect: false, canFetchAnalytics: true)
      XCTAssertNil(a.handle)
      XCTAssertNil(SocialStatus(status: "connected", accounts: [a]).readable)
    }
    for host in ["www.tiktok.com", "zernio.com", "app.getlate.dev"] {
      XCTAssertNotNil(SocialStatus.consentURL("https://\(host)/oauth?state=abc"))
    }
    for url in ["https://tiktok.com.example.org", "https://eviltiktok.com", "https://me@tiktok.com",
                "http://zernio.com/oauth", "https://zernio.com:123", "maya://app/you", "sms:123"] {
      XCTAssertNil(SocialStatus.consentURL(url))
    }
  }

  @MainActor
  func testPreviewDisconnectRevokesProgressWithoutARequest() async {
    let model = OnboardingModel(preview: .connect)
    _ = await model.connect(platform: "tiktok")
    model.connectSeen = true
    XCTAssertEqual(model.step, .watch)
    _ = await model.disconnectTikTok()
    XCTAssertNil(model.social?.readable)
    XCTAssertEqual(model.step, .connect)
  }
}
