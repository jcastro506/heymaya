import NukeUI
import SwiftUI

/// The first two controls use the creator's own choices. Full instructions and
/// inferred notes stay in the memory editor, where they can be corrected or removed.
struct YouView: View {
  @State private var settings = Live<CreatorSettings?>("ui:settings")
  @State private var lane = Live<Lane?>("ui:lane")
  @State private var retry = 0
  @State private var retryLane = 0
  @Environment(Router.self) private var router
  @State private var showSettings = false

  var body: some View {
    Screen(title: "You", trailing: {
      if case .value(let s?) = settings.state {
        NavigationLink { SettingsView(settings: s) } label: { Label("Settings", systemImage: "gearshape") }
          .accessibilityIdentifier("you.settings")
      }
    }) {
      switch settings.state {
      case .loading: SkeletonRows(count: 3)
      case .failed(let message):
        ErrorNote(message: message)
        Button("Try again") { retry += 1 }
      case .value(nil): NoAccountNote()
      case .value(let s?):
        if let handle = s.linkedHandle { ProfileHeader(settings: s, handle: handle) }
        controls(s)
          .navigationDestination(isPresented: $showSettings) { SettingsView(settings: s) }
          .onChange(of: router.pendingSettings, initial: true) { _, pending in
            guard pending else { return }
            router.pendingSettings = false
            showSettings = true
          }
        watchlist(canText: s.paired && s.optedOut != true)
      }
    }
    .task(id: retry) { await settings.run() }
    .task(id: retryLane) { await lane.run() }
  }

  private func controls(_ s: CreatorSettings) -> some View {
    VStack(spacing: 0) {
      NavigationLink { ContactSettingsView(initial: s) } label: {
        PreferenceRow(icon: "message", title: "Messages", choice: s.messageChoice,
                      detail: s.optedOut == true || !s.paired || s.paused == true ? s.messageDetail : nil)
      }
      .accessibilityIdentifier("you.messages")
      .accessibilityHint("Set your pace and quiet hours for texts.")
      Divider().padding(.horizontal, 16)
      NavigationLink { CreativeSettingsView() } label: {
        PreferenceRow(icon: "camera.aperture", title: "Filming & memory",
                      choice: s.filming?.summary ?? "Camera, time and saved notes")
      }
      .accessibilityIdentifier("you.filming")
      .accessibilityHint("Review your filming preferences and saved instructions.")
      if s.linkedHandle == nil {
        Divider().padding(.horizontal, 16)
        NavigationLink { TikTokSettingsView() } label: {
          PreferenceRow(icon: "music.note", title: "TikTok", choice: "Connect or check access to your posts")
        }
        .accessibilityIdentifier("you.tiktok")
      }
    }
    .buttonStyle(.plain)
    .background(Palette.panel, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
    .overlay(RoundedRectangle(cornerRadius: 20, style: .continuous).stroke(Palette.line))
  }

  @ViewBuilder
  private func watchlist(canText: Bool) -> some View {
    switch lane.state {
    case .loading: SkeletonRows(count: 1)
    case .failed(let message):
      ErrorNote(message: message)
      Button("Try watchlist again") { retryLane += 1 }
    case .value(nil): EmptyView()
    case .value(let lane?):
      let accounts = lane.accounts.filter { $0.status != "removed" }
      if canText || !accounts.isEmpty {
        VStack(alignment: .leading, spacing: 14) {
          SectionHeader(text: "Watchlist")
          if !accounts.isEmpty {
            LazyVStack(spacing: 14) {
              ForEach(accounts) { account in WatchlistRow(account: account) }
            }
          }
          if canText {
            Text(accounts.isEmpty
                 ? "For ideas from a creator you like, text Maya “watch” followed by their TikTok @handle."
                 : "Text Maya “watch” or “stop watching” followed by a TikTok @handle.")
              .font(MayaFont.callout).foregroundStyle(Palette.muted)
              .fixedSize(horizontal: false, vertical: true)
              .accessibilityIdentifier("you.watchTip")
          }
        }
      }
    }
  }
}

extension CreatorSettings {
  var linkedHandle: String? {
    guard let text = handles.tiktok?.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty else { return nil }
    return text.hasPrefix("@") ? text : "@" + text
  }

  var messageChoice: String {
    if optedOut == true { return "Texts paused" }
    if !paired { return "Not connected" }
    return contactLabel
  }

  var messageDetail: String {
    if optedOut == true { return "Text RESUME to Maya from your paired phone to restart." }
    if !paired { return "Choose a pace and quiet hours for later." }
    if paused == true { return "Check-ins and reminders are paused." }
    let zone = timezone.replacingOccurrences(of: "_", with: " ")
    return "Quiet hours \(quietHoursLabel)" + (timezone == TimeZone.current.identifier || zone.isEmpty ? "" : " · \(zone)")
  }

  var quietHoursLabel: String {
    let style = Date.FormatStyle(time: .shortened, timeZone: QuietClock.zone)
    func clock(_ value: String) -> String {
      let date = QuietClock.date(value)
      return QuietClock.display(date) == value ? date.formatted(style) : value
    }
    return "\(clock(quietHours.start)) – \(clock(quietHours.end))"
  }
}

extension FilmingDefaults {
  var summary: String? {
    let style = ["hands": "Hands only", "voice": "Voiceover", "face": "On camera"][camera ?? ""]
    let duration: String? = minutes.flatMap { [10, 30, 60].contains($0) ? "Up to \(Int($0)) min" : nil }
    let parts = [style, duration].compactMap { $0 }
    return parts.isEmpty ? nil : parts.joined(separator: " · ")
  }
}

private struct PreferenceRow: View {
  let icon: String
  let title: String
  let choice: String
  var detail: String? = nil
  @Environment(\.dynamicTypeSize) private var typeSize

  var body: some View {
    HStack(spacing: 12) {
      if !typeSize.isAccessibilitySize {
        Image(systemName: icon)
          .font(.body.weight(.medium)).foregroundStyle(Palette.purple)
          .frame(width: 38, height: 38)
          .background(Palette.wash, in: Circle()).accessibilityHidden(true)
      }
      VStack(alignment: .leading, spacing: 3) {
        Text(title).font(MayaFont.headline).foregroundStyle(Palette.ink)
        Text(choice).font(.subheadline).foregroundStyle(Palette.muted)
        if let detail { Text(detail).font(.subheadline).foregroundStyle(Palette.muted) }
      }
      .fixedSize(horizontal: false, vertical: true)
      Spacer(minLength: 0)
      Image(systemName: "chevron.right").font(.caption.weight(.semibold))
        .foregroundStyle(Palette.muted).accessibilityHidden(true)
    }
    .padding(16).multilineTextAlignment(.leading).contentShape(Rectangle())
  }
}

private struct ProfileHeader: View {
  let settings: CreatorSettings
  let handle: String
  @Environment(\.dynamicTypeSize) private var typeSize

  var body: some View {
    let layout = typeSize.isAccessibilitySize
      ? AnyLayout(VStackLayout(alignment: .leading, spacing: 12))
      : AnyLayout(HStackLayout(spacing: 14))
    layout {
      Avatar(text: handle, size: 60, image: settings.avatars?.tiktok)
      VStack(alignment: .leading, spacing: 4) {
        Text(handle).font(MayaFont.title).foregroundStyle(Palette.ink).textSelection(.enabled)
        Text(settings.beta == true ? "TikTok · Creator beta" : "TikTok · \(settings.planName)")
          .font(MayaFont.callout).foregroundStyle(Palette.muted)
      }
    }
  }
}

extension WatchedAccount {
  var checkLabel: String {
    switch status {
    case "private": return "Private account"
    case "gone": return "Account unavailable"
    case "active":
      guard let last = lastSampledAt, last > 0, last <= Date.now.timeIntervalSince1970 * 1000 else {
        return "No check yet"
      }
      let date = Date(timeIntervalSince1970: last / 1000)
      return "Last checked " + date.formatted(date: .abbreviated, time: .omitted)
    default: return "No recent check"
    }
  }
}

private struct WatchlistRow: View {
  let account: WatchedAccount
  @Environment(\.dynamicTypeSize) private var typeSize

  var body: some View {
    HStack(spacing: 12) {
      if !typeSize.isAccessibilitySize {
        Avatar(text: account.handle, size: 40, image: account.avatar)
      }
      VStack(alignment: .leading, spacing: 4) {
        Text(account.handle.hasPrefix("@") ? account.handle : "@\(account.handle)")
          .font(MayaFont.headline).foregroundStyle(Palette.ink)
        Text(account.checkLabel).font(.subheadline).foregroundStyle(Palette.muted)
      }
      .fixedSize(horizontal: false, vertical: true)
      Spacer(minLength: 0)
    }
    .accessibilityElement(children: .combine)
    .accessibilityIdentifier("you.watch.\(account.id)")
  }
}

struct Avatar: View {
  let text: String
  let size: CGFloat
  /// Their real profile picture when the server kept one; initials on a gradient otherwise.
  var image: String? = nil
  var body: some View {
    if let url = PostPreview.storedURL(image) {
      LazyImage(url: url) { state in
        if let img = state.image { img.resizable().aspectRatio(contentMode: .fill) } else { initials }
      }
      .frame(width: size, height: size)
      .clipShape(Circle())
      .accessibilityHidden(true)
    } else {
      initials
    }
  }

  private var initials: some View {
    Text(String(text.trimmingCharacters(in: CharacterSet(charactersIn: "@_. ")).prefix(1)).uppercased())
      .font(.system(size: size * 0.42, weight: .bold, design: .rounded))
      .foregroundStyle(.white)
      .frame(width: size, height: size)
      .background {
        MeshGradient(width: 2, height: 2, points: [[0, 0], [1, 0], [0, 1], [1, 1]],
                     colors: [Palette.purple, Palette.coral, Palette.purple.opacity(0.7), Palette.coral.opacity(0.8)])
          .clipShape(Circle())
      }
      .accessibilityHidden(true)
  }
}

struct PlatformBadge: View {
  let platform: String
  var body: some View {
    Label("TikTok", systemImage: "music.note")
      .font(.caption2.weight(.semibold))
      .padding(.horizontal, 8).padding(.vertical, 3)
      .foregroundStyle(Palette.ink)
      .background(Palette.wash, in: Capsule())
  }
}
