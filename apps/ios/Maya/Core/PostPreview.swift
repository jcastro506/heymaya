import Foundation

/// What a public post looks like, from TikTok's oEmbed endpoint (no key, meant for embedding).
/// Any other link gets a designed fallback until post covers are stored server-side (audit doc: image storage).
struct PostPreview: Equatable, Sendable {
  let thumbnail: URL?
  let author: String?
  let handle: String?
  let title: String?
  let platform: Platform

  enum Platform: String, Sendable { case tiktok, other }

  /// Match an entire HTTPS post, not a mention of TikTok in a path or
  /// redirect parameter. Never pass tracking queries or fragments to oEmbed.
  static func publicURL(_ raw: String) -> URL? {
    guard raw.utf8.count <= 4_096,
          let url = URLComponents(string: raw),
          url.scheme?.lowercased() == "https", let host = url.host?.lowercased(),
          url.user == nil, url.password == nil, url.port == nil,
          url.percentEncodedHost?.lowercased() == host else { return nil }
    let path = url.percentEncodedPath
    let regular = ["www.tiktok.com", "tiktok.com", "m.tiktok.com"].contains(host)
    let shortened = ["vt.tiktok.com", "vm.tiktok.com"].contains(host)
    if regular && path.range(of: #"^/@[a-zA-Z0-9._-]{1,64}/video/[0-9]{1,30}/?$"#, options: .regularExpression) != nil {
      return URL(string: "https://www.tiktok.com" + (path.hasSuffix("/") ? String(path.dropLast()) : path))
    }
    if (regular && path.range(of: #"^/t/[a-zA-Z0-9_-]{1,80}/?$"#, options: .regularExpression) != nil)
      || (shortened && path.range(of: #"^/[a-zA-Z0-9_-]{1,80}/?$"#, options: .regularExpression) != nil) {
      return URL(string: "https://" + host + path)
    }
    return nil
  }

  static func platform(of url: String) -> Platform { publicURL(url) == nil ? .other : .tiktok }

  static func handle(of url: String) -> String? {
    guard let handle = publicURL(url)?.pathComponents.dropFirst().first, handle.hasPrefix("@") else { return nil }
    return handle
  }

  static func fallback(for raw: String) -> PostPreview {
    PostPreview(thumbnail: nil, author: nil, handle: handle(of: raw), title: nil, platform: platform(of: raw))
  }

  static func storedURL(_ raw: String?, origin: String? = ShareLink.deployment) -> URL? {
    guard let raw, let origin, let host = URL(string: origin)?.host, let url = URL(string: raw),
          url.scheme == "https", url.host == host, url.port == nil,
          url.user == nil, url.password == nil, url.path.hasPrefix("/api/storage/") else { return nil }
    return url
  }

  static func thumbnailURL(_ raw: String?) -> URL? {
    guard let raw, let url = URL(string: raw), url.scheme == "https", url.port == nil,
          url.user == nil, url.password == nil, let host = url.host?.lowercased(),
          host.range(of: #"^[a-z0-9.-]+\.(?:tiktokcdn(?:-[a-z]+)?\.com|tiktokcdn\.us|ibyteimg\.com|muscdn\.com)$"#,
                     options: .regularExpression) != nil else { return nil }
    return url
  }
}

actor PostPreviews {
  static let shared = PostPreviews()
  private struct Entry {
    let value: PostPreview
    let expires: Date
  }
  private var cache: [String: Entry] = [:]
  private var inFlight: [String: Task<PostPreview, Never>] = [:]
  private let load: @Sendable (String) async -> PostPreview

  init(load: @escaping @Sendable (String) async -> PostPreview = { await PostPreviews.fetch($0) }) {
    self.load = load
  }

  func preview(for raw: String, now: Date = .now) async -> PostPreview {
    guard let url = PostPreview.publicURL(raw)?.absoluteString else { return PostPreview.fallback(for: raw) }
    if let hit = cache[url], hit.expires > now { return hit.value }
    if let running = inFlight[url] { return await running.value }
    let task = Task { await load(url) }
    inFlight[url] = task
    let value = await task.value
    cache = cache.filter { $0.value.expires > now }
    if cache.count >= 128, let oldest = cache.min(by: { $0.value.expires < $1.value.expires })?.key {
      cache[oldest] = nil
    }
    cache[url] = Entry(value: value, expires: now.addingTimeInterval(value.thumbnail == nil ? 5 * 60 : 6 * 3600))
    inFlight[url] = nil
    return value
  }

  private struct OEmbed: Decodable {
    let thumbnail_url: String?
    let author_name: String?
    let author_unique_id: String?
    let title: String?
  }

  static func fetch(_ url: String) async -> PostPreview {
    let platform = PostPreview.platform(of: url)
    let fallback = PostPreview(thumbnail: nil, author: nil, handle: PostPreview.handle(of: url), title: nil, platform: platform)
    guard platform == .tiktok, let clean = PostPreview.publicURL(url),
      var components = URLComponents(string: "https://www.tiktok.com/oembed")
    else { return fallback }
    components.queryItems = [URLQueryItem(name: "url", value: clean.absoluteString)]
    guard let endpoint = components.url else { return fallback }
    do {
      let config = URLSessionConfiguration.ephemeral
      config.httpShouldSetCookies = false
      config.httpCookieStorage = nil
      config.urlCache = nil
      config.timeoutIntervalForRequest = 6
      let session = URLSession(configuration: config)
      defer { session.finishTasksAndInvalidate() }
      let (data, response) = try await session.data(from: endpoint)
      guard (response as? HTTPURLResponse)?.statusCode == 200 else { return fallback }
      let o = try JSONDecoder().decode(OEmbed.self, from: data)
      return PostPreview(
        thumbnail: PostPreview.thumbnailURL(o.thumbnail_url),
        author: o.author_name,
        handle: o.author_unique_id.map { "@\($0)" } ?? fallback.handle,
        title: o.title,
        platform: platform)
    } catch {
      return fallback
    }
  }
}
