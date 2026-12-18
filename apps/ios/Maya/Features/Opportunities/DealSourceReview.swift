import SwiftUI

/// Inspect the source without leaving Deals. A second, deliberate tap
/// revalidates the page and opens the browser, never an application form API.
struct DealSourceReview: View {
  let match: PilotDeals.Match
  let owner: String
  let revision: Double
  @Environment(\.dismiss) private var dismiss
  @Environment(\.openURL) private var openURL
  @Environment(\.scenePhase) private var phase
  @State private var issue: String?
  @State private var work: Task<Void, Never>?

  var body: some View {
    NavigationStack {
      Form {
        Section {
          Text(match.brand).font(MayaFont.title)
          Text(match.source).font(MayaFont.callout.weight(.semibold))
            .accessibilityIdentifier("deals.source.domain")
          if !Fixtures.enabled {
            Text("Checked \(match.checked.formatted(date: .abbreviated, time: .shortened))").font(MayaFont.callout)
          }
        }
        Section("What the page says") {
          Text(match.verified).font(MayaFont.body)
        }
        Section("Still worth checking") {
          Text(match.missing).font(MayaFont.body)
          Text(match.next).font(MayaFont.callout)
        }
        Section {
          if let issue { ErrorNote(message: issue) }
          Button { visit() } label: {
            Label("Open official page", systemImage: "arrow.up.right.square")
              .foregroundStyle(Fixtures.enabled || work != nil ? Color.secondary : Palette.purple)
          }
          .disabled(work != nil || Fixtures.enabled)
          .accessibilityIdentifier("deals.source.open")
        } footer: {
          Text(Fixtures.enabled ? "This example stays in Maya. Websites are off in preview."
            : "You’ll leave Maya to view the page. You decide whether to share anything or apply.")
        }
      }
      .scrollContentBackground(.hidden)
      .background(Palette.ground)
      .navigationTitle("Review source")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button("Close") { work?.cancel(); dismiss() }
            .accessibilityIdentifier("deals.source.close")
        }
      }
    }
    .tint(Palette.purple)
    .onChange(of: phase) { _, latest in if latest != .active { work?.cancel() } }
    .onDisappear { work?.cancel(); work = nil }
  }

  private func visit() {
    guard work == nil, !Fixtures.enabled, phase == .active else { return }
    guard match.live(at: .now) else { issue = "This source expired. Close and recheck your matches."; return }
    issue = nil
    work = Task { @MainActor in
      defer { work = nil }
      let result = await Actions.pilotDeal("open", owner: owner, revision: revision, key: match.key)
      guard !Task.isCancelled, phase == .active else { return }
      guard let page = result.sourceLink(match: match, revision: revision, at: .now, preview: Fixtures.enabled) else {
        issue = result.ok ? "Couldn’t confirm this page. Close and recheck your matches." : result.body
        return
      }
      openURL(page) { opened in
        if opened { dismiss() }
        else { issue = "Couldn’t open that page. Check your connection and try again." }
      }
    }
  }
}
