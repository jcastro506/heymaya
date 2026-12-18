import CryptoKit
import ImageIO
import PhotosUI
import SwiftUI

/// Match the upload reservation to the exact, metadata-free image. Never
/// forward a signed URL, the photo or a receipt to another deployment.
enum KitPhotoUpload {
  static func digest(_ jpeg: Data) -> String? {
    guard !jpeg.isEmpty, jpeg.count <= 8 * 1024 * 1024 else { return nil }
    return SHA256.hash(data: jpeg).map { String(format: "%02x", $0) }.joined()
  }

  static func request(_ raw: String, deployment: String) -> URLRequest? {
    guard ShareLink.shareEndpoint(convexURL: deployment) != nil,
      let host = URL(string: deployment)?.host,
      raw.hasPrefix("https://\(host)/api/storage/upload?token="),
      let parts = URLComponents(string: raw), parts.fragment == nil,
      let items = parts.queryItems, items.count == 1, items[0].value?.isEmpty == false,
      let url = parts.url, url.absoluteString == raw else { return nil }
    var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalAndRemoteCacheData)
    request.httpMethod = "POST"
    request.setValue("image/jpeg", forHTTPHeaderField: "Content-Type")
    request.setValue("no-store", forHTTPHeaderField: "Cache-Control")
    return request
  }

  static func storageID(_ data: Data, response: URLResponse, request: URLRequest) -> String? {
    struct Uploaded: Decodable { let storageId: String }
    guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode),
          http.url == request.url, data.count <= 4096,
          let id = try? JSONDecoder().decode(Uploaded.self, from: data).storageId,
          id.range(of: #"^[a-zA-Z0-9_-]{1,128}\z"#, options: .regularExpression) != nil else { return nil }
    return id
  }
}

/// "url": null acknowledges a link was revoked. An empty or malformed
/// response gives no evidence either way.
struct KitLinkReceipt: Decodable {
  let url: String?
  private enum Field: CodingKey { case url }

  init(from decoder: Decoder) throws {
    let values = try decoder.container(keyedBy: Field.self)
    url = try values.decode(String?.self, forKey: .url)
  }

  func confirms(on: Bool) -> Bool {
    on ? KitInfo.shareURL(url) != nil : url == nil
  }
}

extension KitInfo {
  static func shareURL(_ raw: String?) -> URL? {
    guard let raw, raw.range(of: #"^https://(?:(?:www|staging)\.)?hey-maya\.ai/k/[a-z0-9]{8,40}\z"#,
                             options: .regularExpression) != nil else { return nil }
    return URL(string: raw)
  }

  func owned(by expected: String?) -> Bool {
    guard let owner, !owner.isEmpty else { return false }
    return expected == nil || owner == expected
  }

  var publicLine: String? { oneLine?.approved == true ? oneLine?.text : nil }
  var liveBrands: [BrandLink] { brandLinks.filter(\.live) }
  var hasLink: Bool { link != nil || canRevoke == true }
  var linkProblem: String? {
    guard verified != nil, canRevoke != nil, styles != nil, samples != nil, brandWork != nil else {
      return "Couldn’t load the full preview. Reopen your kit to check it again."
    }
    if handle?.isEmpty == false && verified != true {
      return "Reconnect TikTok in Settings to confirm your account."
    }
    if handle?.isEmpty != false && publicLine?.isEmpty != false && samples?.isEmpty != false {
      return "Add a short introduction before sharing your kit."
    }
    return nil
  }

  func canPublish(for expected: String?, reviewed: KitInfo?, practice: Bool) -> Bool {
    !practice && owned(by: expected) && !hasLink && linkProblem == nil && reviewed == self
  }

  /// Mirror the word-only rule in kitSettings.checkOneLine before leaving the editor.
  static func introduction(_ line: String) -> String? {
    let text = line.split(whereSeparator: { $0.isWhitespace }).joined(separator: " ")
      .trimmingCharacters(in: CharacterSet(charactersIn: "\"“”"))
    guard (8...140).contains(text.utf16.count),
          text.range(of: #"(?i)[0-9@#]|https?:|www\."#, options: .regularExpression) == nil else { return nil }
    return text
  }
}

struct MediaKitCard: View {
  var owner: String? = nil
  @State private var kit = Live<KitInfo?>("ui:kit")
  @State private var picked: PhotosPickerItem?
  @State private var photoOwner: String?
  @State private var pickingPhoto = false
  @State private var editing = false
  @State private var draftLine = ""
  @State private var review: KitInfo?
  @State private var confirming = false
  @State private var work: Task<Void, Never>?
  @State private var issue: String?
  @State private var retry = 0

  static var hasPracticeKit: Bool {
    #if DEBUG
    DealsFixture.selected != nil
    #else
    false
    #endif
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 20) {
      if owner == nil { Text("Your media kit").font(MayaFont.title) }
      if let issue { ErrorNote(message: issue).accessibilityIdentifier("kit.issue") }
      if work != nil { ProgressView("Saving…") }
      if let value = current {
        if value.owned(by: owner) { content(value) }
        else { retryNote }
      } else {
        switch kit.state {
        case .loading: SkeletonRows(count: 2)
        case .failed: retryNote
        case .value: EmptyNote(text: "Your media kit is unavailable right now.")
        }
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .tint(Palette.purple)
    .disabled(work != nil)
    .task(id: retry) { if !Fixtures.enabled { await kit.run() } }
    .onDisappear { work?.cancel(); work = nil }
    .onChange(of: current) { old, latest in
      guard old?.owner != latest?.owner else { return }
      work?.cancel()
      work = nil
      pickingPhoto = false
      photoOwner = nil
      picked = nil
      draftLine = ""
      editing = false
      review = nil
      confirming = false
    }
    .photosPicker(isPresented: $pickingPhoto, selection: $picked, matching: .images)
    .onChange(of: picked) { _, item in
      guard let item, let value = current, let photoOwner, value.owner == photoOwner else { return }
      self.photoOwner = nil
      run(value, error: "Couldn’t add that photo. Choose a smaller image and try again.") { session in
        defer { picked = nil }
        guard let data = try? await item.loadTransferable(type: Data.self), !Task.isCancelled,
              let jpeg = Self.jpeg(data), session == MayaAuthProvider.confirmedSession else { return false }
        return await Actions.uploadKitPhoto(jpeg, owner: photoOwner)
      }
    }
    .alert("What do you make?", isPresented: $editing) {
      TextField("A short introduction", text: $draftLine)
      Button("Save") {
        guard let line = KitInfo.introduction(draftLine), let value = current else { return }
        run(value) { _ in await Actions.kitUpdate(["op": "edit_one_line", "text": line], owner: value.owner ?? "") }
      }.disabled(KitInfo.introduction(draftLine) == nil)
      Button("Cancel", role: .cancel) {}
    } message: {
      Text("Use 8–140 characters. Leave out numbers, handles, links and hashtags. This line appears on your live kit.")
    }
    .alert("Make your kit public?", isPresented: $confirming, presenting: review) { snapshot in
      Button("Create public link") { publish(snapshot) }
        .disabled(Fixtures.enabled)
      Button("Cancel", role: .cancel) { review = nil }
    } message: { _ in
      Text("Anyone with the link can view and forward your kit. Updates, including new examples and stats, will appear automatically. You can turn the link off here.")
    }
  }

  private var current: KitInfo? {
    #if DEBUG
    if Self.hasPracticeKit { return DealsFixture.practiceKit }
    #endif
    guard !Fixtures.enabled, case .value(let value) = kit.state else { return nil }
    return value
  }

  private var retryNote: some View {
    VStack(alignment: .leading) {
      Text("Couldn’t verify your current kit.").font(MayaFont.callout)
      Button("Try again") { retry += 1 }.disabled(Fixtures.enabled)
    }
  }

  @ViewBuilder
  private func content(_ value: KitInfo) -> some View {
    if value.hasLink {
      VStack(alignment: .leading, spacing: 10) {
        if let url = KitInfo.shareURL(value.link), value.linkProblem == nil {
          Label("Public link is on", systemImage: "globe").font(MayaFont.headline)
          detail("Anyone with the link can see the latest version. Changes appear automatically.")
          SwiftUI.ShareLink(item: url) {
            Label("Share my kit", systemImage: "square.and.arrow.up")
              .font(MayaFont.headline).frame(maxWidth: .infinity, minHeight: 34)
          }
          .buttonStyle(.borderedProminent)
          .buttonBorderShape(.roundedRectangle(radius: 14))
          .disabled(Fixtures.enabled)
          .accessibilityIdentifier("kit.share")
        } else {
          Label("Review your link", systemImage: "link.badge.plus").font(MayaFont.headline)
          detail("This link may no longer match your account. Turn it off before creating a new one.")
        }
        Button("Turn off public link", role: .destructive) {
          run(value, error: "Couldn’t confirm the link is off. Refresh your kit before sharing it.") { _ in
            await Actions.mediaKitLink(on: false, owner: value.owner ?? "")
          }
        }
        .frame(minHeight: 44)
        .disabled(Fixtures.enabled)
        .accessibilityIdentifier("kit.revoke")
      }
      Divider()
    }

    VStack(alignment: .leading, spacing: 14) {
      HStack(spacing: 14) {
        portrait(value)
        VStack(alignment: .leading, spacing: 5) {
          Text(value.handle.map { "@" + $0 } ?? "Your introduction").font(MayaFont.title)
            .foregroundStyle(Palette.ink)
          if let lane = value.lane, !lane.isEmpty { detail(lane) }
        }
      }
      if let line = value.oneLine {
        if !line.approved { SectionHeader(text: "Suggested · private until approved") }
        Text(line.text).font(MayaFont.body).foregroundStyle(Palette.ink).accessibilityIdentifier("kit.bio")
      }
      ViewThatFits(in: .horizontal) {
        HStack(spacing: 18) { editButtons(value) }
        VStack(alignment: .leading, spacing: 8) { editButtons(value) }
      }
      .disabled(Fixtures.enabled)
    }

    Divider()
    preview(value)
    if !value.hasLink {
      if let problem = value.linkProblem {
        detail(problem)
      } else {
        Button {
          review = value
          confirming = true
        } label: {
          Label("Review public link", systemImage: "link")
            .font(MayaFont.headline).frame(maxWidth: .infinity, minHeight: 34)
        }
        .buttonStyle(.borderedProminent)
        .buttonBorderShape(.roundedRectangle(radius: 14))
        .accessibilityIdentifier("kit.review")
        detail(Fixtures.enabled ? "Preview only. No link will be created." : "Creating a link won’t send it to anyone.")
      }
    }
    if !value.liveBrands.isEmpty {
      SectionHeader(text: "Brand links")
      detail("These links stay active separately, even if your general link is off.")
      ForEach(value.liveBrands) { brand in
        HStack {
          Text(brand.brand).font(MayaFont.callout)
          if brand.opened { Chip(text: "Opened", color: Palette.ok) }
          Spacer()
          if let url = KitInfo.shareURL(brand.url) {
            SwiftUI.ShareLink(item: url) { Image(systemName: "square.and.arrow.up") }
              .accessibilityLabel("Share the \(brand.brand) link").disabled(Fixtures.enabled)
          }
        }
      }
    }
  }

  private func portrait(_ value: KitInfo) -> some View {
    Group {
      if !Fixtures.enabled, let raw = value.photo, let url = URL(string: raw), url.scheme == "https" {
        AsyncImage(url: url) { $0.resizable().scaledToFill() } placeholder: { Palette.wash }
      } else {
        ZStack {
          Palette.wash
          Image(systemName: "person.crop.circle").font(.title).foregroundStyle(Palette.purple)
        }
      }
    }
    .frame(width: 62, height: 62).clipShape(Circle())
    .accessibilityLabel(value.photo == nil ? "No kit photo" : "Kit photo")
  }

  @ViewBuilder private func editButtons(_ value: KitInfo) -> some View {
    if let line = value.oneLine, !line.approved {
      Button("Use this") {
        run(value) { _ in await Actions.kitUpdate(["op": "edit_one_line", "text": line.text], owner: value.owner ?? "") }
      }
      .frame(minHeight: 44)
    }
    Button(value.oneLine == nil ? "Add introduction" : "Edit introduction") {
      draftLine = value.oneLine?.text ?? ""
      editing = true
    }
    .frame(minHeight: 44)
    .accessibilityIdentifier("kit.edit")
    Menu {
      Button("Choose a photo") { photoOwner = value.owner; pickingPhoto = true }
      Button("Use my profile picture") {
        run(value) { _ in await Actions.kitUpdate(["op": "photo", "source": "auto"], owner: value.owner ?? "") }
      }
      Button("No photo on my kit") {
        run(value) { _ in await Actions.kitUpdate(["op": "photo", "source": "none"], owner: value.owner ?? "") }
      }
    } label: { Label("Photo", systemImage: "photo") }
    .frame(minHeight: 44)
    .accessibilityIdentifier("kit.photo")
  }

  @ViewBuilder private func preview(_ value: KitInfo) -> some View {
    VStack(alignment: .leading, spacing: 13) {
      SectionHeader(text: "What brands see")
      if let contact = value.contactEmail, !contact.isEmpty {
        LabeledContent("Contact", value: contact).accessibilityIdentifier("kit.contact")
      }
      if let region = value.region { LabeledContent("Region", value: region) }
      if !value.services.isEmpty { Text(value.services.joined(separator: " · ")) }
      if let styles = value.styles, !styles.isEmpty { Text(styles.joined(separator: " · ")) }
      if let brands = value.brandWork, !brands.isEmpty {
        Text("Brand work").font(MayaFont.headline)
        Text(brands.joined(separator: " · "))
      }
      ForEach(value.platforms) { platform in
        let stats = [platform.followers.map { "\(Format.count($0)) followers" },
          platform.typicalViews.map { "\(Format.count($0)) typical views" },
          platform.engagement.map { "\(String(format: "%.1f", $0 * 100))% engagement" },
          platform.growth30d.map { "\(Format.count($0)) net followers in 30 days" }].compactMap { $0 }
        if !stats.isEmpty {
          PlatformBadge(platform: platform.platform)
          Text(stats.joined(separator: " · ")).monospacedDigit()
        }
      }
      if let samples = value.samples, !samples.isEmpty {
        DisclosureGroup("Featured videos (\(samples.count))") {
          ForEach(Array(samples.enumerated()), id: \.offset) { index, sample in
            VStack(alignment: .leading, spacing: 5) {
              Text(sample.caption.isEmpty ? "Video \(index + 1)" : sample.caption)
              detail("\(Format.count(sample.views)) views")
            }
            .padding(.vertical, 8)
            .frame(maxWidth: .infinity, alignment: .leading)
          }
        }
        .accessibilityIdentifier("kit.samples")
      }
      if value.showAudience == true || value.platforms.contains(where: \.hasAudience) {
        Toggle("Include audience age, gender and location", isOn: Binding(
          get: { value.showAudience == true },
          set: { on in run(value) { _ in await Actions.kitUpdate(["op": "audience", "on": on], owner: value.owner ?? "") } }
        ))
        .disabled(Fixtures.enabled)
        .accessibilityIdentifier("kit.audience")
      }
      detail("Your rates and messages stay private.")
    }
    .font(MayaFont.callout)
  }

  private func detail(_ text: String) -> some View {
    Text(text).font(MayaFont.callout).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true)
  }

  private func publish(_ snapshot: KitInfo) {
    guard let value = current,
      value.canPublish(for: owner, reviewed: snapshot, practice: Fixtures.enabled) else {
      issue = "Your kit changed. Review the latest version before creating a link."
      return
    }
    run(value, error: "Couldn’t confirm the link. Reopen your kit to check its status.") { _ in
      await Actions.mediaKitLink(on: true, owner: value.owner ?? "")
    }
  }

  private func run(_ snapshot: KitInfo, error: String = "Couldn’t save this change. Try again.",
                   perform: @escaping @MainActor (ShareSession) async -> Bool) {
    guard !Fixtures.enabled, work == nil, snapshot == current, snapshot.owned(by: owner),
          let session = MayaAuthProvider.confirmedSession else {
      issue = "Couldn’t verify your current kit. Reopen it to try again."
      return
    }
    issue = nil
    work = Task { @MainActor in
      defer { work = nil }
      guard !Task.isCancelled, session == MayaAuthProvider.confirmedSession, snapshot == current else { return }
      let ok = await perform(session)
      guard !Task.isCancelled, session == MayaAuthProvider.confirmedSession else { return }
      if !ok { issue = error }
    }
  }

  /// Downsample before decoding a full camera frame, rotate upright, then
  /// encode only pixels. The original metadata never leaves the phone.
  static func jpeg(_ data: Data) -> Data? {
    let options = [
      kCGImageSourceCreateThumbnailFromImageAlways: true,
      kCGImageSourceCreateThumbnailWithTransform: true,
      kCGImageSourceThumbnailMaxPixelSize: 1600,
      kCGImageSourceShouldCacheImmediately: true
    ] as [CFString: Any]
    guard let source = CGImageSourceCreateWithData(data as CFData, [kCGImageSourceShouldCache: false] as CFDictionary),
          let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else { return nil }
    return UIImage(cgImage: image).jpegData(compressionQuality: 0.85)
  }
}
