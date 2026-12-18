import ConvexMobile
import Foundation
import UIKit
import WidgetKit

/// The app's writes. Each is a server mutation the chat path can also reach (spec §1 rule 1).
@MainActor
enum Actions {
  static func markPosted(ideaId: String) async -> Bool {
    await ok("taste/events:markPosted", ["ideaId": ideaId])
  }

  static func passIdea(ideaId: String) async -> Bool {
    await ok("ui:passIdea", ["id": ideaId])
  }

  /// N1: these were on screen; she won't bring them up in Messages as new. Quiet: no haptic.
  static func markIdeasSeen(_ ids: [String]) async {
    guard !ids.isEmpty, !Fixtures.enabled else { return }
    struct R: Decodable { let ok: Bool }
    _ = try? await convex.mutation("ui:markIdeasSeen", with: ["ids": ids.map { $0 as ConvexEncodable? }]) as R
  }

  /// Resolve just the current service number on tap. Never reuse a prior
  /// account’s destination or let a late result open the system composer.
  static func conversation() async -> URL? {
    guard !Fixtures.enabled, OnboardingPreview.step == nil,
          let session = MayaAuthProvider.confirmedSession else { return nil }
    struct Reply: Decodable { let number: String? }
    guard let r: Reply = try? await convex.mutation("share:conversation", with: [:]),
          !Task.isCancelled, session == MayaAuthProvider.confirmedSession else { return nil }
    return MessagesDraft.conversation(r.number)
  }

  /// Ask Maya (§7.4): she'll know what they tapped for ten minutes; Messages opens with a draft.
  @discardableResult
  static func askMaya(kind: String, id: String) async -> Bool {
    Haptics.tap()
    guard !Fixtures.enabled, OnboardingPreview.step == nil,
          let session = MayaAuthProvider.confirmedSession else { return false }
    struct R: Decodable { let ok: Bool; let url: String?; let draft: String? }
    guard let r: R = try? await convex.mutation("share:askMaya", with: ["kind": kind, "id": id]), r.ok,
          !Task.isCancelled, session == MayaAuthProvider.confirmedSession,
          let url = MessagesDraft.question(r.url, draft: r.draft) else { return false }
    return await UIApplication.shared.open(url)
  }

  /// B6: "I submitted it" on an application (the same record as telling her in Messages).
  static func markApplied(id: String) async -> Bool {
    await ok("ui:markApplied", ["id": id])
  }

  /// A one-time Gmail connect link (2026-10-21), the same one Maya texts. Opens in Safari, not the app.
  static func gmailConnectLink() async -> URL? {
    if Fixtures.enabled { return nil }
    do {
      let s: String = try await convex.mutation("partnerships/mailbox:connect", with: [:])
      return URL(string: s)
    } catch {
      print("[Actions] gmail connect: \(error)")
      Haptics.warning()
      return nil
    }
  }

  /// A link is visible only once the live, authenticated kit includes it.
  /// A missing response cannot count as confirmation of revocation.
  static func mediaKitLink(on: Bool, owner: String) async -> Bool {
    guard !Fixtures.enabled, !owner.isEmpty, !Task.isCancelled,
          let session = MayaAuthProvider.confirmedSession else { return false }
    do {
      let receipt: KitLinkReceipt = try await convex.mutation("partnerships/kitPage:kitLink",
        with: ["on": on, "owner": owner])
      guard !Task.isCancelled, MayaAuthProvider.confirmedSession == session,
            receipt.confirms(on: on) else { return false }
      Haptics.success()
      return true
    } catch {
      Haptics.warning()
      return false
    }
  }

  /// The engagement round: "I commented on this one" (a mutation she also sees in her context).
  static func markCommented(platform: String, postId: String, handle: String) async {
    Haptics.success()
    guard !Fixtures.enabled else { return }
    struct R: Decodable { let ok: Bool }
    _ = try? await convex.mutation("engage/round:markDone", with: ["platform": platform, "postId": postId, "handle": handle]) as R
  }

  static func restoreIdea(ideaId: String) async -> Bool {
    await ok("ui:restoreIdea", ["id": ideaId])
  }

  static func saveIdea(ideaId: String, saved: Bool = true) async -> Bool {
    await ok("ui:saveIdea", ["id": ideaId, "saved": saved])
  }

  /// A trend into their ideas (the same row "save that one" makes in Messages).
  static func saveTrend(trendId: String) async -> Bool {
    await ok("ui:saveTrend", ["id": trendId])
  }

  /// Bind the edit to the account whose kit was on screen, including across sign-in changes.
  static func kitUpdate(_ args: [String: ConvexEncodable?], owner: String) async -> Bool {
    guard !Fixtures.enabled, !owner.isEmpty, !Task.isCancelled,
          let session = MayaAuthProvider.confirmedSession else { return false }
    var payload = args
    payload["owner"] = owner
    do {
      let receipt: OkResult = try await convex.mutation("partnerships/kitSettings:appUpdate", with: payload)
      guard receipt.ok, !Task.isCancelled, MayaAuthProvider.confirmedSession == session else { return false }
      Haptics.success()
      return true
    } catch {
      Haptics.warning()
      return false
    }
  }

  /// Use the same ephemeral, redirect-free transport as the share extension.
  static func uploadKitPhoto(_ jpeg: Data, owner: String) async -> Bool {
    guard !Fixtures.enabled, !owner.isEmpty, !Task.isCancelled,
          let session = MayaAuthProvider.confirmedSession,
          let digest = KitPhotoUpload.digest(jpeg) else { return false }
    do {
      let target: String = try await convex.mutation("partnerships/kitSettings:photoUploadUrl",
        with: ["owner": owner, "sha256": digest])
      guard !Task.isCancelled, MayaAuthProvider.confirmedSession == session,
            let request = KitPhotoUpload.request(target, deployment: Env.convexURL) else { return false }
      let (data, response) = try await ShareNetwork.session.upload(for: request, from: jpeg)
      guard !Task.isCancelled, MayaAuthProvider.confirmedSession == session,
            let id = KitPhotoUpload.storageID(data, response: response, request: request) else { return false }
      return await kitUpdate(["op": "photo_upload", "storageId": id], owner: owner)
    } catch {
      Haptics.warning()
      return false
    }
  }

  static func revokeRule(id: String) async -> Bool {
    await ok("ui:revokeRule", ["id": id])
  }

  private struct OkResult: Decodable { let ok: Bool }

  private static func ok(_ name: String, _ args: [String: ConvexEncodable?]) async -> Bool {
    if Fixtures.enabled {
      Haptics.success()
      return true
    }
    do {
      let r: OkResult = try await convex.mutation(name, with: args)
      Haptics.success()
      WidgetCenter.shared.reloadAllTimelines() // the home-screen widgets show ideas and blocks
      return r.ok
    } catch {
      print("[Actions] \(name): \(error)")
      Haptics.warning()
      return false
    }
  }
}

enum Haptics {
  @MainActor static func success() { UINotificationFeedbackGenerator().notificationOccurred(.success) }
  @MainActor static func warning() { UINotificationFeedbackGenerator().notificationOccurred(.warning) }
  @MainActor static func tap() { UIImpactFeedbackGenerator(style: .light).impactOccurred() }
}
