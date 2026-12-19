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

  /// Only the live request opts into the newer set of reviewed pages.
  static func networkOperation(_ op: String) -> String {
    switch op {
    case "check": return "checkV2"
    case "weekly": return "weeklyV2"
    default: return op
    }
  }

  /// A bookmark changes a card's state, but a new source check or route
  /// invalidates the contact and page shown in an open sheet.
  func stillCurrent(_ original: Match) -> Bool {
    original.valid && cards.contains {
      $0.valid && $0.key == original.key && $0.source == original.source &&
        $0.route == original.route && $0.checkedAt == original.checkedAt &&
        $0.expiresAt == original.expiresAt
    }
  }

  func checking(at now: Date) -> Bool {
    guard let pendingUntil else { return false }
    return now.timeIntervalSince1970 * 1_000 < pendingUntil
  }

  /// A request can outlive its worker. Its previous completion, if any,
  /// belongs to a different check until the server clears pendingUntil.
  func interrupted(at now: Date) -> Bool {
    enabled && !checking(at: now) && (pendingUntil != nil || completedAt == nil)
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
    // The beta launches only the public pages reviewed for this app version.
    // iosOfficialPages.test.ts checks this list against the Convex catalog.
    static let reviewedPages: [String: String] = [
      "recime": "https://www.recime.app/ambassador-program",
      "coody": "https://coody.us/pages/collaboration",
      "nudi": "https://nudicoffee.com/pages/partnerships",
      "thryfty": "https://www.thryftydetroit.com/pages/collab-with-us",
      "suncore": "https://www.suncorefoods.com/pages/collaborations",
      "kgn": "https://kgnonlineshop.com/pages/collab-with-kgn",
      "collective": "https://soona.co/collective",
      "tribe": "https://www.12thtribe.com/pages/12th-tribe-community",
      "ulta": "https://www.ulta.com/company/affiliate",
      "therabody": "https://www.therabody.com/pages/affiliates",
      "govee": "https://us.govee.com/pages/content-creator",
      "razer": "https://www.razer.com/creator-program",
      "soona": "https://support.soona.co/welcome-to-soona-ugc-creator-guide",
      "twirl": "https://www.usetwirl.com/for-creators",
      "wobo": "https://www.wobo.ai/creators/",
      "cogni": "https://cogni.cards/creators",
      "flipify": "https://www.flipifyapp.com/creator-program",
      "tuxedo": "https://tuxedoaction.com/pages/tuxedo-action-creator-program",
      "campspot": "https://www.campspot.com/about/campspot-creators",
      "pepper": "https://partner.peppertheapp.com/",
      "varlo": "https://www.varlo.com/pages/creators",
      "corsair": "https://www.corsair.com/us/en/s/creator-program",
      "inkey": "https://www.theinkeylist.com/pages/the-inkey-collective",
      "nolan": "https://nolaninterior.com/pages/influencer-affiliate",
    ]

    static let reviewedContacts: [String: String] = [
      "coody": "collaboration@coody.us",
      "nudi": "contact@nudicoffee.com",
      "thryfty": "collabs@thryftydetroit.com",
      "suncore": "connect@suncorefoods.com",
      "kgn": "contact@kgnonlineshop.com",
    ]

    var hasReviewedPage: Bool { officialPage(Self.reviewedPages[key]) != nil }

    func officialPage(_ raw: String?) -> URL? {
      guard let raw, raw == Self.reviewedPages[key],
            route == (Self.reviewedContacts[key] == nil ? "application" : "inquiry"),
            let parts = URLComponents(string: raw, encodingInvalidCharacters: false),
            parts.scheme == "https", parts.user == nil, parts.password == nil, parts.port == nil,
            parts.query == nil, parts.fragment == nil, let host = parts.host, PilotDeals.validHost(host),
            source == (host.hasPrefix("www.") ? String(host.dropFirst(4)) : host) else { return nil }
      // URL.path drops a terminal slash. Preserve the reviewed path byte for
      // byte and reject escapes, empty interior segments and dot segments.
      let path = parts.percentEncodedPath
      guard raw == "https://" + host + path,
            path.range(of: #"^/(?:[A-Za-z0-9_-]+/)*[A-Za-z0-9_-]*\z"#, options: .regularExpression) != nil,
            let page = parts.url, page.absoluteString == raw else { return nil }
      return page
    }

    /// Validate the exact published mailbox before review, copy or handoff.
    func accepts(_ pitch: PilotDealResult.Pitch, at date: Date) -> Bool {
      guard inquiry, live(at: date), pitch.validAddress else { return false }
      #if DEBUG
      // The isolated practice reducer uses a reserved, non-deliverable address.
      if key == "pine" && source == "pine.example.invalid" {
        return pitch.email == "team@pine.example.invalid"
      }
      #endif
      return hasReviewedPage && Self.reviewedContacts[key] == pitch.email.lowercased()
    }
  }
  static func validHost(_ host: String) -> Bool {
    guard host.utf8.count <= 253,
      host.range(of: #"^[A-Za-z0-9.-]+\.[A-Za-z]{2,}$"#, options: .regularExpression) != nil else { return false }
    return host.split(separator: ".", omittingEmptySubsequences: false).allSatisfy {
      !$0.isEmpty && $0.count <= 63 && $0.first != "-" && $0.last != "-"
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
      case "draft": "Pitch preview"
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
      let prefix = "https://www.tiktok.com/@\(author.lowercased())/video/"
      guard author.range(of: #"^[A-Za-z0-9._]{2,24}$"#, options: .regularExpression) != nil,
        url.hasPrefix(prefix), String(url.dropFirst(prefix.count)).range(of: #"^[0-9]{1,24}\z"#,
          options: .regularExpression) != nil else { return nil }
      return URL(string: url)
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

  func sourceLink(match: PilotDeals.Match, revision expected: Double, at now: Date, preview: Bool) -> URL? {
    guard !preview, ok, revision == expected + 1, match.live(at: now) else { return nil }
    return match.officialPage(url)
  }

  /// A tap requests one recheck from the server. The editor's text stays
  /// local, and expiry is checked again *after* that request has finished.
  func handoffLink(match: PilotDeals.Match, original: Pitch, revision expected: Double,
                   subject: String, body: String, at now: Date, preview: Bool) -> URL? {
    guard !preview, ok, revision == expected + 1, draft?.email == original.email,
      match.accepts(original, at: now) else { return nil }
    return original.mailLink(subject: subject, body: body)
  }

  struct Pitch: Decodable, Equatable {
    let email, subject, body, tip: String

    var validAddress: Bool {
      guard email.utf8.count <= 254,
        email.rangeOfCharacter(from: .whitespacesAndNewlines.union(.controlCharacters)) == nil else { return false }
      let parts = email.split(separator: "@", omittingEmptySubsequences: false)
      guard parts.count == 2, parts[0].utf8.count <= 64,
        parts[0].range(of: #"^[A-Za-z0-9_+-]+(?:\.[A-Za-z0-9_+-]+)*$"#, options: .regularExpression) != nil
        else { return false }
      return PilotDeals.validHost(String(parts[1]))
    }

    /// Use the iOS default mail app, including Gmail. An untrusted subject
    /// cannot add a header and a body cannot create another query field.
    /// Edits never go to a webmail URL, analytics or the Maya backend.
    func mailLink(subject: String, body: String) -> URL? {
      guard validAddress, body.utf8.count <= 2_000, subject.utf8.count <= 2_000,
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
      return Self(takeaway: "Try a shorter excerpt with just the terms. This text is too long to check.", questions: [], reply: nil)
    }
    let normalized = input.precomposedStringWithCompatibilityMapping.lowercased()
      .replacingOccurrences(of: #"\p{Cf}"#, with: "", options: .regularExpression)
      .replacingOccurrences(of: #"\p{Pd}"#, with: "-", options: .regularExpression)
      .replacingOccurrences(of: #"\s+"#, with: " ", options: .regularExpression)
    // Ignore only the brand's explicit payment phrase when checking for
    // requests for money. Any surrounding instructions still need screening.
    let money = #"(?:(?:[$€£]|usd|gbp|eur)\s*\d[\d,.]{0,17}|\d[\d,.]{0,17}\s*(?:usd|gbp|eur))"#
    let text = normalized
      .replacingOccurrences(of: #"\b(they|brand|we)(['’]ll| will)? (pay|cover) (the )?(shipping|postage)\b"#,
                            with: "", options: .regularExpression)
      .replacingOccurrences(of: #"\b(we|brand|they)(['’]ll| will)? pay (you )?(\#(money)|\d+%) (up ?front|first)\b"#,
                            with: " ", options: .regularExpression)
    func has(_ expression: String) -> Bool { text.range(of: expression, options: .regularExpression) != nil }
    if has(#"\b(gift[ -]?cards?|crypto|wire (transfer|money|us|funds)|bank(ing)? (account|details|info(rmation)?|credentials)|card (number|details)|routing number|iban|social security|ssn|password|log[ -]?in|passcode|otp|[2m]fa|verification[ -]?code|one[ -]?time[ -]?(code|pin|password)|(cash|deposit) (a|this|the|your|our) (check|cheque)|overpaid|overpayment|return (the )?(difference|balance)|pay to join)\b"#)
      || has(#"\b(send|share|forward|enter|read|tell|give|confirm|verify)\b.{0,30}\b(code|pin|security number|banking|card number|id|passport)\b"#)
      || has(#"\b(send|pay|transfer|wire)\b.{0,32}\b(us|me|back|our vendor|the vendor)\s+(the |a )?(\#(money)|money|balance|funds|difference|rest)\b"#)
      || has(#"\b(send|pay|transfer|wire)\s+(?:the |a )?\#(money)\s+(?:back|to (?:us|me|our vendor|the vendor))\b"#)
      || has(#"\b(pay|venmo|zelle|cash app|transfer|send)\b.{0,35}\b(refundable|shipping|deposit|insurance|training|registration|starter kit|to apply|to (get|receive) paid)\b"#)
      || has(#"\b(pay|send|buy|purchase|cover|deposit|paying)\b.{0,38}\b(postage|shipping|kit|first|up ?front|fees?|deposit|products?)\b"#)
      || has(#"\b(shipping|up ?front|activation|registration|application) fees?\b"#) {
      return Self(takeaway: "Verify the sender before replying.",
        questions: [
          "Find the brand’s site yourself and ask its public team about the offer.",
          "Don’t use links in the message, pay a fee or share a password, code or bank details."
        ], reply: nil)
    }
    guard has(#"\b(brands?|sponsor\w*|tiktoks?|collab\w*|partnership\w*|deliverables?|reels?|videos?|exclusiv\w*|usage|campaigns?|paid ads|compensation|licensing|ugc|ambassador)\b"#) else {
      return Self(takeaway: "Include what they want you to make and what they’re offering in return.", questions: [], reply: nil)
    }

    let hasMoney = normalized.range(of: money, options: .regularExpression) != nil || has(#"\b(cash fee|flat fee)\b"#)
    // Unlimited revisions are a scope question. Only unlimited rights
    // or reuse should trigger an end-date request, just as in Messages.
    let indefinite = has(#"\b(perpetu\w*|buyout|forever|infinite|all rights|unlimited (re[- ]?use|usage|(ad |advertising )?rights))\b"#)
    let usage = indefinite || has(#"\b(ad rights|paid ads|whitelisting|spark ads|paid usage)\b"#)
    let exclusive = has(#"\bexclusiv\w*"#)
    let takeaway = usage ? "Ask where the video can run and when that permission ends."
      : exclusive ? "Find out which other work this could rule out."
      : !hasMoney ? "The cash fee is unclear. Check whether you’ll be paid even without a sale."
      : "Get the full scope in writing before agreeing to a fee."
    var questions = [
      "How many versions and revisions are due, and when?",
      "What’s the production fee and payment date?",
      "Where can the brand reuse the video? Does that include paid ads?"
    ]
    if exclusive { questions.append("Which competitors would be off limits, for how long and for what fee?") }
    let rights = indefinite
      ? " Could we set an end date for reuse and a separate fee for any paid ads?"
      : " I’d also like to understand the usage period and whether you plan to run paid ads."
    let reply = "Thanks for reaching out. Before I commit, could you confirm the deliverables, revisions, deadlines, fee and payment date?" + rights
      + (exclusive ? " Could you spell out the categories, length and budget for exclusivity?" : "")
    return Self(takeaway: takeaway, questions: questions, reply: reply)
  }
}
