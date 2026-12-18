import ConvexMobile
import SwiftUI

enum ContactPace: String, CaseIterable, Identifiable {
  case asked, best, few, daily
  var id: String { rawValue }
  var title: String {
    switch self {
    case .asked: "Only when I ask"
    case .best: "Only the best finds"
    case .few: "A few a week"
    case .daily: "Daily support"
    }
  }
  var detail: String {
    switch self {
    case .asked: "Replies and requested reminders only."
    case .best: "At most once in seven days."
    case .few: "Up to three in seven days, at least two days apart."
    case .daily: "Up to one a day when there’s something useful."
    }
  }
}

extension CreatorSettings {
  var pace: ContactPace? { attentionPace.flatMap(ContactPace.init(rawValue:)) }
  var contactLabel: String { paused == true ? "Paused" : pace?.title ?? "Set your pace" }
}

struct ContactSettingsView: View {
  let initial: CreatorSettings
  @State private var live = Live<CreatorSettings?>("ui:settings")
  @State private var saving = false
  @State private var error: String?
  @State private var preview: CreatorSettings?
  @State private var editHours = false

  private var settings: CreatorSettings {
    if let preview { return preview }
    if case .value(let updated?) = live.state { return updated }
    return initial
  }

  var body: some View {
    List {
      Section {
        Button { editHours = true } label: {
          SettingsRow("Quiet hours", icon: "moon", value: settings.quietHoursLabel, accessory: "pencil")
        }
        .accessibilityIdentifier("messages.quietHours")
        .disabled(saving)
        if settings.optedOut == true {
          Label("Texts paused", systemImage: "moon.fill")
          Text("Send RESUME to Maya from your paired phone to restart. Asking a question won’t turn check-ins back on.")
            .font(MayaFont.callout).foregroundStyle(Palette.muted)
            .accessibilityIdentifier("messages.optedOut")
        } else {
          Button(settings.paused == true ? "Resume check-ins and reminders" : "Pause check-ins and reminders") {
            save(paused: settings.paused != true)
          }
          .accessibilityIdentifier("messages.pause")
          .disabled(saving)
        }
        if saving { ProgressView("Saving…") }
        if let error { Text(error).font(MayaFont.callout).foregroundStyle(Palette.err) }
        if case .failed(let problem) = live.state { ErrorNote(message: problem) }
      } footer: {
        Text("Quiet hours use \(QuietClock.zoneName(settings.timezone)). While paused, Maya can still answer you.")
          .foregroundStyle(Palette.muted)
      }
      Section {
        ForEach(ContactPace.allCases) { option in
          Button { save(pace: option) } label: {
            HStack(spacing: 10) {
              VStack(alignment: .leading, spacing: 3) {
                Text(option.title).font(MayaFont.headline).foregroundStyle(Palette.ink)
                Text(option.detail).font(.subheadline).foregroundStyle(Palette.muted)
              }
              .multilineTextAlignment(.leading)
              .fixedSize(horizontal: false, vertical: true)
              Spacer(minLength: 4)
              if option == settings.pace {
                Image(systemName: "checkmark.circle.fill").foregroundStyle(Palette.purple)
                  .accessibilityHidden(true)
              }
            }.padding(.vertical, 2).contentShape(Rectangle())
          }
          .accessibilityIdentifier("messages.pace.\(option.rawValue)")
          .accessibilityAddTraits(settings.pace == option ? .isSelected : [])
          .disabled(saving)
        }
      } header: {
        SectionHeader(text: "When Maya texts first")
      }
      Section {
        DisclosureGroup("How check-ins work") {
          Text("This pace covers ideas, plans, reviews and post updates. Replies, setup and reminders you request are separate. After two unanswered check-ins, Maya waits for you to write.")
            .font(MayaFont.callout).foregroundStyle(Palette.muted)
          SettingsRow("Tone", icon: "waveform", value: settings.tone.capitalized)
          SettingsRow("Time zone", icon: "globe", value: settings.timezone.replacingOccurrences(of: "_", with: " "))
        }
      }
    }
    .settingsPage("Messages")
    .task { await live.run() }
    .sheet(isPresented: $editHours) {
      QuietHoursEditor(settings: settings)
    }
    .alert("Couldn’t save", isPresented: Binding(get: { error != nil }, set: { if !$0 { error = nil } })) {
      Button("OK") { error = nil }
    } message: { Text(error ?? "") }
  }

  private func save(pace: ContactPace? = nil, paused: Bool? = nil) {
    saving = true
    error = nil
    Task {
      defer { saving = false }
      if Fixtures.enabled {
        var row = settings
        if let pace { row.attentionPace = pace.rawValue }
        if let paused { row.paused = paused }
        preview = row
        return
      }
      var args: [String: ConvexEncodable?] = [:]
      if let pace { args["pace"] = pace.rawValue }
      if let paused { args["paused"] = paused }
      error = await Actions.saveContact(args)
    }
  }
}

/// Treat the wall times as clock readings. A fixed zone avoids converting 8am into another hour on a DST day.
struct QuietClock {
  static let zone = TimeZone(secondsFromGMT: 0)!
  static func zoneName(_ id: String) -> String {
    TimeZone(identifier: id)?.localizedName(for: .generic, locale: .current)
      ?? id.replacingOccurrences(of: "_", with: " ")
  }

  static func date(_ value: String) -> Date {
    let parts = value.split(separator: ":").compactMap { Int($0) }
    guard parts.count == 2, (0..<24).contains(parts[0]), (0..<60).contains(parts[1]) else { return Date(timeIntervalSince1970: 0) }
    return Date(timeIntervalSince1970: Double((parts[0] * 60 + parts[1]) * 60))
  }
  static func display(_ date: Date) -> String {
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = zone
    return String(format: "%02d:%02d", calendar.component(.hour, from: date), calendar.component(.minute, from: date))
  }
}

private struct QuietHoursEditor: View {
  let settings: CreatorSettings
  @Environment(\.dismiss) private var dismiss
  @State private var start: Date
  @State private var end: Date
  @State private var error: String?
  @State private var saving = false
  @State private var usePhoneZone = false

  init(settings: CreatorSettings) {
    self.settings = settings
    _start = State(initialValue: QuietClock.date(settings.quietHours.start))
    _end = State(initialValue: QuietClock.date(settings.quietHours.end))
  }

  var body: some View {
    NavigationStack {
      Form {
        Section {
          DatePicker("From", selection: $start, displayedComponents: .hourAndMinute)
          DatePicker("Until", selection: $end, displayedComponents: .hourAndMinute)
          if settings.timezone != TimeZone.current.identifier {
            Toggle("Use this phone’s time zone", isOn: $usePhoneZone)
          }
        } footer: {
          let zone = usePhoneZone ? TimeZone.current.identifier : settings.timezone
          Text("Quiet hours use \(QuietClock.zoneName(zone)). Check-ins and reminders stay quiet. You can still ask Maya a question.")
            .foregroundStyle(Palette.muted)
        }
        if QuietClock.display(start) == QuietClock.display(end) { Text("Choose different start and end times. To pause all day, use Pause in Messages.") }
        if let error { Text(error).foregroundStyle(Palette.err) }
      }
      .environment(\.timeZone, QuietClock.zone)
      .settingsPage("Quiet hours")
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
        ToolbarItem(placement: .confirmationAction) {
          Button("Save") {
            saving = true
            Task {
              defer { saving = false }
              if Fixtures.enabled { error = "Preview mode doesn’t save quiet hours."; return }
              let hours: [String: ConvexEncodable?] = ["start": QuietClock.display(start), "end": QuietClock.display(end)]
              var args: [String: ConvexEncodable?] = ["quietHours": hours]
              if usePhoneZone { args["timezone"] = TimeZone.current.identifier }
              error = await Actions.saveContact(args)
              if error == nil { dismiss() }
            }
          }.disabled(saving || QuietClock.display(start) == QuietClock.display(end))
        }
      }
    }
  }
}

extension Actions {
  static func saveContact(_ args: [String: ConvexEncodable?]) async -> String? {
    struct Result: Decodable { let ok: Bool; let error: String? }
    do {
      let result: Result = try await convex.mutation("ui:updateSettings", with: args)
      if result.ok { Haptics.success(); return nil }
      return result.error ?? "Check your settings and try again."
    } catch {
      return "Couldn’t save your settings. Check your connection and try again."
    }
  }
}
