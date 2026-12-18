import ConvexMobile
import SwiftUI

struct FilmingDefaults: Equatable, Decodable {
  var camera: String?
  var minutes: Double?

  var arguments: [String: ConvexEncodable?] {
    var result: [String: ConvexEncodable?] = [:]
    if let camera { result["camera"] = camera }
    if let minutes { result["minutes"] = minutes }
    return result
  }
}

struct MemoryEntry: Decodable, Equatable, Identifiable {
  let id: String
  let kind: String
  let source: String
  let at: Double
  let text: String

  var label: String {
    if kind == "rule" { return "Your instruction" }
    if source == "inferred" { return "Maya’s guess from a post" }
    if source == "summary" { return "Maya’s note" }
    return "What you said"
  }
}

struct SearchOrigin: Decodable, Equatable {
  struct Choice: Decodable, Equatable, Identifiable {
    let id: String
    let label: String
  }

  var choice: String
  let automatic: String
  let revision: Double
  let choices: [Choice]

  var automaticLabel: String {
    let name = choices.first { $0.id == automatic }?.label ?? automatic
    return "Automatic (\(name))"
  }
}

struct CreativeSettings: Decodable, Equatable {
  let revision: Double
  var camera: String?
  var minutes: Double?
  var entries: [MemoryEntry]
  var search: SearchOrigin?
  var filming: FilmingDefaults { FilmingDefaults(camera: camera, minutes: minutes) }
}

extension Actions {
  static func setFilming(_ prefs: FilmingDefaults, revision: Double) async -> ProjectResult {
    var args = prefs.arguments
    args["revision"] = revision
    return await memoryChange("core/preferences:setFilming", args)
  }

  static func setSearchOrigin(_ choice: String, revision: Double) async -> ProjectResult {
    await memoryChange("core/preferences:setSearch", ["choice": choice, "revision": revision])
  }

  static func removeMemory(_ item: MemoryEntry) async -> ProjectResult {
    await memoryChange("core/preferences:removeMemory", ["id": item.id, "kind": item.kind, "at": item.at])
  }

  static func addInstruction(_ text: String) async -> ProjectResult {
    await memoryChange("ui:correct", ["text": text])
  }

  private static func memoryChange(_ name: String, _ args: [String: ConvexEncodable?]) async -> ProjectResult {
    struct Result: Decodable { let ok: Bool; let body: String? }
    if Fixtures.enabled { return ProjectResult(ok: true, body: "", ideaId: nil) }
    do {
      let response: Result = try await convex.mutation(name, with: args)
      if response.ok { Haptics.success() } else { Haptics.warning() }
      return ProjectResult(ok: response.ok, body: response.body ?? "Couldn’t save. Check the length or try removing an older instruction.", ideaId: nil)
    } catch {
      return ProjectResult(ok: false, body: "Couldn’t save. Check your connection and try again.", ideaId: nil)
    }
  }
}

struct CreativeSettingsView: View {
  @State private var live = Live<CreativeSettings?>("core/preferences:creative")
  @State private var preview: CreativeSettings?
  @State private var reload = UUID()
  @State private var draft: FilmingDefaults?
  @State private var originalRevision: Double?
  @State private var instruction = ""
  @State private var adding = false
  @FocusState private var editing: Bool
  @State private var saving = false
  @State private var removing: MemoryEntry?
  @State private var problem: String?
  @State private var notice: String?

  var body: some View {
    List {
      switch live.state {
      case .loading:
        ProgressView("Loading your settings…")
      case .failed(let message):
        ErrorNote(message: message)
        Button("Try again") { reload = UUID() }
      case .value(nil):
        NoAccountNote()
      case .value(let settings?):
        let current = preview ?? settings
        defaults(current)
        if let search = current.search { searchFrom(search, current: current) }
        corrections(current)
        memories(current)
      }
    }
    .settingsPage("Filming & memory")
    .scrollDismissesKeyboard(.interactively)
    .task(id: reload) { await live.run() }
    .disabled(saving)
    .overlay { if saving { ProgressView().padding().background(.regularMaterial, in: Circle()) } }
    .alert("Couldn’t save", isPresented: Binding(get: { problem != nil }, set: { if !$0 { problem = nil } })) {
      Button("OK", role: .cancel) {}
    } message: { Text(problem ?? "") }
    // A confirmation popover can hide Cancel behind an outside tap.
    .alert("Remove this memory?",
      isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }),
      presenting: removing) { item in
      Button("Remove from memory", role: .destructive) { remove(item) }
      Button("Cancel", role: .cancel) {}
    } message: { _ in
      Text("Maya will also forget details from the same message. Your conversation, projects and calendar stay in place.")
    }
  }

  private func defaults(_ current: CreativeSettings) -> some View {
    let prefs = Binding<FilmingDefaults>(get: { draft ?? current.filming }, set: {
      if originalRevision == nil { originalRevision = current.revision }
      draft = $0
      notice = nil
    })
    return Section {
      Picker("Camera", selection: prefs.camera) {
        Text("No preference").tag(nil as String?)
        Text("Hands only, no talking").tag("hands" as String?)
        Text("Voiceover, no face").tag("voice" as String?)
        Text("Talking to camera is fine").tag("face" as String?)
      }
      .pickerStyle(.navigationLink)
      .accessibilityIdentifier("filming.camera")
      Picker("Time to film", selection: prefs.minutes) {
        Text("No limit set").tag(nil as Double?)
        ForEach([10, 30, 60], id: \.self) { n in
          Text("Up to \(n) min").tag(Double(n) as Double?)
        }
      }
      .pickerStyle(.navigationLink)
      .accessibilityIdentifier("filming.time")
      if let revision = originalRevision, revision != current.revision {
        Text("You changed these settings elsewhere.").foregroundStyle(Palette.muted)
        Button("Use latest settings") { draft = nil; originalRevision = nil }
      } else if let draft, draft != current.filming {
        Button("Save filming settings") { save(draft, current: current) }
          .accessibilityIdentifier("filming.save")
      } else if let notice {
        Label(notice, systemImage: "checkmark").foregroundStyle(Palette.ok).font(MayaFont.callout)
      }
    } header: {
      SectionHeader(text: "For new ideas")
    } footer: {
      Text("Current projects stay as they are unless you ask Maya to adapt one.")
        .foregroundStyle(Palette.muted)
    }
  }

  private func searchFrom(_ search: SearchOrigin, current: CreativeSettings) -> some View {
    let selected = Binding<String>(get: { search.choice }, set: { choice in
      guard choice != search.choice else { return }
      saving = true
      Task {
        let result = await Actions.setSearchOrigin(choice, revision: search.revision)
        saving = false
        guard result.ok else { problem = result.body; return }
        if Fixtures.enabled {
          preview = current
          preview?.search?.choice = choice
        }
      }
    })
    return Section {
      Picker("Search from", selection: selected) {
        Text(search.automaticLabel).tag("auto")
        ForEach(search.choices) { choice in
          Text(choice.label).tag(choice.id)
        }
      }
      .pickerStyle(.navigationLink)
      .accessibilityIdentifier("topicSearchOrigin")
      DisclosureGroup("How search works") {
        Text("Choose where Maya runs topic searches for new ideas. Posts can come from anywhere. Automatic uses your time zone when available and defaults to the United States.")
          .font(MayaFont.callout).foregroundStyle(Palette.muted)
      }
    } header: {
      SectionHeader(text: "TikTok topic searches")
    }
  }

  private func corrections(_ current: CreativeSettings) -> some View {
    let clean = instruction.trimmingCharacters(in: .whitespacesAndNewlines)
    return Section {
      if adding {
        TextField("Leave my street out of every shot.", text: $instruction, axis: .vertical)
          .lineLimit(2...6).accessibilityLabel("New instruction")
          .accessibilityIdentifier("memory.instruction")
          .focused($editing)
          .onAppear { editing = true }
        if clean.utf16.count > 500 {
          Text("Shorten this to 500 characters.").foregroundStyle(Palette.err)
        }
        Button("Save instruction") {
          editing = false
          saving = true
          Task {
            let result = await Actions.addInstruction(clean)
            saving = false
            guard result.ok else { problem = result.body; return }
            instruction = ""
            adding = false
            if Fixtures.enabled {
              preview = current
              preview?.entries.insert(MemoryEntry(id: UUID().uuidString, kind: "rule", source: "stated",
                at: Date.now.timeIntervalSince1970 * 1000, text: clean), at: 0)
            }
          }
        }
        .disabled(clean.isEmpty || clean.utf16.count > 500)
        .accessibilityIdentifier("memory.save")
        Button("Cancel", role: .cancel) {
          editing = false
          instruction = ""
          adding = false
        }
      } else {
        Button { adding = true } label: {
          Label("Add instruction", systemImage: "plus")
        }
        .accessibilityIdentifier("memory.add")
      }
    } header: {
      SectionHeader(text: "Your instructions")
    } footer: {
      if adding {
        Text("Your instructions take priority over Maya’s guesses. Remove an old instruction below if it conflicts.")
          .foregroundStyle(Palette.muted)
      }
    }
  }

  private func memories(_ current: CreativeSettings) -> some View {
    Section {
      if current.entries.isEmpty { Text("No saved instructions or notes yet.").foregroundStyle(Palette.muted) }
      ForEach(current.entries) { item in
        VStack(alignment: .leading, spacing: 7) {
          Text(item.label + " · " + Format.ago(item.at)).font(MayaFont.caption).foregroundStyle(Palette.muted)
          Text(item.text).font(MayaFont.body).fixedSize(horizontal: false, vertical: true)
          Button(role: .destructive) {
            editing = false
            removing = item
          } label: {
            Text("Remove")
              .frame(minWidth: 44, minHeight: 44, alignment: .leading)
              .contentShape(Rectangle())
          }
          .buttonStyle(.borderless)
          .accessibilityLabel("Remove \(item.label.lowercased())")
          .accessibilityIdentifier("memory.remove.\(item.id)")
        }.padding(.vertical, 4)
      }
    } header: {
      SectionHeader(text: "What Maya remembers")
    } footer: {
      if !current.entries.isEmpty {
        Text("Removing a memory also removes related notes from the same message. Your conversation, projects and calendar stay in place.")
          .foregroundStyle(Palette.muted)
      }
    }
  }

  private func save(_ value: FilmingDefaults, current: CreativeSettings) {
    saving = true
    Task {
      let result = await Actions.setFilming(value, revision: current.revision)
      saving = false
      guard result.ok else { problem = result.body; return }
      if Fixtures.enabled {
        preview = current
        preview?.camera = value.camera
        preview?.minutes = value.minutes
      }
      draft = nil
      originalRevision = nil
      notice = "Filming settings saved"
    }
  }

  private func remove(_ item: MemoryEntry) {
    saving = true
    Task {
      let result = await Actions.removeMemory(item)
      saving = false
      guard result.ok else { problem = result.body; return }
      if Fixtures.enabled, case .value(let current?) = live.state {
        if preview == nil { preview = current }
        preview?.entries.removeAll { $0.id == item.id }
      }
    }
  }
}
