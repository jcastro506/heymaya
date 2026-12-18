import ClerkKit
import EventKit
import SwiftUI

/// Show the scope before iOS asks for permission. The final tap grants Maya
/// access to the selected calendar. Cancelling the picker leaves sync off.
struct CalendarChooser: View {
  @Environment(\.dismiss) private var dismiss
  @Environment(\.openURL) private var openURL
  @Environment(\.scenePhase) private var phase
  @State private var choices: [CalendarSync.Choice] = []
  @State private var selection: String?
  @State private var requested = false
  @State private var saving = false
  @State private var error: String?
  private let preview: Bool
  private let connected: () -> Void

  init(preview: Bool = false, connected: @escaping () -> Void = {}) {
    self.preview = preview || Fixtures.enabled
    self.connected = connected
  }

  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: 18) {
          Image(systemName: "calendar.badge.clock").font(.largeTitle).foregroundStyle(Palette.purple)
            .accessibilityHidden(true)
          Text("Choose one calendar").font(MayaFont.title).accessibilityAddTraits(.isHeader)
          Text("Maya uses the next 21 days of busy times on one calendar to find spaces to film. Your other event titles, notes and locations stay on your phone.")
            .accessibilityIdentifier("calendar.choice.scope")
          Text("She adds the sessions you book here, including their titles and notes. If you use Google Calendar through Maya, she adds sessions there instead.")
            .foregroundStyle(Palette.muted)
          if choices.isEmpty {
            if requested && (CalendarSync.authorization == .denied || CalendarSync.authorization == .restricted) {
              Text("Calendar access is off. You can skip this step or change access in iPhone Settings.")
              Button("Open iPhone Settings") {
                if let url = URL(string: UIApplication.openSettingsURLString) { openURL(url) }
              }
            } else {
              Text("iOS asks for full access so Maya can update sessions she adds. Choose a calendar before sync begins.")
                .font(MayaFont.caption).foregroundStyle(Palette.muted)
              Button("Choose a calendar") { Task { await loadChoices() } }
                .buttonStyle(.borderedProminent).disabled(saving)
                .controlSize(.large)
                .accessibilityIdentifier("calendar.choice.request")
            }
          } else {
            VStack(spacing: 10) {
              ForEach(choices) { choice in
                Button {
                  selection = choice.id
                } label: {
                  HStack(spacing: 12) {
                    Image(systemName: selection == choice.id ? "checkmark.circle.fill" : "circle")
                      .accessibilityHidden(true)
                    VStack(alignment: .leading, spacing: 3) {
                      Text(choice.title).font(MayaFont.headline)
                      Text(choice.account).font(MayaFont.caption).foregroundStyle(Palette.muted)
                    }
                    .multilineTextAlignment(.leading)
                    .fixedSize(horizontal: false, vertical: true)
                    Spacer()
                  }
                  .padding(14)
                  .background(Palette.panel, in: RoundedRectangle(cornerRadius: 15))
                }
                .disabled(saving)
                .accessibilityAddTraits(selection == choice.id ? .isSelected : [])
              }
            }
            Text("If others can see this calendar, they’ll also see your Maya sessions. You can disconnect in Settings.")
              .font(MayaFont.caption).foregroundStyle(Palette.muted)
            Button("Use this calendar") {
              guard let selection else { return }
              saving = true
              Task {
                let ok = preview ? true : await CalendarSync.connect(selection)
                saving = false
                if ok { connected(); dismiss() }
                else { error = "This calendar didn’t connect. Check your connection or choose another calendar." }
              }
            }
            .buttonStyle(.borderedProminent).disabled(saving || selection == nil)
            .controlSize(.large)
            .accessibilityIdentifier("calendar.choice.confirm")
          }
          if let error { Text(error).foregroundStyle(Palette.err) }
          if saving { ProgressView().accessibilityLabel("Connecting calendar") }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(22)
      }
      .background(Palette.ground)
      .foregroundStyle(Palette.ink)
      .tint(Palette.purple)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() }.disabled(saving) }
      }
    }
    .interactiveDismissDisabled(saving)
    .onChange(of: Fixtures.enabled ? nil : Clerk.shared.session?.id) { _, _ in dismiss() }
    .onChange(of: phase) { _, phase in
      if phase == .active && requested && !saving { Task { await loadChoices() } }
    }
  }

  private func loadChoices() async {
    error = nil
    saving = true
    defer { saving = false }
    if preview {
      choices = [.init(id: "preview", title: "Personal", account: "iCloud")]
    } else {
      choices = await CalendarSync.requestChoices()
    }
    requested = true
    selection = CalendarSync.chosenId
    if choices.isEmpty && CalendarSync.authorization == .fullAccess {
      error = "This phone doesn’t have a calendar that can accept new events."
    }
  }
}
