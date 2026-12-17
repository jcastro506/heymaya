import XCTest
@testable import Maya

final class PilotDealsTests: XCTestCase {
  private let address = "team+video@example.com"
  private func pitch(_ to: String) -> PilotDealResult.Pitch {
    .init(email: to, subject: "A short video", body: "An idea", tip: "Review")
  }

  func testPilotFixtureDecodesWithDistinctContactTypesAndExpiry() throws {
    let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "preview.opportunities", withExtension: "json"))
    let snapshot = try JSONDecoder().decode(Opportunities.self, from: Data(contentsOf: url))
    let pilot = try XCTUnwrap(snapshot.pilot)
    XCTAssertEqual(snapshot.unlockPriceUsd, 0)
    XCTAssertFalse(pilot.weekly)
    XCTAssertEqual(pilot.topic, "outdoors")
    XCTAssertEqual(pilot.topics.count, 8)
    XCTAssertEqual(pilot.cards.map(\.route), ["inquiry", "application"])
    XCTAssertEqual(pilot.cards.map(\.reportLabel), ["I sent it", "I applied"])
    let card = try XCTUnwrap(pilot.cards.first)
    XCTAssertFalse(card.live(at: card.checked.addingTimeInterval(-1)))
    XCTAssertTrue(card.live(at: card.checked))
    XCTAssertFalse(card.live(at: card.checked.addingTimeInterval(86_400)))
    XCTAssertNil(card.officialPage("https://coody.us.example.com/apply"))
    XCTAssertNil(card.officialPage("https://creator@coody.us/apply"))
    XCTAssertNil(card.officialPage("mailto:hello@example.com"))
    XCTAssertNotNil(card.officialPage("https://coody.us/pages/collaboration"))
  }

  func testOnlyTheChosenRecipientGetsAnEditableLocalMailLink() throws {
    let subject = "A + B & summer? 100% #1"
    let body = "Hi there.\nA café video? 🌙\n&cc=test@example.com + %26bcc=example"
    let url = try XCTUnwrap(pitch(address).mailLink(subject: subject, body: body))
    XCTAssertEqual(url.scheme, "mailto")
    XCTAssertTrue(url.absoluteString.hasPrefix("mailto:\(address)?"))
    let fields = try XCTUnwrap(URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems)
    XCTAssertEqual(fields.map(\.name), ["subject", "body"])
    XCTAssertEqual(fields.map(\.value), [subject, body])
    XCTAssertNil(url.fragment)
  }

  func testUnsafeHeadersAndOversizedDraftsNeedManualCopy() {
    for invalid in ["wrong", "x@a.com?bcc=y", "x@y.com\r\ncc:test", "x@y.com,b@c.com", "x@y.com\n"] {
      XCTAssertNil(pitch(invalid).mailLink(subject: "Hey", body: "Thanks"))
    }
    let item = pitch(address)
    for subject in ["a\nCc: first", "a\r\nBcc: second", "x\u{2028}Cc", "  "] {
      XCTAssertNil(item.mailLink(subject: subject, body: "Hi"))
    }
    XCTAssertNil(item.mailLink(subject: "Pitch", body: String(repeating: "🌙", count: 190)))
    XCTAssertNil(item.mailLink(subject: "Pitch", body: "\n"))
  }

  func testPrivateOfferUsesOnlyBoundedQuestionsAndNeverReplaysACredential() throws {
    let sample = "Brand offer: two TikToks for 350 USD, paid ads in perpetuity and six months of exclusivity. Contact private@example.com. https://example.com"
    let result = OnDeviceOffer.review(sample)
    XCTAssertTrue(result.takeaway.contains("permission"))
    XCTAssertTrue(result.questions.contains(where: { $0.contains("competitors") }))
    let text = try XCTUnwrap(result.reply)
    for fragment in ["350", "private", "https://", "months"] { XCTAssertFalse(text.contains(fragment)) }
    for warning in ["Pay shipping for this brand offer", "Brand deal, send a verification code", "Offer, deposit the check"] {
      XCTAssertNil(OnDeviceOffer.review(warning).reply)
    }
    XCTAssertNotNil(OnDeviceOffer.review("We’ll cover shipping for this gifted brand deal.").reply)
    XCTAssertNil(OnDeviceOffer.review("We cover shipping. You pay the registration fee.").reply)
    XCTAssertNil(OnDeviceOffer.review("hello there").reply)
    XCTAssertTrue(OnDeviceOffer.review("Gifted collab for one video").takeaway.contains("cash fee"))
  }

  func testFailedMutationContainsNoContactOrUrl() {
    let failure = PilotDealResult.issue("The page expired.")
    XCTAssertFalse(failure.ok)
    XCTAssertNil(failure.url)
    XCTAssertNil(failure.draft)
  }
}
