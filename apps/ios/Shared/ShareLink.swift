import Foundation

/// The only destinations a share credential can reach. Build configuration must identify
/// an HTTPS Convex deployment. Never derive a destination from the shared text or a reply.
enum ShareLink {
  static let appGroup = "group.ai.heymaya.maya"

  static func shareEndpoint(convexURL: String) -> URL? { endpoint(convexURL: convexURL, path: "/share") }
  static func widgetEndpoint(convexURL: String) -> URL? { endpoint(convexURL: convexURL, path: "/widget") }

  private static func endpoint(convexURL: String, path: String) -> URL? {
    guard convexURL.range(of: #"^https://[a-z0-9][a-z0-9-]*\.convex\.cloud/?\z"#, options: .regularExpression) != nil,
          let host = URL(string: convexURL)?.host else { return nil }
    return URL(string: "https://" + host.dropLast(".cloud".count) + ".site" + path)
  }

  static var deployment: String? { Bundle.main.object(forInfoDictionaryKey: "MayaConvexURL") as? String }

  /// Extract a post from a TikTok share caption. Leave tracking and fragments behind.
  /// Supported hosts and paths mirror shareTarget in convex/share.ts.
  static func postLink(in texts: [String]) -> (url: String, platform: String)? {
    let pattern = #"(?<![\w=:/])https?://(?:(?:www\.|m\.)?tiktok\.com/(?:@[a-z0-9_.-]+/video/[0-9]+|t/[a-z0-9_-]+)|(?:vm|vt)\.tiktok\.com/[a-z0-9_-]+)/?(?=[?#\s"'<>),!]|[.](?:\s|$)|$)"#
    for text in texts {
      if let range = text.range(of: pattern, options: [.regularExpression, .caseInsensitive]) {
        return (String(text[range]), "TikTok")
      }
    }
    return nil
  }

  static let notAPost = "Maya reads TikTok posts. This doesn't look like one."
  static let reconnect = "Open Maya to check your account, then share again."
}

/// An ephemeral, redirect-free connection shared only by the two extensions and logout.
/// No credentials, cookies, responses or cover images are persisted by the session.
enum ShareNetwork {
  private final class NoRedirects: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
      completionHandler(nil)
    }
  }

  static func configuration() -> URLSessionConfiguration {
    let config = URLSessionConfiguration.ephemeral
    config.urlCache = nil
    config.httpCookieStorage = nil
    config.httpShouldSetCookies = false
    config.urlCredentialStorage = nil
    config.requestCachePolicy = .reloadIgnoringLocalAndRemoteCacheData
    config.timeoutIntervalForResource = 20
    return config
  }

  static let session = URLSession(configuration: configuration(), delegate: NoRedirects(), delegateQueue: nil)

  enum Operation {
    case widget
    case send(url: String, note: String)
    case revoke
  }

  static func request(_ operation: Operation, grant: ShareGrant, deployment: String) -> URLRequest? {
    guard grant.deployment == deployment, grant.isWellFormed else { return nil }
    let endpoint: URL?
    let body: [String: String]?
    switch operation {
    case .widget:
      endpoint = ShareLink.widgetEndpoint(convexURL: deployment)
      body = nil
    case let .send(url, note):
      let trimmed = note.trimmingCharacters(in: .whitespacesAndNewlines)
      guard trimmed.unicodeScalars.count <= 280, ShareLink.postLink(in: [url])?.url == url else { return nil }
      endpoint = ShareLink.shareEndpoint(convexURL: deployment)
      body = ["url": url, "note": trimmed, "app": "TikTok"]
    case .revoke:
      endpoint = ShareLink.shareEndpoint(convexURL: deployment)
      body = ["action": "revoke"]
    }
    guard let endpoint else { return nil }
    var req = URLRequest(url: endpoint, cachePolicy: .reloadIgnoringLocalAndRemoteCacheData, timeoutInterval: 15)
    req.setValue("Bearer \(grant.token)", forHTTPHeaderField: "Authorization")
    req.setValue("no-store", forHTTPHeaderField: "Cache-Control")
    if let body {
      req.httpMethod = "POST"
      req.setValue("application/json", forHTTPHeaderField: "Content-Type")
      req.httpBody = try? JSONEncoder().encode(body)
    }
    return req
  }
}
