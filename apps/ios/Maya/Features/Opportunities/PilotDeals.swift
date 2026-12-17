import Foundation

/// Private selection and outcomes for the pilot. No inbox or OAuth state.
struct PilotDeals: Decodable, Equatable {
  let owner: String
  let revision: Double
  let cadence, topic, studio: String
  let topics: [Topic]
  let feesOnly, feesLocked, canSchedule, enabled, paused: Bool
  let dueAt, pendingUntil, completedAt: Double?
  let unavailable: Double
  let footer: String?
  let cards: [Match]
  let history: [History]
  let sightings: [Sighting]

  var weekly: Bool { cadence == "weekly" }
  func checking(at now: Date) -> Bool {
    guard let pendingUntil else { return false }
    return now.timeIntervalSince1970 * 1_000 < pendingUntil
  }

  struct Topic: Decodable, Equatable, Identifiable {
    let key, title: String
    var id: String { key }
  }
  struct Match: Decodable, Equatable, Identifiable {
    let key, brand, route, kind, state: String
    let saved: Bool
    let fit, verified, missing, next, source: String
    let checkedAt, expiresAt: Double
    let valid: Bool
    var id: String { key }
    var inquiry: Bool { route == "inquiry" }
    var reportLabel: String { inquiry ? "I sent it" : "I applied" }
    var checked: Date { Date(timeIntervalSince1970: checkedAt / 1_000) }
    func live(at now: Date) -> Bool {
      let ms = now.timeIntervalSince1970 * 1_000
      return valid && checkedAt <= ms && ms < expiresAt
    }
    func officialPage(_ raw: String?) -> URL? {
      guard let raw, let url = URL(string: raw), url.scheme == "https",
        url.host == source || url.host == "www." + source,
        url.user == nil, url.password == nil, url.port == nil else { return nil }
      return url
    }
  }
  struct History: Decodable, Equatable, Identifiable {
    let key, brand, kind, route, state: String
    let saved, reported: Bool
    let sentAt, repliedAt: Double?
    var id: String { key }
    var label: String {
      switch state {
      case "hidden": "Hidden"
      case "passed": "Passed"
      case "replied": "They replied"
      case "sent": route == "inquiry" ? "You sent it" : "You applied"
      case "booked": "Booked"
      case "declined": "Declined"
      case "noReply": "No reply"
      case "draft": "Draft ready"
      case "handoff": "Email handoff requested"
      case "opened": "Page requested"
      default: "Saved"
      }
    }
    var restorable: Bool { state == "passed" || state == "hidden" }
  }
  struct Sighting: Decodable, Equatable, Identifiable {
    let handle, author, url: String
    let sampledAt: Double
    var id: String { url }
    var link: URL? {
      guard let page = URL(string: url), page.scheme == "https", page.host == "www.tiktok.com",
        page.user == nil, page.password == nil, page.port == nil else { return nil }
      return page
    }
  }
}

struct PilotDealResult: Decodable, Equatable {
  let ok: Bool
  let body: String
  let revision: Double?
  let url: String?
  let draft: Pitch?
  static func issue(_ text: String) -> Self {
    Self(ok: false, body: text, revision: nil, url: nil, draft: nil)
  }

  struct Pitch: Decodable, Equatable {
    let email, subject, body, tip: String

    /// Use the iOS default mail app, including Gmail. An untrusted subject
    /// cannot add a header and a body cannot create another query field.
    /// Edits never go to a webmail URL, analytics or the Maya backend.
    func mailLink(subject: String, body: String) -> URL? {
      let address = #"^[A-Za-z0-9_+.-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$"#
      guard email.utf8.count <= 254, email.range(of: address, options: .regularExpression) != nil,
        email.rangeOfCharacter(from: .whitespacesAndNewlines) == nil,
        subject.rangeOfCharacter(from: .newlines.union(.controlCharacters)) == nil,
        !subject.trimmingCharacters(in: .whitespaces).isEmpty,
        !body.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return nil }
      let safe = CharacterSet(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~")
      guard let title = subject.addingPercentEncoding(withAllowedCharacters: safe),
        let message = body.addingPercentEncoding(withAllowedCharacters: safe) else { return nil }
      let raw = "mailto:\(email)?subject=\(title)&body=\(message)"
      guard raw.utf8.count <= 2_000 else { return nil }
      return URL(string: raw)
    }
  }
}

/// A private first look at an inbound offer. No network dependency and no
/// arbitrary text, URLs, dollar amounts or contacts flow into the response.
struct OnDeviceOffer: Equatable {
  let takeaway: String
  let questions: [String]
  let reply: String?

  static func review(_ input: String) -> Self {
    if input.utf8.count > 12_000 {
      return Self(takeaway: "Try a shorter excerpt with just the terms. I haven’t checked the full message.", questions: [], reply: nil)
    }
    let text = input.lowercased()
      .replacingOccurrences(of: #"\s+"#, with: " ", options: .regularExpression)
      .replacingOccurrences(of: #"\b(they|brand|we)(['’]ll| will)? (pay|cover) (the )?(shipping|postage)\b"#,
                            with: "", options: .regularExpression)
    func has(_ expression: String) -> Bool { text.range(of: expression, options: .regularExpression) != nil }
    if has(#"\b(gift cards?|crypto|wire transfer|bank (account|details)|routing number|social security|ssn|password|login|passcode|verification code|one.time code|deposit (a|this|the) check|overpayment|return the (difference|balance)|pay to join)\b"#)
      || has(#"\b(pay|send|buy|cover|deposit|paying)\b.{0,38}\b(postage|shipping|kit|first|up ?front|fees?|deposit|products?)\b"#)
      || has(#"\b(shipping|up ?front|activation|registration|application) fees?\b"#) {
      return Self(takeaway: "Verify the sender before replying.",
        questions: [
          "Find the brand’s site yourself and ask its public team about the offer.",
          "Don’t use links in the message, pay a fee or share a password, code or bank details."
        ], reply: nil)
    }
    guard has(#"\b(brands?|sponsor\w*|tiktoks?|collab\w*|partnership\w*|deliverables?|reels?|videos?|exclusiv\w*|usage|campaigns?|paid ads|compensation|licensing|ugc|ambassador)\b"#) else {
      return Self(takeaway: "I need a bit more of the offer to help. Include what they want you to make and what they’re offering.", questions: [], reply: nil)
    }

    let hasMoney = has(#"[$€£]\s*\d|\b(cash fee|flat fee|usd)\b"#)
    let usage = has(#"\b(perpetu\w*|buyout|forever|unlimited|all rights|ad rights|paid ads|whitelisting|spark ads|paid usage)\b"#)
    let exclusive = has(#"\bexclusiv\w*"#)
    let takeaway = usage ? "Ask where the video can run and when that permission ends."
      : exclusive ? "Find out which other work this could rule out."
      : !hasMoney ? "I don’t see a clear cash fee. Check whether you’ll be paid even without a sale."
      : "Get the full scope in writing before agreeing to a fee."
    var questions = [
      "How many versions and revisions are due, and when?",
      "What’s the production fee and payment date?",
      "Where can the brand reuse the video? Does that include paid ads?"
    ]
    if exclusive { questions.append("Which competitors would be off limits, for how long and for what fee?") }
    let reply = "Thanks for reaching out. Before I commit, could you confirm the deliverables, revisions, deadlines, fee and payment date? I’d also like to understand the usage period and whether you plan to run paid ads."
      + (exclusive ? " Could you spell out the categories, length and budget for exclusivity?" : "")
    return Self(takeaway: takeaway, questions: questions, reply: reply)
  }
}
