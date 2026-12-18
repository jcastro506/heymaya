import Foundation

/// The app opens an editable draft in Messages. The creator always presses Send.
enum MessagesDraft {
  /// Match the backend's encodeURIComponent exactly. Reject extra recipients,
  /// URL parameters, selectors and a body that changed in transit.
  private static let component = CharacterSet(charactersIn:
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_.!~*'()")

  private static func verified(_ link: String?, text: String?, destination: String? = nil) -> URL? {
    guard let link, link.hasPrefix("sms:+"), let text,
          !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
          text.rangeOfCharacter(from: .controlCharacters.subtracting(CharacterSet(charactersIn: "\u{200D}"))) == nil,
          let separator = link.range(of: "&body=") else { return nil }
    let number = String(link[link.index(link.startIndex, offsetBy: 4)..<separator.lowerBound])
    guard number.wholeMatch(of: #/\+[1-9][0-9]{7,14}/#) != nil,
          destination == nil || destination == number,
          let encoded = text.addingPercentEncoding(withAllowedCharacters: component),
          link == "sms:\(number)&body=\(encoded)" else { return nil }
    return URL(string: link, encodingInvalidCharacters: false)
  }

  /// Return to the existing conversation. There is no prewritten text.
  static func conversation(_ line: String?) -> URL? {
    guard let line, line.wholeMatch(of: #/\+[1-9][0-9]{7,14}/#) != nil else { return nil }
    return URL(string: "sms:\(line)", encodingInvalidCharacters: false)
  }

  static func pairing(_ link: String?, kind: String?, number: String?, token: String?) -> URL? {
    guard kind == "imessage", let number, let token else { return nil }
    let text: String
    if token.wholeMatch(of: #/[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}/#) != nil {
      text = "hey Maya! 👋 (code \(token))"
    } else if token.wholeMatch(of: #/[0-9a-f]{16,64}/#) != nil {
      text = "START \(token)"
    } else {
      return nil
    }
    return verified(link, text: text, destination: number)
  }

  static func question(_ link: String?, draft: String?) -> URL? {
    guard let draft, draft.hasPrefix("about ") else { return nil }
    return verified(link, text: draft)
  }
}
