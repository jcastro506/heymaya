import CryptoKit
import Foundation
import Security

/// The extensions never receive the Clerk session, subject, phone or creator ID.
struct ShareSession: Codable, Equatable, Sendable {
  let owner: String
  let binding: String

  static func owner(for subject: String) -> String { digest("maya.owner.v1\n" + subject) }

  private static func digest(_ value: String) -> String {
    SHA256.hash(data: Data(value.utf8)).map { String(format: "%02x", $0) }.joined()
  }

  init(subject: String, sessionID: String) {
    owner = Self.owner(for: subject)
    binding = Self.digest("maya.session.v1\n" + owner + "\n" + sessionID)
  }
}

struct ShareGrant: Codable, Equatable, Sendable, CustomStringConvertible {
  let id: UUID
  let session: ShareSession
  let deployment: String
  let token: String
  let expiresAt: Date

  var description: String { "<Private share grant>" }

  var isWellFormed: Bool {
    guard ShareLink.shareEndpoint(convexURL: deployment) != nil else { return false }
    return [token, session.owner, session.binding].allSatisfy { value in
      value.utf8.count == 64 && value.utf8.allSatisfy { (48...57).contains($0) || (97...102).contains($0) }
    }
  }

  func valid(for deployment: String, now: Date = .now) -> Bool {
    self.deployment == deployment && isWellFormed && expiresAt > now
      && expiresAt.timeIntervalSince(now) <= 73 * 3600 // server TTL plus clock skew
  }
}

/// Kept injectable so simulator tests never read or mutate anyone's keychain.
protocol ShareItems {
  func read(_ id: UUID) -> Data?
  func write(_ data: Data, id: UUID) -> Bool
  func delete(_ id: UUID)
}

struct DeviceShareItems: ShareItems {
  // The App Group already belongs to all three targets. Use it as the explicit
  // keychain access group. Never fall back to an app-private default group or plist.
  func query(_ id: UUID) -> [String: Any] {
    [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: "ai.heymaya.maya.sharing.v2",
      kSecAttrAccessGroup as String: ShareLink.appGroup,
      kSecAttrAccount as String: id.uuidString,
      kSecAttrSynchronizable as String: false,
    ]
  }

  func read(_ id: UUID) -> Data? {
    var attributes = query(id)
    attributes[kSecMatchLimit as String] = kSecMatchLimitOne
    attributes[kSecReturnData as String] = true
    var result: CFTypeRef?
    guard SecItemCopyMatching(attributes as CFDictionary, &result) == errSecSuccess else { return nil }
    return result as? Data
  }

  func write(_ data: Data, id: UUID) -> Bool {
    var attributes = query(id)
    attributes[kSecValueData as String] = data
    attributes[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
    return SecItemAdd(attributes as CFDictionary, nil) == errSecSuccess
  }

  func delete(_ id: UUID) { SecItemDelete(query(id) as CFDictionary) }
}

/// Only the app changes the active marker. A 401 from another process can delete only
/// the specific keychain item it used. No delayed response can clear the next sign-in.
struct ShareStore {
  static let shared = ShareStore(defaults: UserDefaults(suiteName: ShareLink.appGroup), items: DeviceShareItems())

  let defaults: UserDefaults?
  let items: any ShareItems
  private let marker = "maya.share.active.v2"

  var activeID: UUID? { defaults?.string(forKey: marker).flatMap(UUID.init(uuidString:)) }

  @discardableResult
  func purgeLegacy() -> Bool {
    var changed = false
    for key in ["maya.shareToken", "maya.widget.lastGood", "maya.widget.lastGoodAt"] where defaults?.object(forKey: key) != nil {
      defaults?.removeObject(forKey: key)
      changed = true
    }
    return changed
  }

  func stored() -> ShareGrant? {
    guard let id = activeID, let data = items.read(id),
          let grant = try? JSONDecoder().decode(ShareGrant.self, from: data),
          grant.id == id, grant.isWellFormed, activeID == id else { return nil }
    return grant
  }

  func current(for deployment: String, now: Date = .now) -> ShareGrant? {
    guard let grant = stored(), grant.valid(for: deployment, now: now) else { return nil }
    return grant
  }

  func install(_ grant: ShareGrant, now: Date = .now) -> Bool {
    guard let defaults, grant.valid(for: grant.deployment, now: now),
          let data = try? JSONEncoder().encode(grant) else { return false }
    let previous = activeID
    guard items.write(data, id: grant.id) else { return false }
    defaults.set(grant.id.uuidString, forKey: marker)
    if let previous, previous != grant.id { items.delete(previous) }
    guard current(for: grant.deployment, now: now)?.id == grant.id else {
      items.delete(grant.id)
      defaults.removeObject(forKey: marker)
      return false
    }
    return true
  }

  func clear() {
    let previous = activeID
    defaults?.removeObject(forKey: marker)
    if let previous { items.delete(previous) }
  }

  func reject(_ grant: ShareGrant) { items.delete(grant.id) }

  #if DEBUG
  /// A single local rehearsal. Explicit fixture launches only. Never contains a bearer or URL.
  private let previewKey = "maya.share.preview.v1"

  func setPreview(_ enabled: Bool, now: Date = .now) {
    if enabled && activeID == nil {
      defaults?.set(now.addingTimeInterval(300), forKey: previewKey)
    } else if defaults?.object(forKey: previewKey) != nil {
      defaults?.removeObject(forKey: previewKey)
    }
  }

  func preview(now: Date = .now) -> Date? {
    guard activeID == nil, let expires = defaults?.object(forKey: previewKey) as? Date,
          expires > now, expires.timeIntervalSince(now) <= 300 else { return nil }
    return expires
  }
  #endif
}
