import ClerkKit
import ConvexMobile
import Foundation
import SwiftUI
import UniformTypeIdentifiers

/// A page is bound to the current creator on both sides. The opaque cursor and
/// account identifier are transport fields only and stay out of the document.
struct ExportPage: Decodable, Equatable {
  let account: String
  let json: String
  let next: String?
}

struct ExportBuilder {
  enum Problem: Error { case accountChanged, invalidPage, tooLarge, incomplete }

  private var owner: String?
  private var data = Data(#"{"format":"maya-1","pages":["#.utf8)
  private var finished = false
  private var seen = Set<String>()
  private(set) var pageCount = 0
  private let limit: Int

  init(limit: Int = 48 * 1024 * 1024) {
    self.limit = limit
  }

  mutating func append(_ page: ExportPage) throws {
    guard !finished, !page.account.isEmpty else { throw Problem.invalidPage }
    if let owner, page.account != owner { throw Problem.accountChanged }
    let chunk = Data(page.json.utf8)
    guard let parsed = try JSONSerialization.jsonObject(with: chunk) as? [String: Any],
          let section = parsed["section"] as? String, !section.isEmpty,
          (section == "profile") == (pageCount == 0),
          parsed["records"] is [Any] else { throw Problem.invalidPage }
    guard data.count + chunk.count + 3 <= limit else { throw Problem.tooLarge }
    if let cursor = page.next {
      guard !cursor.isEmpty, seen.insert(cursor).inserted else { throw Problem.invalidPage }
    }
    owner = page.account
    if pageCount != 0 { data.append(0x2c) }
    data.append(chunk)
    pageCount += 1
    if page.next == nil {
      data.append(contentsOf: "]}".utf8)
      finished = true
    }
  }

  func complete() throws -> Data {
    guard finished else { throw Problem.incomplete }
    return data
  }
}

struct AccountExportDocument: FileDocument {
  static var readableContentTypes: [UTType] { [.json] }
  let bytes: Data

  init(bytes: Data) { self.bytes = bytes }

  init(configuration: ReadConfiguration) throws {
    guard let data = configuration.file.regularFileContents else { throw CocoaError(.fileReadCorruptFile) }
    bytes = data
  }

  func fileWrapper(configuration: WriteConfiguration) throws -> FileWrapper {
    FileWrapper(regularFileWithContents: bytes)
  }
}

/// Keep the export in memory until Files saves to a user-chosen location.
/// There is no reusable download URL or app-owned file left on the device.
struct AccountExportSection: View {
  @State private var exporting = false
  @State private var choosing = false
  @State private var document: AccountExportDocument?
  @State private var issue: String?
  @State private var pages = 0

  var body: some View {
    Section {
      if exporting {
        HStack(spacing: 12) {
          ProgressView()
          Text(pages > 0 ? "Preparing your copy…" : "Starting export…")
          Spacer()
          Button("Cancel") { clear() }.buttonStyle(.borderless)
        }
      } else {
        Button { issue = nil; exporting = true } label: {
          Label("Save a copy of my data", systemImage: "square.and.arrow.down")
        }
        .accessibilityIdentifier("account.export")
        .disabled(choosing)
      }
      if let issue { Text(issue).font(MayaFont.caption).foregroundStyle(Palette.err) }
    } header: {
      Text("Your data")
    } footer: {
      Text("Save a JSON file with your profile, ideas, available messages, project notes and settings. It can contain private details. It leaves out video files and sign-in information.")
    }
    .task(id: exporting) {
      if exporting { await prepare() }
    }
    .fileExporter(isPresented: $choosing, document: document, contentType: .json, defaultFilename: "Maya data") { result in
      if case .failure(let error) = result, (error as NSError).code != NSUserCancelledError {
        issue = "The copy couldn’t be saved. Try another location."
      }
      clear()
    }
    .onChange(of: choosing) { _, active in if !active { clear() } }
    .onChange(of: Fixtures.enabled ? nil : Clerk.shared.session?.id) { _, _ in clear() }
    .onDisappear { if !choosing { clear() } }
  }

  private func clear() {
    exporting = false
    choosing = false
    document = nil
    pages = 0
  }

  @MainActor
  private func prepare() async {
    guard !Fixtures.enabled, let session = Clerk.shared.session?.id else {
      clear()
      issue = "Sign in to download your copy."
      return
    }
    var builder = ExportBuilder()
    var cursor: String?
    do {
      repeat {
        try Task.checkCancellation()
        let args: [String: ConvexEncodable?] = cursor.map { ["after": $0] } ?? [:]
        let stream = convex.subscribe(to: "account/deletion:exportPage", with: args, yielding: ExportPage?.self).values
        var iterator = stream.makeAsyncIterator()
        guard let value = try await iterator.next(), let page = value else { throw ExportBuilder.Problem.incomplete }
        try Task.checkCancellation()
        guard exporting, Clerk.shared.session?.id == session else { throw ExportBuilder.Problem.accountChanged }
        try builder.append(page)
        cursor = page.next
        pages = builder.pageCount
      } while cursor != nil
      document = AccountExportDocument(bytes: try builder.complete())
      choosing = true
      exporting = false
    } catch {
      guard !Task.isCancelled else { return }
      clear()
      if case ExportBuilder.Problem.tooLarge = error {
        issue = "This copy is too large to prepare here. Use the export in web settings or contact support."
      } else {
        issue = "I couldn’t prepare a complete copy. Check your connection and try again."
      }
    }
  }
}
