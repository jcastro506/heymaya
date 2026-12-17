import Foundation
import WidgetKit

/// Bound when the sheet opens, before loading attachments. Never use a replacement
/// account's credential for a note written in the old sheet.
struct ShareAttempt {
  enum Result: Equatable {
    case sent(later: Bool)
    case duplicate
    case practice
    case failed(String)
  }

  typealias Send = (URLRequest) async throws -> (Data, URLResponse)
  private let store: ShareStore
  private let deployment: String
  private let id: UUID?
  #if DEBUG
  private let preview: Date?
  #endif

  init(store: ShareStore = .shared, deployment: String? = ShareLink.deployment) {
    self.store = store
    self.deployment = deployment ?? ""
    self.id = store.current(for: deployment ?? "")?.id
    #if DEBUG
    preview = store.preview()
    #endif
  }

  var isPractice: Bool {
    #if DEBUG
      preview != nil
    #else
      false
    #endif
  }

  var isCurrent: Bool {
    #if DEBUG
    if let preview { return store.preview() == preview }
    #endif
    return id != nil && store.current(for: deployment)?.id == id
  }

  func send(url: String, note: String,
            perform: Send = { try await ShareNetwork.session.data(for: $0) },
            reload: () -> Void = { WidgetCenter.shared.reloadAllTimelines() }) async -> Result {
    let disconnected = Result.failed(ShareLink.reconnect)
    guard !Task.isCancelled, isCurrent else { return disconnected }
    guard ShareLink.postLink(in: [url])?.url == url else { return .failed(ShareLink.notAPost) }
    guard note.trimmingCharacters(in: .whitespacesAndNewlines).unicodeScalars.count <= 280 else {
      return .failed("Keep your note to 280 characters.")
    }
    #if DEBUG
    if isPractice {
      store.setPreview(false)
      return .practice
    }
    #endif
    guard let grant = store.current(for: deployment), grant.id == id,
          let request = ShareNetwork.request(.send(url: url, note: note), grant: grant, deployment: deployment)
    else { return disconnected }
    let uncertain = Result.failed("Couldn't confirm delivery. Check Messages before trying again.")
    let response = try? await perform(request)
    guard !Task.isCancelled, isCurrent else { return disconnected }
    guard let (body, raw) = response, let http = raw as? HTTPURLResponse else { return uncertain }
    switch http.statusCode {
    case 401:
      store.reject(grant)
      reload()
      return disconnected
    case 400: return .failed(ShareLink.notAPost)
    case 403: return .failed("Texts are off. Resume in Messages before sharing a post.")
    case 409: return .failed("Connect Messages in Maya, then share again.")
    case 429: return .failed("That's 25 shares in the last day. Try again later.")
    case 200:
      struct Reply: Decodable { let ok: Bool; let later: Bool?; let duplicate: Bool? }
      guard let reply = try? JSONDecoder().decode(Reply.self, from: body), reply.ok else { return uncertain }
      return reply.duplicate == true ? .duplicate : .sent(later: reply.later ?? false)
    default: return uncertain
    }
  }
}
