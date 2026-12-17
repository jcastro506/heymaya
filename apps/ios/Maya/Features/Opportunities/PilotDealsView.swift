import ConvexMobile
import SwiftUI
import UIKit

extension Actions {
  static func pilotDeal(_ op: String, owner: String, revision: Double, key: String? = nil,
                        topic: String? = nil, studio: String? = nil, feesOnly: Bool? = nil) async -> PilotDealResult {
    if Fixtures.enabled {
      // Preview builds demonstrate local editing with a fictional address.
      // They cannot verify a live source, submit an outcome or leave the app.
      if op == "draft" && key == "coody" {
        return PilotDealResult(ok: true, body: "", revision: revision, url: nil, draft: .init(
          email: "studio@example.com", subject: "A campsite setup video",
          body: "Hi there,\n\nAre you commissioning a first-time campsite setup video? Could you share the brief and budget?",
          tip: "Preview only. Edit this example to try it out."))
      }
      return .issue("Live checks, changes and email are off in preview.")
    }
    var args: [String: ConvexEncodable?] = ["op": op, "owner": owner, "revision": revision]
    if let key { args["key"] = key }
    if let topic { args["topic"] = topic }
    if let studio { args["studio"] = studio }
    if let feesOnly { args["feesOnly"] = feesOnly }
    do {
      return try await convex.mutation("partnerships/opportunities:update", with: args)
    } catch {
      return .issue("Couldn’t confirm that change. Check your connection and try again.")
    }
  }
}

private struct PitchReview: Identifiable {
  let owner: String
  let revision: Double
  let match: PilotDeals.Match
  let pitch: PilotDealResult.Pitch
  var id: String { owner + "/" + match.key }
}

struct PilotDealsView: View {
  let deals: PilotDeals
  @State private var topic: String
  @State private var studio: String
  @State private var feesOnly: Bool
  @State private var work: Task<Void, Never>?
  @State private var issue: String?
  @State private var review: PitchReview?
  @State private var confirmForget = false
  @State private var offerCheck = false
  @Environment(\.openURL) private var openURL

  init(deals: PilotDeals) {
    self.deals = deals
    _topic = State(initialValue: deals.topic)
    _studio = State(initialValue: deals.studio)
    _feesOnly = State(initialValue: deals.feesOnly)
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 18) {
      if Fixtures.enabled {
        Text("Example matches · preview only").font(MayaFont.caption).foregroundStyle(Palette.muted)
      }
      TimelineView(.periodic(from: .now, by: 20)) { time in
        VStack(alignment: .leading, spacing: 16) {
          selection(at: time.date)
          if let issue { ErrorNote(message: issue) }
          if !filtersChanged && !deals.checking(at: time.date) {
            if !deals.cards.isEmpty {
              SectionHeader(text: "Worth a look")
              ForEach(deals.cards) { match in
                opportunity(match, at: time.date)
              }
            } else if deals.enabled, deals.completedAt != nil {
              EmptyNote(text: deals.unavailable > 0
                ? "I couldn’t confirm a current match. Check back later."
                : "Nothing new for these choices. Try another topic when you’re ready.")
            }
            if let note = deals.footer, deals.enabled { secondary(note) }
            if deals.unavailable > 0, !deals.cards.isEmpty {
              secondary("I left out any pages I couldn’t verify.")
            }
            sightings
          }
        }
      }
      if !deals.history.isEmpty { history }
      Card {
        Label("Got an offer?", systemImage: "text.bubble").font(MayaFont.headline)
        secondary("Paste the terms here for a check on this iPhone, or text them to me. Your inbox stays private.")
        Button("Review an offer privately") { offerCheck = true }
          .font(MayaFont.callout.weight(.semibold))
          .accessibilityIdentifier("deals.offer")
      }
      if deals.revision > 0 {
        Button("Clear Deals preferences and history", role: .destructive) { confirmForget = true }
          .font(MayaFont.callout)
          .confirmationDialog("Clear Deals?", isPresented: $confirmForget, titleVisibility: .visible) {
            Button("Clear and turn off checks", role: .destructive) { change("forget") }
          } message: {
            Text("This removes your matches, hidden brands, preferences and reported outcomes. Your media kit, chat and emails stay as they are.")
          }
      }
    }
    .foregroundStyle(Palette.ink)
    .tint(Palette.purple)
    .disabled(work != nil)
    .sheet(isPresented: $offerCheck) { OfferReviewSheet() }
    .sheet(item: $review) { item in
      PitchEditor(item: item)
    }
    .onChange(of: deals.revision) { _, _ in
      topic = deals.topic
      studio = deals.studio
      feesOnly = deals.feesOnly
      if let review, !deals.cards.contains(where: { $0.key == review.match.key && $0.valid }) { self.review = nil }
    }
    .onDisappear { work?.cancel(); work = nil }
  }

  private var filtersChanged: Bool {
    topic != deals.topic || studio != deals.studio || feesOnly != deals.feesOnly
  }

  private func secondary(_ text: String) -> some View {
    Text(text).font(MayaFont.callout).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true)
  }

  private func selection(at now: Date) -> some View {
    let busy = deals.checking(at: now)
    return Card {
      Label("Find a fit", systemImage: "magnifyingglass").font(MayaFont.headline)
      if !deals.enabled {
        secondary("I can check a small set of US programs. Some look at video samples, so you can start without a following.")
      }
      LabeledContent("What you make") {
        Picker("What you make", selection: $topic) {
          ForEach(deals.topics) { Text($0.title).tag($0.key) }
        }
        .pickerStyle(.menu).labelsHidden()
        .accessibilityIdentifier("deals.topic")
      }.font(MayaFont.callout)
      Toggle("Only paid production", isOn: $feesOnly).disabled(deals.feesLocked)
        .font(MayaFont.callout)
      LabeledContent("Studio styling") {
        Picker("Studio styling", selection: $studio) {
          Text("Skip").tag("none")
          ForEach(["Austin", "Denver", "Minneapolis"], id: \.self) { Text($0).tag($0) }
        }
        .pickerStyle(.menu).labelsHidden()
      }.font(MayaFont.callout)
      if studio != "none" { secondary("Also check for in-person styling work in \(studio). Your location stays off.") }
      Button {
        change("check")
      } label: {
        HStack {
          if busy { ProgressView().tint(.white) }
          Text(busy ? "Checking official pages…" : filtersChanged ? "Check these choices" : deals.weekly ? "Check now" : "Check once")
            .font(MayaFont.headline)
        }.frame(maxWidth: .infinity, minHeight: 34)
      }
      .buttonStyle(.borderedProminent)
      .buttonBorderShape(.roundedRectangle(radius: 13))
      .disabled(busy || deals.paused)
      .accessibilityIdentifier("deals.check")
      if filtersChanged {
        Button("Keep my previous choices") {
          topic = deals.topic
          studio = deals.studio
          feesOnly = deals.feesOnly
        }.font(MayaFont.callout)
      }
      Divider().padding(.vertical, 3)
      Toggle("Check weekly", isOn: Binding(get: { deals.weekly }, set: { change($0 ? "weekly" : "off") }))
        .font(MayaFont.callout.weight(.semibold))
        .disabled(!deals.weekly && (!deals.canSchedule || busy))
        .accessibilityIdentifier("deals.weekly")
      if !deals.canSchedule {
        secondary("Weekly checks are paused.")
      } else if deals.weekly, let ms = deals.dueAt {
        secondary("Next check on \(Date(timeIntervalSince1970: ms / 1_000).formatted(date: .abbreviated, time: .omitted)). Results stay here.")
      } else {
        secondary("Optional. Matches stay in Deals. No texts or emails.")
      }
      if busy && !deals.weekly {
        Button("Stop checking") { change("off") }.font(MayaFont.callout)
      }
    }
  }

  private func opportunity(_ card: PilotDeals.Match, at date: Date) -> some View {
    let live = Fixtures.enabled || card.live(at: date)
    return Card {
      HStack(alignment: .firstTextBaseline) {
        VStack(alignment: .leading, spacing: 3) {
          Text(card.brand).font(MayaFont.title).accessibilityAddTraits(.isHeader)
          Text(card.kind).font(MayaFont.caption.weight(.semibold)).foregroundStyle(Palette.purple)
        }
        Spacer()
        if live || card.saved {
          Button { change(card.saved ? "unsave" : "save", key: card.key) } label: {
            Image(systemName: card.saved ? "bookmark.fill" : "bookmark").frame(width: 44, height: 44)
          }
          .accessibilityLabel(card.saved ? "Remove from saved" : "Save \(card.brand)")
        }
        Menu {
          Button("Pass on this opportunity") { change("pass", key: card.key) }
          Button("Hide \(card.brand)") { change("hide", key: card.key) }
        } label: { Image(systemName: "ellipsis").frame(width: 44, height: 44) }
          .accessibilityLabel("More options for \(card.brand)")
      }
      if live {
        Text(card.fit).font(MayaFont.body)
        Text(card.verified).font(MayaFont.callout)
        secondary(card.missing)
        Text(card.next).font(MayaFont.callout.weight(.semibold))
        Divider().padding(.vertical, 2)
        if !Fixtures.enabled {
          Text("Checked \(card.checked.formatted(date: .abbreviated, time: .shortened))")
            .font(MayaFont.caption).foregroundStyle(Palette.muted)
        }
        Button { change("open", key: card.key) } label: {
          Label(card.source, systemImage: "arrow.up.right.square").font(MayaFont.callout)
        }
        .accessibilityIdentifier("deals.source.\(card.key)")
        if card.inquiry {
          Button { change("draft", key: card.key) } label: {
            Label("Review a pitch", systemImage: "square.and.pencil")
              .font(MayaFont.headline).frame(maxWidth: .infinity, minHeight: 34)
          }.buttonStyle(.borderedProminent).accessibilityIdentifier("deals.draft.\(card.key)")
        }
      } else {
        secondary("This page needs a fresh check before you act on it.")
        Button("Recheck matches") { change("check") }.font(MayaFont.callout.weight(.semibold))
      }
      if ["draft", "handoff", "opened"].contains(card.state) {
        if card.state == "handoff" { secondary("Only you can confirm if you sent it.") }
        Button(card.reportLabel) { change("sent", key: card.key) }.font(MayaFont.callout.weight(.semibold))
      }
    }
    .accessibilityIdentifier("deals.match.\(card.key)")
  }

  @ViewBuilder private var sightings: some View {
    ForEach(deals.sightings) { sighting in
      if let url = sighting.link {
        Card {
          SectionHeader(text: "On your watchlist")
          Text("@\(sighting.author) tagged @\(sighting.handle) in a promotional post.").font(MayaFont.callout)
          secondary("The tag doesn’t prove who paid or whether anyone is hiring.")
          let date = Date(timeIntervalSince1970: sighting.sampledAt / 1_000)
          Link("View post · seen \(date.formatted(date: .abbreviated, time: .omitted))", destination: url)
            .font(MayaFont.callout)
        }
      }
    }
  }

  private var history: some View {
    VStack(alignment: .leading, spacing: 10) {
      SectionHeader(text: "Your record")
      ForEach(deals.history) { row in
        Card {
          HStack {
            VStack(alignment: .leading, spacing: 4) {
              Text(row.brand).font(MayaFont.headline)
              secondary(row.kind)
              Text(row.label).font(MayaFont.callout.weight(.semibold)).foregroundStyle(Palette.purple)
            }
            Spacer()
            if row.restorable {
              Button("Restore") { change("restore", key: row.key) }.font(MayaFont.callout)
            } else {
              Menu("Update") {
                if row.reported {
                  if row.repliedAt == nil {
                    Button("They replied") { change("replied", key: row.key) }
                    Button("No reply") { change("noReply", key: row.key) }
                  }
                  Button("Booked") { change("booked", key: row.key) }
                  Button("Declined") { change("declined", key: row.key) }
                  Button("Undo latest report") { change("undo", key: row.key) }
                } else {
                  Button(row.route == "inquiry" ? "I sent it" : "I applied") { change("sent", key: row.key) }
                  if row.saved { Button("Remove from saved") { change("unsave", key: row.key) } }
                  Button("Pass") { change("pass", key: row.key) }
                }
              }.font(MayaFont.callout)
            }
          }
        }
      }
      secondary("Outcomes come from your updates. I can’t verify delivery or see replies.")
    }
  }

  private func change(_ op: String, key: String? = nil) {
    guard work == nil else { return }
    issue = nil
    let select = op == "check" || op == "weekly"
    let snapshot = deals
    work = Task { @MainActor in
      defer { work = nil }
      let result = await Actions.pilotDeal(op, owner: snapshot.owner, revision: snapshot.revision, key: key,
        topic: select ? topic : nil, studio: select ? studio : nil, feesOnly: select ? feesOnly : nil)
      guard !Task.isCancelled else { return }
      guard result.ok else { Haptics.warning(); issue = result.body; return }
      Haptics.tap()
      guard let match = snapshot.cards.first(where: { $0.key == key }) else { return }
      if op == "draft", let pitch = result.draft, let rev = result.revision {
        review = PitchReview(owner: snapshot.owner, revision: rev, match: match, pitch: pitch)
      } else if op == "open", let page = match.officialPage(result.url) {
        openURL(page) { opened in
          if !opened { issue = "Couldn’t open that page. Try again when you’re connected." }
        }
      }
    }
  }
}

private struct PitchEditor: View {
  let item: PitchReview
  @State private var subject: String
  @State private var bodyText: String
  @State private var revision: Double
  @State private var note: String?
  @State private var transfer: Task<Void, Never>?
  @Environment(\.dismiss) private var dismiss
  @Environment(\.openURL) private var openURL

  init(item: PitchReview) {
    self.item = item
    _subject = State(initialValue: item.pitch.subject)
    _bodyText = State(initialValue: item.pitch.body)
    _revision = State(initialValue: item.revision)
  }

  var body: some View {
    NavigationStack {
      Form {
        Section {
          Text(item.pitch.tip).font(MayaFont.callout)
          LabeledContent("To", value: item.pitch.email).font(MayaFont.callout)
          TextField("Subject", text: $subject)
            .accessibilityIdentifier("deals.pitch.subject")
          TextEditor(text: $bodyText)
            .frame(minHeight: 235)
            .accessibilityLabel("Message")
            .accessibilityIdentifier("deals.pitch.body")
        } footer: {
          Text("Your edits stay on this screen until you copy or open them in an email app. Closing discards your changes.")
        }
        Section {
          Button { handoff() } label: {
            Label("Open email draft", systemImage: "envelope")
          }
          .accessibilityIdentifier("deals.pitch.compose")
          .disabled(transfer != nil || Fixtures.enabled)
          if let note { Text(note).font(MayaFont.callout).foregroundStyle(Palette.ink) }
        } footer: {
          Text("Opens Gmail if it’s your default email app. Check the sending account and recipient. Only you can press Send.")
        }
        Section {
          Button("Copy address") { copy(item.pitch.email, name: "Address") }
          Button("Copy subject") { copy(subject, name: "Subject") }
          Button("Copy message") { copy(bodyText, name: "Message") }
          if let gmail = URL(string: "https://mail.google.com/mail/?view=cm&fs=1") {
            Link("Open blank Gmail draft", destination: gmail)
          }
        } header: {
          Text("Prefer to paste into Gmail?")
        } footer: {
          Text("Copies stay on this device for three minutes. Nothing goes into the Gmail link.")
        }
        .disabled(transfer != nil || Fixtures.enabled)
      }
      .scrollContentBackground(.hidden)
      .background(Palette.ground)
      .navigationTitle("Review your pitch")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button("Close") { dismiss() }
        }
      }
    }
    .tint(Palette.purple)
    .onDisappear { transfer?.cancel(); transfer = nil }
  }

  private func copy(_ text: String, name: String) {
    guard !Fixtures.enabled, !text.isEmpty else { return }
    UIPasteboard.general.setItems([["public.utf8-plain-text": text]], options: [
      .localOnly: true, .expirationDate: Date().addingTimeInterval(180)
    ])
    note = name + " copied on this device."
    Haptics.tap()
  }

  private func handoff() {
    guard transfer == nil, !Fixtures.enabled else { return }
    guard item.match.live(at: .now) else {
      note = "The source check expired. Close and recheck the match before sending."
      return
    }
    guard let link = item.pitch.mailLink(subject: subject, body: bodyText) else {
      note = "Use a short subject and a message. If your draft is long, copy it instead."
      return
    }
    note = nil
    transfer = Task { @MainActor in
      defer { transfer = nil }
      let answer = await Actions.pilotDeal("handoff", owner: item.owner, revision: revision, key: item.match.key)
      guard !Task.isCancelled else { return }
      guard answer.ok, let next = answer.revision, answer.draft?.email == item.pitch.email else {
        note = answer.ok ? "The address changed. Review the latest match." : answer.body
        return
      }
      revision = next
      openURL(link) { opened in
        note = opened ? "If you sent it, close this and tap “I sent it” in Deals."
          : "No mail app opened. You can copy the draft into Gmail instead."
      }
    }
  }
}

private struct OfferReviewSheet: View {
  @State private var offer = ""
  @State private var analysis: OnDeviceOffer?
  @State private var reply = ""
  @State private var copied = false
  @FocusState private var typing: Bool
  @Environment(\.dismiss) private var dismiss

  var body: some View {
    NavigationStack {
      Form {
        if let analysis {
          Section("Questions to ask") {
            Text(analysis.takeaway).font(MayaFont.headline)
            ForEach(analysis.questions, id: \.self) { item in
              Text(item).font(MayaFont.callout)
            }
          }
          if analysis.reply != nil {
            Section {
              TextEditor(text: $reply)
                .frame(minHeight: 175)
                .accessibilityLabel("Reply draft")
                .onChange(of: reply) { _, _ in copied = false }
              Button(copied ? "Copied for three minutes" : "Copy reply") {
                UIPasteboard.general.setItems([["public.utf8-plain-text": reply]], options: [
                  .localOnly: true, .expirationDate: Date().addingTimeInterval(180)
                ])
                copied = true
              }
              .disabled(reply.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || Fixtures.enabled)
              if let gmail = URL(string: "https://mail.google.com/") {
                Link("Open Gmail", destination: gmail).disabled(Fixtures.enabled)
              }
            } header: {
              Text("A reply you can edit")
            } footer: {
              Text("Verify the sender independently first. In Gmail, open the original thread and paste your reply. The Gmail link contains none of your text.")
            }
          }
          Button("Check another offer") { self.analysis = nil; reply = ""; copied = false }
        } else {
          Section {
            Text("Paste just the terms. Leave out names, links, passwords, contact and payment details.").font(MayaFont.callout)
            TextEditor(text: $offer)
              .focused($typing)
              .frame(minHeight: 180)
              .autocorrectionDisabled()
              .accessibilityLabel("Offer terms")
              .accessibilityIdentifier("deals.offer.terms")
            Button("Check the terms") {
              typing = false
              let result = OnDeviceOffer.review(offer)
              analysis = result
              reply = result.reply ?? ""
              offer = ""
            }
            .disabled(offer.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            .accessibilityIdentifier("deals.offer.check")
          } footer: {
            Text("This check runs on your iPhone. Maya doesn’t save the pasted text or connect to Gmail. It can miss details and can’t verify the sender.")
          }
        }
      }
      .scrollContentBackground(.hidden)
      .background(Palette.ground)
      .navigationTitle("Review an offer")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button("Close") { dismiss() }
        }
      }
    }
    .tint(Palette.purple)
  }
}
