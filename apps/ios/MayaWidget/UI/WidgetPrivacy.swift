import Foundation
import WidgetKit

/// Small widgets also appear on the Lock Screen in StandBy. Those and all accessory
/// families are shortcuts, including their accessibility labels and deep links.
enum WidgetPrivacy {
  static func personalized(_ family: WidgetFamily) -> Bool {
    family == .systemMedium || family == .systemLarge
  }

  static func neutral(at date: Date = .now) -> MayaEntry {
    MayaEntry(date: date, data: nil, state: .signedOut)
  }

  /// Recheck after network and image awaits, and again when WidgetKit asks to render.
  static func visible(_ entry: MayaEntry, family: WidgetFamily, store: ShareStore = .shared,
                      deployment: String? = ShareLink.deployment, now: Date = .now) -> MayaEntry {
    guard personalized(family) else { return neutral(at: now) }
    if entry.sample || entry.state != .ready { return entry }
    guard let id = entry.grantID, let until = entry.validUntil, until > now,
          let deployment, store.current(for: deployment, now: now)?.id == id else { return neutral(at: now) }
    return entry
  }

  static func timeline(_ entry: MayaEntry) -> [MayaEntry] {
    guard let until = entry.validUntil else { return [entry] }
    return [entry, neutral(at: until)]
  }

  static func cover(_ raw: String?, deployment: String) -> String? {
    guard let raw, let url = URL(string: raw), let origin = URL(string: deployment),
          url.scheme == "https", url.host == origin.host, url.port == nil,
          url.user == nil, url.password == nil, url.path.hasPrefix("/api/storage/") else { return nil }
    return raw
  }
}

extension WidgetData {
  /// Signed storage URLs and query strings are for the loader only.
  var timelineData: WidgetData {
    WidgetData(nextBlock: nextBlock, blocks: blocks,
               bestIdea: bestIdea.map { Idea(id: $0.id, hook: $0.hook, cover: nil, coverPlatform: $0.coverPlatform, fitWhy: $0.fitWhy, isNew: $0.isNew) },
               lastPosts: lastPosts.map { Post(id: $0.id, platform: $0.platform, createTime: $0.createTime, views: $0.views, multiple: $0.multiple, settled: $0.settled, cover: nil) },
               newIdeas: newIdeas, asOf: asOf)
  }
}

struct WidgetLoader {
  typealias Image = @Sendable (String?, Int) async -> Data?

  let store: ShareStore
  let deployment: String?
  let perform: ShareAttempt.Send
  let image: Image
  let reload: () -> Void

  init(store: ShareStore = .shared, deployment: String? = ShareLink.deployment,
       perform: @escaping ShareAttempt.Send = { try await ShareNetwork.session.data(for: $0) },
       image: @escaping Image = { await WidgetImages.fetch($0, maxPixel: $1) },
       reload: @escaping () -> Void = { WidgetCenter.shared.reloadAllTimelines() }) {
    self.store = store
    self.deployment = deployment
    self.perform = perform
    self.image = image
    self.reload = reload
  }

  func entry(for family: WidgetFamily) async -> MayaEntry {
    guard WidgetPrivacy.personalized(family), !Task.isCancelled,
          let deployment, let grant = store.current(for: deployment),
          let request = ShareNetwork.request(.widget, grant: grant, deployment: deployment)
    else { return WidgetPrivacy.neutral() }
    let result = try? await perform(request)
    guard !Task.isCancelled, store.current(for: deployment)?.id == grant.id else { return WidgetPrivacy.neutral() }
    if let (_, response) = result, (response as? HTTPURLResponse)?.statusCode == 401 {
      store.reject(grant)
      reload()
      return WidgetPrivacy.neutral()
    }
    struct Reply: Decodable { let ok: Bool }
    guard let (body, response) = result, (response as? HTTPURLResponse)?.statusCode == 200,
          (try? JSONDecoder().decode(Reply.self, from: body).ok) == true,
          let data = try? JSONDecoder().decode(WidgetData.self, from: body)
    else { return MayaEntry(date: .now, data: nil, state: .unreachable) }

    let now = Date.now
    var entry = MayaEntry(date: now, data: data.timelineData, state: .ready,
                          grantID: grant.id, validUntil: min(grant.expiresAt, now.addingTimeInterval(35 * 60)))
    let ideaCover = WidgetPrivacy.cover(data.bestIdea?.cover, deployment: deployment)
    if family == .systemMedium {
      if let ideaCover { entry.ideaCover = await image(ideaCover, 480) }
    } else {
      let fetch = image
      await withTaskGroup(of: (String?, Data?).self) { group in
        if let ideaCover { group.addTask { (nil, await fetch(ideaCover, 320)) } }
        for post in data.lastPosts.prefix(3) {
          guard let cover = WidgetPrivacy.cover(post.cover, deployment: deployment) else { continue }
          group.addTask { (post.id, await fetch(cover, 300)) }
        }
        for await (id, bytes) in group {
          if let id { entry.postCovers[id] = bytes } else { entry.ideaCover = bytes }
        }
      }
    }
    guard !Task.isCancelled else { return WidgetPrivacy.neutral() }
    return WidgetPrivacy.visible(entry, family: family, store: store, deployment: deployment)
  }
}
