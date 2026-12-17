import SwiftUI
import UIKit
import UniformTypeIdentifiers

/// "Send to Maya" from the TikTok share sheet (app spec §10.1). It finds the post
/// link in what the app shared, takes an optional one-line note, and posts both to the server
/// with the creator's share token. Her answer comes back in Messages, not here.
final class ShareViewController: UIViewController {
  override func viewDidLoad() {
    super.viewDidLoad()
    ShareStore.shared.purgeLegacy()
    let model = ShareModel(context: extensionContext)
    let host = UIHostingController(rootView: ShareSheet(model: model))
    addChild(host)
    host.view.frame = view.bounds
    host.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    view.addSubview(host.view)
    host.didMove(toParent: self)
    Task { await model.load() }
  }
}

@MainActor
@Observable
final class ShareModel {
  enum Phase: Equatable { case finding, ready(url: String, platform: String), sending, sent(String), failed(String) }
  var phase: Phase = .finding
  var note = ""
  let attempt = ShareAttempt()
  private var finished = false
  private weak var context: NSExtensionContext?

  var remaining: Int { 280 - note.trimmingCharacters(in: .whitespacesAndNewlines).unicodeScalars.count }
  var canSend: Bool { if case .ready = phase { return remaining >= 0 }; return false }

  init(context: NSExtensionContext?) { self.context = context }

  func load() async {
    let providers = (context?.inputItems as? [NSExtensionItem] ?? []).flatMap { $0.attachments ?? [] }
    var candidates: [String] = []
    for p in providers {
      if p.hasItemConformingToTypeIdentifier(UTType.url.identifier), let u = try? await p.loadItem(forTypeIdentifier: UTType.url.identifier) as? URL { candidates.append(u.absoluteString) }
      if p.hasItemConformingToTypeIdentifier(UTType.plainText.identifier), let t = try? await p.loadItem(forTypeIdentifier: UTType.plainText.identifier) as? String { candidates.append(t) }
    }
    guard !finished else { return }
    if !attempt.isCurrent {
      phase = .failed(ShareLink.reconnect)
    } else if let found = ShareLink.postLink(in: candidates) {
      phase = .ready(url: found.url, platform: found.platform)
    } else {
      phase = .failed(ShareLink.notAPost)
    }
  }

  func send() async {
    guard !finished, canSend, case .ready(let url, _) = phase else { return }
    phase = .sending
    let result = await attempt.send(url: url, note: note)
    guard !finished else { return }
    note = ""
    switch result {
    case .failed(let reason):
      phase = .failed(reason)
      return
    case .duplicate: phase = .sent("Already shared. Check Messages for her reply.")
    case .practice: phase = .sent("Practice complete. Nothing was sent.")
    case .sent(let later): phase = .sent(later ? "Sent. She'll reply after quiet hours." : "Sent. She'll text you.")
    }
    try? await Task.sleep(for: .seconds(1.6))
    cancel()
  }

  func cancel() {
    guard !finished, phase != .sending else { return }
    note = ""
    finished = true
    context?.completeRequest(returningItems: nil)
  }
}

struct ShareSheet: View {
  @Bindable var model: ShareModel

  var body: some View {
    NavigationStack {
      VStack(alignment: .leading, spacing: 18) {
        if case .finding = model.phase { ProgressView().frame(maxWidth: .infinity) }
        if case .ready(let url, let platform) = model.phase {
          Label("A \(platform) post", systemImage: "link").font(.headline)
          Text(url).font(.footnote).foregroundStyle(.secondary).lineLimit(2)
          TextField("Add a note (optional)", text: $model.note, axis: .vertical)
            .lineLimit(1...3)
            .textFieldStyle(.roundedBorder)
          if model.remaining < 40 {
            Text(model.remaining >= 0 ? "\(model.remaining) characters left" : "Trim \(-model.remaining) characters to send.")
              .font(.caption).foregroundStyle(model.remaining < 0 ? Color.red : Color.secondary)
          }
          Text(model.attempt.isPractice ? "Practice only. Nothing leaves this phone." : "She'll text you her take in Messages.")
            .font(.footnote).foregroundStyle(.secondary)
        }
        if case .sending = model.phase { ProgressView("Sending…").frame(maxWidth: .infinity) }
        if case .sent(let message) = model.phase {
          Label(message, systemImage: "checkmark.circle.fill")
            .font(.headline).foregroundStyle(.green)
        }
        if case .failed(let reason) = model.phase {
          Label(reason, systemImage: "exclamationmark.circle").font(.callout)
        }
        Spacer()
      }
      .padding(20)
      .navigationTitle("Send to Maya")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button("Cancel") { model.cancel() }.disabled(model.phase == .sending)
        }
        ToolbarItem(placement: .confirmationAction) {
          Button(model.attempt.isPractice ? "Practice" : "Send") { Task { await model.send() } }
            .disabled(!model.canSend)
        }
      }
    }
  }
}
