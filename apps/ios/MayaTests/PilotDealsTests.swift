import XCTest
@testable import Maya

final class PilotDealsTests: XCTestCase {
  private let address = "team+video@example.com"
  private func pitch(_ to: String) -> PilotDealResult.Pitch {
    .init(email: to, subject: "A short video", body: "An idea", tip: "Review")
  }

  private func match(_ key: String, source: String, route: String = "inquiry") -> PilotDeals.Match {
    .init(key: key, brand: "Example", route: route, kind: "Example", state: "new", saved: false,
          fit: "", verified: "", missing: "", next: "", source: source,
          checkedAt: 1_700_000_000_000, expiresAt: 1_700_086_400_000, valid: true)
  }

  func testOnlyNetworkChecksOptIntoTheNewCatalog() {
    XCTAssertEqual(PilotDeals.networkOperation("check"), "checkV2")
    XCTAssertEqual(PilotDeals.networkOperation("weekly"), "weeklyV2")
    for op in ["off", "forget", "open", "handoff", "save", "unsave", "pass", "hide",
               "restore", "draft", "sent", "replied", "booked", "declined", "noReply", "undo"] {
      XCTAssertEqual(PilotDeals.networkOperation(op), op)
    }
  }

  func testReviewedInquiriesRequireThePublishedMailboxAndPage() throws {
    let contacts = [
      "coody": "collaboration@coody.us",
      "nudi": "contact@nudicoffee.com",
      "thryfty": "collabs@thryftydetroit.com",
      "suncore": "connect@suncorefoods.com",
      "kgn": "contact@kgnonlineshop.com",
    ]
    XCTAssertEqual(PilotDeals.Match.reviewedContacts, contacts)
    for (key, email) in contacts {
      let source = try XCTUnwrap(email.split(separator: "@").last).description
      let card = match(key, source: source)
      let now = card.checked
      let recipient = pitch(email)
      let other = pitch("other@" + source)
      XCTAssertTrue(card.hasReviewedPage, key)
      XCTAssertTrue(card.accepts(recipient, at: now))
      XCTAssertTrue(card.accepts(pitch(email.uppercased()), at: now))
      XCTAssertFalse(card.accepts(other, at: now))
      XCTAssertFalse(card.accepts(pitch(email + "\n"), at: now))
      XCTAssertFalse(card.accepts(recipient, at: now.addingTimeInterval(86_400)))
      XCTAssertFalse(match(key, source: "other.invalid").accepts(recipient, at: now))
      XCTAssertFalse(match(key, source: source, route: "application").accepts(recipient, at: now))
      XCTAssertFalse(match("unknown", source: source).accepts(recipient, at: now))
      func link(_ original: PilotDealResult.Pitch, _ refreshed: PilotDealResult.Pitch) -> URL? {
        PilotDealResult(ok: true, body: "", revision: 2, url: nil, draft: refreshed)
          .handoffLink(match: card, original: original, revision: 1, subject: "Local edit",
                       body: "My note", at: now, preview: false)
      }
      XCTAssertEqual(link(recipient, recipient)?.path, email)
      XCTAssertNil(link(recipient, other))
      XCTAssertNil(link(other, other))
    }
  }

  func testPracticeAddressStaysOutOfTheLiveCatalogAndPreviewHandoff() {
    let card = match("pine", source: "pine.example.invalid")
    let example = pitch("team@pine.example.invalid")
    XCTAssertFalse(card.hasReviewedPage)
    XCTAssertFalse(card.accepts(pitch("other@pine.example.invalid"), at: card.checked))
    #if DEBUG
    XCTAssertTrue(card.accepts(example, at: card.checked))
    #else
    XCTAssertFalse(card.accepts(example, at: card.checked))
    #endif
    let reply = PilotDealResult(ok: true, body: "", revision: 2, url: nil, draft: example)
    XCTAssertNil(reply.handoffLink(match: card, original: example, revision: 1,
                                   subject: "Demo", body: "Draft", at: card.checked, preview: true))
    XCTAssertFalse(match("coody", source: "coody.us").accepts(pitch("studio@example.com"), at: card.checked))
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
    XCTAssertTrue(text.contains("end date for reuse"))
    XCTAssertTrue(text.contains("separate fee for any paid ads"))
    let edits = OnDeviceOffer.review("Brand offer for 30 days of paid ads and unlimited revisions.")
    XCTAssertFalse(try XCTUnwrap(edits.reply).contains("end date for reuse"))
    let usage = OnDeviceOffer.review("Brand offer for one video with unlimited usage.")
    XCTAssertTrue(try XCTUnwrap(usage.reply).contains("end date for reuse"))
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
