import ImageIO
import UIKit
import UniformTypeIdentifiers
import XCTest
@testable import Maya

final class DealsJourneyStateTests: XCTestCase {
  private let now = Date(timeIntervalSince1970: 1_750_000_000)

  #if DEBUG
  private func act(_ op: String, _ state: inout DealsPracticeState, key: String? = "pine",
                   paid: Bool? = nil) -> PilotDealResult {
    let before = state.snapshot
    return state.update(op, owner: before.owner, revision: before.revision, key: key,
                        feesOnly: paid, now: now)
  }

  func testEverySceneIsSyntheticAndNeverFallsBackToACapturedKit() throws {
    for scene in DealsFixture.allCases {
      let data: Opportunities?? = scene.decode("ui:opportunities", as: Opportunities?.self, now: now)
      let snapshot = try XCTUnwrap((data ?? nil)?.pilot)
      XCTAssertEqual(snapshot, DealsPracticeState(scene, now: now).snapshot)
      XCTAssertTrue(snapshot.cards.allSatisfy { $0.source.hasSuffix(".example.invalid") })
      let kit: KitInfo?? = scene.decode("ui:kit", as: KitInfo?.self, now: now)
      XCTAssertNil(kit ?? nil)
      let today: Today?? = scene.decode("ui:today", as: Today?.self, now: now)
      XCTAssertTrue(try XCTUnwrap(today ?? nil).sentToday.isEmpty)
    }
  }

  func testOptInSavedFiltersRehearsalAndForget() {
    var state = DealsPracticeState(.start, now: now)
    XCTAssertFalse(state.snapshot.enabled)
    XCTAssertTrue(state.snapshot.cards.isEmpty)
    XCTAssertTrue(act("check", &state).ok)
    XCTAssertFalse(state.snapshot.weekly)
    XCTAssertEqual(state.snapshot.cards.map(\.route), ["inquiry", "application"])
    XCTAssertTrue(act("save", &state).ok)
    XCTAssertTrue(act("weekly", &state, paid: true).ok)
    XCTAssertEqual(state.snapshot.dueAt, (now.timeIntervalSince1970 + 7 * 86_400) * 1_000)
    XCTAssertEqual(state.snapshot.cards.map(\.key), ["brook"])
    XCTAssertEqual(state.snapshot.history.map(\.state), ["saved"])
    XCTAssertTrue(act("off", &state).ok)
    XCTAssertFalse(state.snapshot.weekly)
    XCTAssertTrue(state.snapshot.cards.isEmpty)
    XCTAssertTrue(state.snapshot.history.first?.saved == true)
    XCTAssertTrue(act("check", &state, paid: false).ok)
    XCTAssertTrue(state.snapshot.cards.first?.saved == true)
    XCTAssertTrue(act("forget", &state).ok)
    XCTAssertTrue(state.snapshot.history.isEmpty)
    XCTAssertFalse(state.snapshot.enabled)
    XCTAssertNil(state.snapshot.dueAt)
  }

  func testPausedExpiredOfflineWrongOwnerAndRepeatedActionCannotAdvance() {
    var paused = DealsPracticeState(.paused, now: now)
    XCTAssertFalse(act("check", &paused).ok)
    XCTAssertFalse(act("weekly", &paused).ok)
    var state = DealsPracticeState(.expired, now: now)
    let start = state.snapshot
    XCTAssertFalse(act("draft", &state).ok)
    XCTAssertFalse(act("save", &state).ok)
    XCTAssertFalse(state.update("check", owner: "someone-else", revision: start.revision, now: now).ok)
    XCTAssertEqual(start, state.snapshot)
    XCTAssertTrue(act("check", &state).ok)
    XCTAssertFalse(state.update("save", owner: start.owner, revision: start.revision, key: "pine", now: now).ok)
    XCTAssertTrue(act("draft", &state).ok)
    var offline = DealsPracticeState(.offline, now: now)
    let original = offline.snapshot
    for op in ["pass", "save", "draft", "sent", "weekly", "off", "forget"] {
      XCTAssertFalse(act(op, &offline).ok)
    }
    XCTAssertEqual(offline.snapshot, original)
  }

  func testNoRequestToPreviewSaveOrSkipEverBecomesOutreach() throws {
    var state = DealsPracticeState(.matches, now: now)
    XCTAssertFalse(act("draft", &state, key: "brook").ok)
    let first = try XCTUnwrap(act("draft", &state).draft)
    XCTAssertFalse(act("open", &state).ok)
    XCTAssertFalse(act("handoff", &state).ok)
    XCTAssertTrue(act("save", &state).ok)
    XCTAssertEqual(act("draft", &state).draft, first)
    XCTAssertTrue(state.snapshot.history.isEmpty)
    XCTAssertTrue(act("pass", &state).ok)
    XCTAssertEqual(state.snapshot.history.first?.saved, false)
    XCTAssertEqual(state.snapshot.history.first?.reported, false)
    XCTAssertFalse(act("sent", &state).ok)
    XCTAssertTrue(act("restore", &state).ok)
    XCTAssertEqual(state.snapshot.cards.first?.state, "draft")
    XCTAssertTrue(act("hide", &state).ok)
    XCTAssertEqual(state.snapshot.history.first?.state, "hidden")
    XCTAssertFalse(act("replied", &state).ok)
  }

  func testReportedOutcomesAreReversibleWithoutReadingAnInbox() {
    var state = DealsPracticeState(.saved, now: now)
    let steps = [("sent", "sent"), ("noReply", "noReply"), ("replied", "replied"),
                 ("booked", "booked"), ("undo", "replied"), ("undo", "sent")]
    for (op, status) in steps {
      XCTAssertTrue(act(op, &state).ok)
      XCTAssertEqual(state.snapshot.history.first?.state, status)
      XCTAssertEqual(state.snapshot.history.first?.reported, true)
      if status == "replied" { XCTAssertFalse(act("noReply", &state).ok) }
    }
    XCTAssertTrue(act("undo", &state).ok)
    XCTAssertTrue(state.snapshot.history.isEmpty)
    XCTAssertEqual(state.snapshot.cards.first?.state, "saved")
  }

  private func reviewedMatch(_ key: String, source: String, route: String = "application") -> PilotDeals.Match {
    let ms = now.timeIntervalSince1970 * 1_000
    return .init(key: key, brand: "Example", route: route, kind: "Example", state: "new", saved: false,
                 fit: "", verified: "", missing: "", next: "", source: source,
                 checkedAt: ms, expiresAt: ms + 86_400_000, valid: true)
  }

  func testAnInterruptedFirstCheckOffersRetryWithoutClaimingNoMatches() {
    let ms = now.timeIntervalSince1970 * 1_000
    func snapshot(_ deadline: Double?, previous: Double? = nil, enabled: Bool = true) -> PilotDeals {
      .init(owner: "synthetic", revision: 2, cadence: "off", topic: "video", studio: "none", topics: [],
            feesOnly: false, feesLocked: false, canSchedule: true, enabled: enabled, paused: false,
            dueAt: nil, pendingUntil: deadline, completedAt: previous, unavailable: 0, footer: nil,
            cards: [], history: [], sightings: [])
    }
    XCTAssertFalse(snapshot(nil, enabled: false).interrupted(at: now))
    XCTAssertFalse(snapshot(ms + 1).interrupted(at: now))
    XCTAssertTrue(snapshot(ms).interrupted(at: now))
    XCTAssertTrue(snapshot(ms - 1, previous: ms - 100).interrupted(at: now))
    XCTAssertTrue(snapshot(nil).interrupted(at: now))
    XCTAssertFalse(snapshot(nil, previous: ms - 100).interrupted(at: now))
  }

  func testEveryReviewedPageHasAnExactRoundTrip() throws {
    let catalog = PilotDeals.Match.reviewedPages
    XCTAssertEqual(catalog.count, 24)
    XCTAssertEqual(Set(catalog.values).count, catalog.count)
    XCTAssertEqual(catalog["wobo"], "https://www.wobo.ai/creators/")
    XCTAssertEqual(catalog["pepper"], "https://partner.peppertheapp.com/")
    for (key, raw) in catalog {
      let host = try XCTUnwrap(URLComponents(string: raw)?.host)
      let source = host.hasPrefix("www.") ? String(host.dropFirst(4)) : host
      let route = PilotDeals.Match.reviewedContacts[key] == nil ? "application" : "inquiry"
      let match = reviewedMatch(key, source: source, route: route)
      XCTAssertTrue(match.hasReviewedPage, key)
      XCTAssertEqual(match.officialPage(raw)?.absoluteString, raw, key)
      let answer = PilotDealResult(ok: true, body: "", revision: 2, url: raw, draft: nil)
      XCTAssertEqual(answer.sourceLink(match: match, revision: 1, at: now, preview: false)?.absoluteString, raw, key)
      XCTAssertNil(match.officialPage(raw.hasSuffix("/") ? String(raw.dropLast()) : raw + "/"), key)
      XCTAssertNil(match.officialPage("https://" + host + "/some-other-program"), key)
      XCTAssertNil(reviewedMatch(key, source: "other.invalid", route: route).officialPage(raw))
      XCTAssertNil(reviewedMatch(key, source: source, route: route == "application" ? "inquiry" : "application").officialPage(raw))
    }
    let unknown = reviewedMatch("future", source: "www.wobo.ai")
    XCTAssertFalse(unknown.hasReviewedPage)
    XCTAssertNil(unknown.officialPage(catalog["wobo"]))
    XCTAssertNil(unknown.officialPage("https://www.wobo.ai/new"))
  }

  func testSourceInspectionIsBoundToTimeRevisionAndCanonicalPage() throws {
    let match = reviewedMatch("wobo", source: "wobo.ai")
    let url = "https://www.wobo.ai/creators/"
    let answer = PilotDealResult(ok: true, body: "", revision: 2, url: url, draft: nil)
    XCTAssertEqual(answer.sourceLink(match: match, revision: 1, at: now, preview: false)?.absoluteString, url)
    XCTAssertNil(answer.sourceLink(match: match, revision: 1, at: now, preview: true))
    XCTAssertNil(answer.sourceLink(match: match, revision: 0, at: now, preview: false))
    XCTAssertNil(answer.sourceLink(match: match, revision: 1, at: match.checked.addingTimeInterval(86_400), preview: false))
    for invalid in [url + "?next=redirect", url + "?", url + "#", url + "#next", url + "../redirect",
                    url + "%2Fescape", url + "\n", url + "//other.invalid", url + "@other.invalid",
                    "https://www.wobo.ai:443/creators/", "https://a@www.wobo.ai/creators/",
                    "https://www.wobo.ai.other.invalid/creators/", "https://www.wobo.ai%2f/creators/",
                    "https://www.wobo.ai/%63reators/", "https://www.wobo.ai//creators/",
                    "https://www.wobo.ai\\@other.invalid/creators/", "https://wobo.ai/creators/",
                    "https://www.wobo.ai/else/../creators/", "https://www.wobo.ai/./creators/",
                    "http://www.wobo.ai/creators/", "mailto:a@wobo.ai"] {
      XCTAssertNil(match.officialPage(invalid), invalid)
    }
  }

  func testReviewSurvivesBookmarksButNotFreshChecksOrRemoval() throws {
    var state = DealsPracticeState(.matches, now: now)
    let original = try XCTUnwrap(state.snapshot.cards.first)
    XCTAssertTrue(state.snapshot.stillCurrent(original))
    XCTAssertTrue(act("save", &state).ok)
    XCTAssertTrue(state.snapshot.stillCurrent(original))
    XCTAssertTrue(act("draft", &state).ok)
    XCTAssertTrue(state.snapshot.stillCurrent(original))
    XCTAssertTrue(act("check", &state).ok)
    XCTAssertFalse(state.snapshot.stillCurrent(original))
    let refreshed = try XCTUnwrap(state.snapshot.cards.first)
    XCTAssertTrue(state.snapshot.stillCurrent(refreshed))
    XCTAssertTrue(act("hide", &state).ok)
    XCTAssertFalse(state.snapshot.stillCurrent(refreshed))
  }

  func testHandoffNeedsFreshReceiptForSameInquiryAndExactAddress() throws {
    var state = DealsPracticeState(.matches, now: now)
    let match = try XCTUnwrap(state.snapshot.cards.first)
    let application = try XCTUnwrap(state.snapshot.cards.last)
    let pitch = try XCTUnwrap(act("draft", &state).draft)
    let edited = "My edit\n&bcc=nobody@example.invalid\n🐝"
    func link(_ card: PilotDeals.Match, target: PilotDealResult.Pitch? = nil, revision: Double = 3,
              at date: Date? = nil, preview: Bool = false, success: Bool = true) -> URL? {
      PilotDealResult(ok: success, body: "", revision: revision, url: nil, draft: target ?? pitch)
        .handoffLink(match: card, original: pitch, revision: 2, subject: "Local only", body: edited,
                     at: date ?? now, preview: preview)
    }
    let url = try XCTUnwrap(link(match))
    let fields = try XCTUnwrap(URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems)
    XCTAssertEqual(fields.map(\.name), ["subject", "body"])
    XCTAssertEqual(fields.map(\.value), ["Local only", edited])
    XCTAssertNil(link(match, preview: true))
    XCTAssertNil(link(match, success: false))
    XCTAssertNil(link(match, at: now.addingTimeInterval(86_400)))
    XCTAssertNil(link(match, revision: 2))
    XCTAssertNil(link(match, revision: 4))
    XCTAssertNil(link(application))
    XCTAssertNil(link(match, target: .init(email: "other@pine.example.invalid", subject: "", body: "", tip: "")))
    XCTAssertFalse(match.accepts(.init(email: "team@other.invalid", subject: "", body: "", tip: ""), at: now))
  }
  func testKitPublishRequiresCurrentPreviewAndAnEligibleAccount() {
    let kit = DealsFixture.practiceKit
    XCTAssertTrue(kit.canPublish(for: "practice-deals", reviewed: kit, practice: false))
    XCTAssertFalse(kit.canPublish(for: "practice-deals", reviewed: nil, practice: false))
    XCTAssertFalse(kit.canPublish(for: "someone-else", reviewed: kit, practice: false))
    XCTAssertFalse(kit.canPublish(for: "practice-deals", reviewed: kit, practice: true))
    var changed = kit
    changed.canRevoke = nil
    XCTAssertFalse(changed.canPublish(for: "practice-deals", reviewed: changed, practice: false))
    changed.canRevoke = false
    changed.contactEmail = "updated@example.invalid"
    XCTAssertFalse(changed.canPublish(for: "practice-deals", reviewed: kit, practice: false))
    changed.verified = false
    XCTAssertFalse(changed.canPublish(for: "practice-deals", reviewed: changed, practice: false))
    changed.handle = nil
    XCTAssertTrue(changed.canPublish(for: "practice-deals", reviewed: changed, practice: false))
    changed.canRevoke = true
    XCTAssertTrue(changed.hasLink)
    XCTAssertFalse(changed.canPublish(for: "practice-deals", reviewed: changed, practice: false))
    changed.canRevoke = false
    changed.samples = nil
    XCTAssertFalse(changed.canPublish(for: "practice-deals", reviewed: changed, practice: false))
    let empty = KitInfo(link: nil, photo: nil, photoSource: "none", photoWeak: nil,
      oneLine: .init(text: "This line is a suggestion", approved: false), showAudience: false, services: [],
      platforms: [], brandLinks: [], owner: "practice-deals", handle: nil, verified: false, canRevoke: false,
      styles: [], brandWork: [], samples: [])
    XCTAssertFalse(empty.canPublish(for: "practice-deals", reviewed: empty, practice: false))
    XCTAssertNil(empty.publicLine)
  }
  #endif

  func testKitLinksNeedCanonicalHostAndExplicitReceipt() throws {
    func receipt(_ text: String) throws -> KitLinkReceipt {
      try JSONDecoder().decode(KitLinkReceipt.self, from: Data(text.utf8))
    }
    let off = try receipt(#"{"url":null}"#)
    XCTAssertTrue(off.confirms(on: false))
    XCTAssertFalse(off.confirms(on: true))
    let on = try receipt(#"{"url":"https://hey-maya.ai/k/practice123"}"#)
    XCTAssertTrue(on.confirms(on: true))
    XCTAssertFalse(on.confirms(on: false))
    XCTAssertThrowsError(try receipt("{}"))
    let bad = try receipt(#"{"url":"https://unsafe.invalid/k/practice123"}"#)
    XCTAssertFalse(bad.confirms(on: true))
    XCTAssertFalse(bad.confirms(on: false))
    XCTAssertNotNil(KitInfo.shareURL("https://staging.hey-maya.ai/k/practice123"))
    for malformed in ["http://hey-maya.ai/k/practice123", "https://hey-maya.ai.evil/k/practice123",
                      "https://staging.hey-maya.ai/k/practice123?x", "https://hey-maya.ai/k/abc",
                      "https://hey-maya.ai/k/practice123#", "https://hey-maya.ai/k/practice123\n",
                      "https://name@hey-maya.ai/k/practice123"] {
      XCTAssertNil(KitInfo.shareURL(malformed), malformed)
    }
  }

  @MainActor
  func testKitImageResizesAndDropsLocationMetadataBeforeUpload() throws {
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    let size = CGSize(width: 2000, height: 100)
    let image = UIGraphicsImageRenderer(size: size, format: format).image { canvas in
      UIColor.systemPurple.setFill()
      canvas.fill(CGRect(origin: .zero, size: size))
    }
    let original = NSMutableData()
    let output = try XCTUnwrap(CGImageDestinationCreateWithData(original, UTType.jpeg.identifier as CFString, 1, nil))
    let gps = [kCGImagePropertyGPSLatitude: 0.1, kCGImagePropertyGPSLongitude: 0.2]
    CGImageDestinationAddImage(output, try XCTUnwrap(image.cgImage), [kCGImagePropertyGPSDictionary: gps] as CFDictionary)
    XCTAssertTrue(CGImageDestinationFinalize(output))
    func properties(_ data: Data) throws -> [String: Any] {
      let source = try XCTUnwrap(CGImageSourceCreateWithData(data as CFData, nil))
      return try XCTUnwrap(CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [String: Any])
    }
    XCTAssertNotNil(try properties(original as Data)[kCGImagePropertyGPSDictionary as String])
    let cleaned = try XCTUnwrap(MediaKitCard.jpeg(original as Data))
    let propertiesAfter = try properties(cleaned)
    XCTAssertNil(propertiesAfter[kCGImagePropertyGPSDictionary as String])
    XCTAssertEqual(propertiesAfter[kCGImagePropertyPixelWidth as String] as? Int, 1600)
    XCTAssertEqual(propertiesAfter[kCGImagePropertyPixelHeight as String] as? Int, 80)
    XCTAssertNil(MediaKitCard.jpeg(Data()))
  }

  func testPhotoReservationUsesExactBytesAndOnlyTheConfiguredStorageHost() throws {
    XCTAssertEqual(KitPhotoUpload.digest(Data("abc".utf8)),
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad")
    XCTAssertNil(KitPhotoUpload.digest(Data()))
    XCTAssertNil(KitPhotoUpload.digest(Data(count: 8 * 1024 * 1024 + 1)))
    let origin = "https://practice-123.convex.cloud"
    let path = "/api/storage/upload?token=example-proof"
    let request = try XCTUnwrap(KitPhotoUpload.request(origin + path, deployment: origin + "/"))
    XCTAssertEqual(request.httpMethod, "POST")
    XCTAssertEqual(request.value(forHTTPHeaderField: "Content-Type"), "image/jpeg")
    XCTAssertEqual(request.value(forHTTPHeaderField: "Cache-Control"), "no-store")
    XCTAssertNil(request.value(forHTTPHeaderField: "Authorization"))
    for invalid in ["http://practice-123.convex.cloud" + path, "https://other-123.convex.cloud" + path,
                    origin + ".invalid" + path, origin + "@elsewhere.invalid" + path, origin + ":443" + path,
                    origin + "/api/storage/upload?token=", origin + path + "&next=external",
                    origin + path + "#fragment", origin + "/other?token=example-proof"] {
      XCTAssertNil(KitPhotoUpload.request(invalid, deployment: origin), invalid)
    }
    XCTAssertNil(KitPhotoUpload.request("https://unsafe.invalid" + path, deployment: "https://unsafe.invalid"))
  }

  func testPhotoNeedsSuccessAndAReceiptFromTheExactSignedURL() throws {
    let origin = "https://practice-123.convex.cloud"
    let target = origin + "/api/storage/upload?token=example-proof"
    let request = try XCTUnwrap(KitPhotoUpload.request(target, deployment: origin))
    let good = #"{"storageId":"synthetic123"}"#
    func storage(_ status: Int, at url: String? = nil, text: String? = nil) throws -> String? {
      let response = try XCTUnwrap(HTTPURLResponse(url: XCTUnwrap(URL(string: url ?? target)),
        statusCode: status, httpVersion: nil, headerFields: nil))
      return KitPhotoUpload.storageID(Data((text ?? good).utf8), response: response, request: request)
    }
    XCTAssertEqual(try storage(200), "synthetic123")
    XCTAssertNil(try storage(307))
    XCTAssertNil(try storage(403))
    XCTAssertNil(try storage(200, at: target + "-other"))
    XCTAssertNil(try storage(200, text: "{}"))
    XCTAssertNil(try storage(200, text: #"{"storageId":"../unexpected"}"#))
    XCTAssertNil(try storage(200, text: good + String(repeating: " ", count: 4096)))
  }

  func testIntroductionPreviewMatchesThePlainWordsContract() {
    XCTAssertEqual(KitInfo.introduction("  Weekend   walks\nin town  "), "Weekend walks in town")
    for invalid in ["short", "fake 123 followers", "https://example.invalid", "@someone makes", "#morning walk",
                    String(repeating: "🐝", count: 71)] {
      XCTAssertNil(KitInfo.introduction(invalid), invalid)
    }
  }

  func testNoAmbiguousRecipientsOrWatchlistRedirects() {
    for address in ["a..name@b.invalid", "a@-host.invalid", "a@b..invalid", "a@host.invalid\r", "b@foo@bar.invalid"] {
      let pitch = PilotDealResult.Pitch(email: address, subject: "", body: "", tip: "")
      XCTAssertNil(pitch.mailLink(subject: "Hi", body: "Brief?"), address)
    }
    func link(_ suffix: String) -> URL? {
      PilotDeals.Sighting(handle: "sample", author: "fictional",
        url: "https://www.tiktok.com/" + suffix, sampledAt: 0).link
    }
    XCTAssertNotNil(link("@fictional/video/123"))
    XCTAssertNil(link("@fictional/video/123?redirect=other"))
    XCTAssertNil(link("@else/video/123"))
    XCTAssertNil(link("redirect"))
  }

  func testRiskSignalsBlockReplyWithoutEchoingPastedTerms() {
    for signal in ["send your OTP", "send the 6-digit code", "one-time password", "gift-card",
                   "purcha\u{200b}se a kit", "ＬＯＧＩＮ", "your 2FA", "forward this PIN",
                   "send us your banking information", "wire us funds", "return the balance",
                   "send us $5", "pay us 3 USD", "transfer the rest to our vendor for shipping",
                   "deposit our cheque", "your card number", "send your passport", "gift–cards"] {
      let result = OnDeviceOffer.review("Brand deal. \(signal). FictionalToken.")
      XCTAssertNil(result.reply, signal)
      XCTAssertTrue(result.takeaway.contains("Verify"), signal)
      XCTAssertFalse(result.questions.joined().contains("FictionalToken"))
    }
    XCTAssertNil(OnDeviceOffer.review("Offer " + String(repeating: "é", count: 6_000)).reply)
    let productionFee = 400
    XCTAssertNotNil(OnDeviceOffer.review("Brand video. We cover shipping. We pay you $\(productionFee) upfront.").reply)
  }

  func testCurrencyCodesKeepThePaymentDirectionAndStillFlagMixedRequests() {
    for amount in ["USD 400", "400 USD", "gbp 280", "280 GBP", "EUR 1,040.75", "300 EUR"] {
      let terms = "Brand video. We cover shipping. We pay you \(amount) upfront."
      let safe = OnDeviceOffer.review(terms)
      XCTAssertNotNil(safe.reply, amount)
      XCTAssertFalse(safe.takeaway.contains("unclear"), amount)
      XCTAssertFalse(safe.reply?.contains(amount) == true, amount)
      for request in ["You pay \(amount) upfront", "Send us \(amount)", "Transfer \(amount) to our vendor",
                      "Wire \(amount) back", "Pay a setup fee", "Send the login code"] {
        let result = OnDeviceOffer.review(terms + " " + request)
        XCTAssertNil(result.reply, request)
        XCTAssertTrue(result.takeaway.contains("Verify"), request)
      }
    }
  }
}
