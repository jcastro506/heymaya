import XCTest
@testable import Maya

/// Onboarding resumes from the server's facts (spec §5.1): the right screen after a kill, a reinstall
/// or a sign-in on another phone, and nobody who's already set up is sent back through it.
final class OnboardingTests: XCTestCase {
  private func step(plan: String? = nil, accounts: Int = 0, connectSeen: Bool = false, paired: Bool = false, watchSeen: Bool = false, nameConfirmed: Bool = true, calendarSeen: Bool = true, nearbySeen: Bool = true, watching: Int = 0) -> OnboardingStep {
    OnboardingStep.decide(.init(planStatus: plan, connectedAccounts: accounts, connectSeen: connectSeen, paired: paired, watchSeen: watchSeen, nameConfirmed: nameConfirmed, calendarSeen: calendarSeen, nearbySeen: nearbySeen, watching: watching))
  }

  @MainActor func testInvitationRequiresSeparateAgeAndAIPermissionBeforePairing() async {
    let model = OnboardingModel(preview: .plan)
    let underage = await model.redeem(code: "PRACTICE", adult: false, aiConsent: true)
    XCTAssertNotNil(underage)
    XCTAssertNotEqual(model.progress?.beta, true)
    let denied = await model.redeem(code: "PRACTICE", adult: true, aiConsent: false)
    XCTAssertNotNil(denied)
    XCTAssertNotEqual(model.progress?.beta, true)
    XCTAssertEqual(model.step, .plan)
    let accepted = await model.redeem(code: "PRACTICE", adult: true, aiConsent: true)
    XCTAssertNil(accepted)
    XCTAssertEqual(model.progress?.beta, true)
    XCTAssertEqual(model.progress?.paired, false)
    XCTAssertEqual(model.step, .meet)
  }

  @MainActor func testInvitationPolicyLinksUseTheConfiguredEnvironment() {
    XCTAssertEqual(PilotLegal.site(for: "https://precise-canary-781.convex.cloud").absoluteString, "https://staging.hey-maya.ai")
    XCTAssertEqual(PilotLegal.site(for: "https://resilient-mandrill-621.convex.cloud").absoluteString, "https://hey-maya.ai")
    XCTAssertEqual(PilotLegal.site(for: "https://example.org").host, "staging.hey-maya.ai")
    XCTAssertEqual(PilotLegal.privacy.lastPathComponent, "privacy")
    XCTAssertEqual(PilotLegal.terms.lastPathComponent, "terms")
  }

  func testInvitationDefersNameProfileAndDevicePermissions() {
    for confirmed in [false, true] {
      for linked in 0...2 {
        var f = OnboardingStep.Facts(planStatus: "onboarding", connectedAccounts: linked,
          connectSeen: false, paired: false, watchSeen: false, nameConfirmed: confirmed,
          calendarSeen: false, nearbySeen: false, invitations: true)
        XCTAssertEqual(OnboardingStep.decide(f), .plan)
        f.beta = true
        f.planStatus = "comped"
        XCTAssertEqual(OnboardingStep.decide(f), .meet)
        f.invitations = false
        XCTAssertEqual(OnboardingStep.decide(f), .meet, "Closing enrollment cannot strand a creator")
        f.paired = true
        XCTAssertEqual(OnboardingStep.decide(f), .done)
        f.paired = false
        XCTAssertEqual(OnboardingStep.decide(f), .meet, "Retry when a phone is unlinked")
      }
    }
  }

  func testARealSubscriptionKeepsItsOwnSetupDuringEnrollment() {
    var f = OnboardingStep.Facts(planStatus: "active", connectedAccounts: 0, connectSeen: false,
      paired: false, watchSeen: false, invitations: true)
    XCTAssertEqual(OnboardingStep.decide(f), .connect)
    f.connectedAccounts = 1
    f.paired = true
    XCTAssertEqual(OnboardingStep.decide(f), .done)
  }

  func testAStaleDraftCannotOpenOrClearItsReplacement() throws {
    var attempts = DraftAttempt()
    let first = try XCTUnwrap(attempts.begin())
    XCTAssertNil(attempts.begin())
    attempts.cancel()
    let next = try XCTUnwrap(attempts.begin())
    XCTAssertNotEqual(first, next)
    XCTAssertFalse(attempts.end(first))
    XCTAssertEqual(attempts.active, next)
    XCTAssertTrue(attempts.end(next))
    XCTAssertFalse(attempts.end(next))
  }

  func testBeginnerKeepsTheirFirstShootAcrossInstallAndPairing() {
    var facts = OnboardingStep.Facts(planStatus: "onboarding", connectedAccounts: 0, connectSeen: false,
      paired: false, watchSeen: false, calendarSeen: false, nearbySeen: false, starter: true, beta: true)
    XCTAssertEqual(OnboardingStep.decide(facts), .plan)
    facts.planStatus = "comped"
    XCTAssertEqual(OnboardingStep.decide(facts), .meet)
    facts.paired = true
    XCTAssertEqual(OnboardingStep.decide(facts), .done)
    facts.starter = false
    XCTAssertEqual(OnboardingStep.decide(facts), .done)
    facts.paired = false
    XCTAssertEqual(OnboardingStep.decide(facts), .meet, "An invite never requires a TikTok or watchlist")
    facts.connectedAccounts = 1
    facts.connectSeen = true
    facts.watchSeen = true
    XCTAssertEqual(OnboardingStep.decide(facts), .meet)
  }

  func testTheOrder() {
    XCTAssertEqual(step(), .plan, "a brand-new account (no row yet) starts at the plan")
    XCTAssertEqual(step(plan: "onboarding"), .plan)
    XCTAssertEqual(step(plan: "trialing"), .connect)
    XCTAssertEqual(step(plan: "trialing", accounts: 1), .connect, "connecting one account doesn't rush them past the other")
    XCTAssertEqual(step(plan: "trialing", accounts: 1, connectSeen: true), .watch)
    XCTAssertEqual(step(plan: "trialing", accounts: 1, connectSeen: true, watchSeen: true), .meet, "texting her is last: once they're in Messages nobody comes back to finish a step")
    XCTAssertEqual(step(plan: "trialing", accounts: 1, connectSeen: true, paired: true, watchSeen: true), .done)
  }

  func testCalendarComesBeforeTextingHerAndCanBeSkipped() {
    XCTAssertEqual(step(plan: "trialing", accounts: 1, connectSeen: true, watchSeen: true, calendarSeen: false), .calendar, "asked after favorites, before texting her")
    XCTAssertEqual(step(plan: "trialing", accounts: 1, connectSeen: true, watchSeen: true, calendarSeen: true), .meet, "a yes, a no or not now all move on")
    XCTAssertEqual(step(plan: "trialing", accounts: 1, connectSeen: true, watchSeen: true, calendarSeen: true, nearbySeen: false), .nearby, "what's on near them, after the calendar")
    XCTAssertEqual(step(plan: "trialing", accounts: 1, connectSeen: true, paired: true, watchSeen: true, nearbySeen: false), .done, "someone already texting her isn't asked for location")
    XCTAssertEqual(step(plan: "active", accounts: 1, connectSeen: true, paired: true, watchSeen: true, calendarSeen: false), .done, "someone already texting her isn't stopped for it")
    XCTAssertEqual(OnboardingStep.calendar.index, 5)
    XCTAssertEqual(OnboardingStep.meet.index, OnboardingStep.count)
  }

  func testTheirNameComesFirstAndIsRequired() {
    XCTAssertEqual(step(nameConfirmed: false), .name, "a brand-new signup is asked what Maya should call them first")
    XCTAssertEqual(step(plan: "trialing", accounts: 1, connectSeen: true, nameConfirmed: false), .name, "required: nothing goes past it")
    XCTAssertEqual(step(plan: "active", accounts: 2, connectSeen: true, paired: true, watchSeen: true, nameConfirmed: false), .done, "someone already texting her isn't stopped for it")
    XCTAssertEqual(OnboardingStep.name.index, 1)
    XCTAssertEqual(OnboardingStep.meet.index, OnboardingStep.count)
  }

  func testTextingHerIsRequired() {
    // No skipping it, however far along they are: the app is where her work lives, but she works over Messages.
    XCTAssertEqual(step(plan: "active", accounts: 2, connectSeen: true, watchSeen: true, watching: 3), .meet)
    XCTAssertEqual(step(plan: "active", accounts: 2, connectSeen: true, paired: true, watchSeen: true), .done)
  }

  func testAddingAFavoriteDoesNotRushThemOn() {
    XCTAssertEqual(step(plan: "trialing", accounts: 1, connectSeen: true, watching: 2), .watch)
  }

  func testTextingHerFinishesOnboarding() {
    XCTAssertEqual(step(plan: "trialing", accounts: 1, connectSeen: true, paired: true, watchSeen: true), .done)
    XCTAssertEqual(step(plan: "trialing", accounts: 1, connectSeen: true, paired: true), .done, "paired from any earlier screen: Home, nothing left to tap")
  }

  func testOnlyAPaidOrFreePlanGetsPastThePlan() {
    for status in ["active", "trialing", "comped"] { XCTAssertEqual(step(plan: status), .connect, status) }
    for status in ["onboarding", "past_due", "canceled", "paused"] { XCTAssertEqual(step(plan: status), .plan, status) }
  }

  func testContinueWithNoAccountStaysOnConnect() {
    XCTAssertEqual(step(plan: "active", accounts: 0, connectSeen: true), .connect)
  }

  func testAReturningUserOnANewPhoneIsDone() {
    XCTAssertEqual(step(plan: "active", accounts: 2, paired: true, watching: 3), .done, "paired, connected and watching: nothing to redo")
  }

  @MainActor func testBackOnlyWhereItCanChangeSomething() {
    let m = OnboardingModel(preview: .meet)
    XCTAssertEqual(m.step, .meet)
    XCTAssertTrue(m.canGoBack)
    m.back()
    XCTAssertEqual(m.step, .nearby, "back from texting her reopens location")
    m.back()
    XCTAssertEqual(m.step, .calendar, "back from location reopens the calendar")
    m.back()
    XCTAssertEqual(m.step, .watch, "back from the calendar reopens favorites")
    m.back()
    XCTAssertEqual(m.step, .connect, "back from favorites reopens Connect")
    XCTAssertFalse(m.canGoBack, "no going back past payment")
  }

  @MainActor func testServerReasonsReadAsSentences() {
    XCTAssertEqual(OnboardingModel.plain("choose a plan before connecting an account"), "Choose a plan before connecting an account.")
    XCTAssertEqual(OnboardingModel.plain("no account"), "We couldn't confirm your sign-in. Close the app and open it again.")
    XCTAssertEqual(OnboardingModel.plain(nil), "Something went wrong. Try again in a moment.")
  }

  /// TikTok only: the Connect step asks for their TikTok and says so.
  func testConnectAsksForTikTok() {
    XCTAssertEqual(ConnectWords.title, "Connect your TikTok.")
    XCTAssertEqual(SocialStatus.Access.disconnected.startLabel, "Connect TikTok")
    XCTAssertTrue(SocialStatus.Access.disconnected.summary.contains("personal TikTok"))
    XCTAssertNil(SocialStatus.Access.ready.startLabel)
  }

  /// A server that still sends the old Instagram flag decodes fine; the app ignores it.
  func testOldInstagramFlagIsIgnored() throws {
    let p = try JSONDecoder().decode(OnboardingProgress.self, from: Data(#"{"paired":false,"planStatus":"trialing","phone":null,"posts":0,"instagramEnabled":true}"#.utf8))
    XCTAssertEqual(p.planStatus, "trialing")
  }

  /// The plan step starts on the first plan the server offers, never a hardcoded "duo".
  func testPlanDefaultIsTheFirstOffered() throws {
    let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "plans", withExtension: "json"))
    let tiers = try JSONDecoder().decode(Plans.self, from: Data(contentsOf: url)).tiers
    XCTAssertEqual(Plans.chosen(nil, from: tiers), "solo")
    XCTAssertEqual(Plans.chosen("duo", from: tiers), "solo", "a plan no longer offered isn't kept")
    XCTAssertEqual(Plans.chosen("partner", from: tiers), "partner")
    XCTAssertEqual(Plans.chosen(nil, from: []), "solo")
  }
}
