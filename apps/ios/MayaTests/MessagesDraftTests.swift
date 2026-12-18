import XCTest
@testable import Maya

final class MessagesDraftTests: XCTestCase {
  private let number = "+12025550121"
  private let pair = "sms:+12025550121&body=hey%20Maya!%20%F0%9F%91%8B%20(code%20K7P29X)"
  private let link = "sms:+12025550121&body=about%20my%20%22salt%20%26%20lime%22%3A%20%F0%9F%8D%8B"
  private let text = "about my \"salt & lime\": 🍋"

  func testBackToMessagesUsesOneRecipientWithoutAnyBodyOrCode() {
    XCTAssertEqual(MessagesDraft.conversation(number)?.absoluteString, "sms:\(number)")
    XCTAssertNil(MessagesDraft.conversation(nil))
    for bad in ["", "sms:\(number)", "\(number)&body=hi", "\(number),\(number)",
                "\(number);123", "\(number)%20", " \(number)", "\(number)\n",
                "+0123456789", "+1234567", "+1234567890123456", "+١٢٣٤٥٦٧٨٩"] {
      XCTAssertNil(MessagesDraft.conversation(bad))
    }
  }

  func testOneExactPairingMatchesServerCodeAndLine() {
    XCTAssertEqual(MessagesDraft.pairing(pair, kind: "imessage", number: number, token: "K7P29X")?.absoluteString, pair)
    let old = "0123456789abcdef0123456789abcdef"
    let oldLink = "sms:\(number)&body=START%20\(old)"
    XCTAssertEqual(MessagesDraft.pairing(oldLink, kind: "imessage", number: number, token: old)?.absoluteString, oldLink)
    XCTAssertNil(MessagesDraft.pairing(pair, kind: "telegram", number: number, token: "K7P29X"))
    XCTAssertNil(MessagesDraft.pairing(pair, kind: "imessage", number: "+12025550123", token: "K7P29X"))
    XCTAssertNil(MessagesDraft.pairing(pair, kind: "imessage", number: number, token: "K7P29Y"))
    XCTAssertNil(MessagesDraft.pairing(pair, kind: "imessage", number: number, token: nil))
    XCTAssertNil(MessagesDraft.pairing(pair + "%20STOP", kind: "imessage", number: number, token: "K7P29X"))
  }

  func testDraftOpensOnlyOneRecipientAndExactlyTheIntendedText() {
    XCTAssertEqual(MessagesDraft.question(link, draft: text)?.absoluteString, link)
    for destination in ["", "+0123456789", "+1234567", "+1234567890123456", "911",
                        "%2B12025550121", "\(number),+12025550122", "\(number);+12025550122",
                        "//\(number)", "\(number)&body=hello", "\(number)?cc=123", "+1\n5551234"] {
      let value = link.replacingOccurrences(of: number, with: destination)
      XCTAssertNil(MessagesDraft.question(value, draft: text))
    }
    for value in ["https://t.me/test", "tel:+12025550121", link + "&body=STOP", link + "#more", link + "%", link + "\n"] {
      XCTAssertNil(MessagesDraft.question(value, draft: text))
    }
    XCTAssertNil(MessagesDraft.question(link, draft: text + "x"))
    XCTAssertNil(MessagesDraft.question("sms:\(number)&body=about%20a%0Ab", draft: "about a\nb"))
    XCTAssertNil(MessagesDraft.question("sms:\(number)&body=STOP", draft: "STOP"))
    XCTAssertNil(MessagesDraft.question(nil, draft: nil))
  }
}
