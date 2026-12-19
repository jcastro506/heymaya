import ConvexMobile
import SwiftUI
import UIKit

extension Actions {
  static func pilotDeal(_ op: String, owner: String, revision: Double, key: String? = nil,
                        topic: String? = nil, studio: String? = nil, feesOnly: Bool? = nil) async -> PilotDealResult {
    if Fixtures.enabled {
      #if DEBUG
      if let practice = DealsPractice.shared {
        return practice.state.update(op, owner: owner, revision: revision, key: key, topic: topic,
                                     studio: studio, feesOnly: feesOnly)
      }
      #endif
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
    let changed = PilotDealResult.issue("Couldn’t confirm your account. Reopen Deals to check the latest status.")
    guard !owner.isEmpty, !Task.isCancelled,
          let session = MayaAuthProvider.confirmedSession else { return changed }
    var args: [String: ConvexEncodable?] = ["op": PilotDeals.networkOperation(op), "owner": owner, "revision": revision]
    if let key { args["key"] = key }
    if let topic { args["topic"] = topic }
    if let studio { args["studio"] = studio }
    if let feesOnly { args["feesOnly"] = feesOnly }
    do {
      let reply: PilotDealResult = try await convex.mutation("partnerships/opportunities:update", with: args)
      guard !Task.isCancelled, session == MayaAuthProvider.confirmedSession else { return changed }
      return reply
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
  private enum Page: String, CaseIterable { case matches = "Matches", saved = "Saved", history = "History" }
  private struct Report {
    let key, brand, route: String
    let revision: Double
  }

  let deals: PilotDeals
  @Environment(\.dynamicTypeSize) private var typeSize
  @State private var page = Page.matches
  @State private var editFilters = false
  @State private var topic: String
  @State private var studio: String
  @State private var feesOnly: Bool
  @State private var work: Task<Void, Never>?
  @State private var issue: String?
  @State private var receipt: String?
  @State private var review: PitchReview?
  @State private var source: PilotDeals.Match?
  @State private var reporting: Report?
  @State private var confirmForget = false
  @State private var offerCheck = false
  @State private var kit = false
  @State private var moreFilters = false

  init(deals: PilotDeals) {
    self.deals = deals
    _topic = State(initialValue: deals.topic)
    _studio = State(initialValue: deals.studio)
    _feesOnly = State(initialValue: deals.feesOnly)
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 19) {
      if typeSize >= .xxLarge {
        pages.pickerStyle(.menu)
      } else {
        pages.pickerStyle(.segmented)
      }
      if let issue { ErrorNote(message: issue).accessibilityIdentifier("deals.issue") }
      if let receipt {
        Label(receipt, systemImage: "checkmark.circle").font(MayaFont.callout)
          .foregroundStyle(Palette.ok).accessibilityElement(children: .combine)
          .accessibilityIdentifier("deals.receipt")
      }
      if page == .history {
        history
      } else {
        TimelineView(.periodic(from: .now, by: 20)) { time in
          VStack(alignment: .leading, spacing: 16) {
            if page == .saved { saved(at: time.date) }
            else { matches(at: time.date) }
          }
        }
      }
      if Fixtures.enabled {
        Text("Preview only").font(MayaFont.caption).foregroundStyle(Palette.muted)
      }
    }
    .tint(Palette.purple)
    .disabled(work != nil)
    .toolbar {
      ToolbarItemGroup(placement: .topBarTrailing) {
        Button { offerCheck = true } label: {
          if typeSize >= .xxLarge { Image(systemName: "doc.text.magnifyingglass") }
          else { Text("Review offer") }
        }
        .accessibilityLabel("Review an offer privately")
        .accessibilityIdentifier("deals.offer")
        .accessibilityHint("Check terms on this iPhone without sharing your inbox.")
        Button { kit = true } label: {
          if typeSize >= .xxLarge { Image(systemName: "person.text.rectangle") }
          else { Text("Media kit") }
        }
        .disabled(Fixtures.enabled && !MediaKitCard.hasPracticeKit)
        .accessibilityLabel("My media kit")
        .accessibilityIdentifier("deals.kit")
      }
    }
    .sheet(isPresented: $kit) {
      NavigationStack {
        ScrollView { MediaKitCard(owner: deals.owner).padding(20) }
          .background(Palette.ground)
          .navigationTitle("Media kit")
          .navigationBarTitleDisplayMode(.inline)
          .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Close") { kit = false } } }
      }.tint(Palette.purple)
    }
    .sheet(isPresented: $offerCheck) { OfferReviewSheet() }
    .sheet(item: $review) { item in PitchEditor(item: item) }
    .sheet(item: $source) { item in
      DealSourceReview(match: item, owner: deals.owner, revision: deals.revision)
    }
    .alert("Add to History?", isPresented: Binding(
      get: { reporting != nil }, set: { if !$0 { reporting = nil } }
    ), presenting: reporting) { report in
      Button(report.route == "inquiry" ? "Yes, I sent it" : "Yes, I applied") {
        guard deals.revision == report.revision else { issue = "Deals changed. Review History and try again."; return }
        change("sent", key: report.key)
      }
      Button("Cancel", role: .cancel) {}
    } message: { report in
      Text("Only confirm if you already \(report.route == "inquiry" ? "sent a pitch to" : "applied to") \(report.brand). This won’t contact them.")
    }
    .onChange(of: deals) { old, latest in
      if old.topic != latest.topic || old.studio != latest.studio || old.feesOnly != latest.feesOnly { resetFilters() }
      if let review, !latest.stillCurrent(review.match) { self.review = nil }
      if let source, !latest.stillCurrent(source) { self.source = nil }
    }
    .onDisappear { work?.cancel(); work = nil }
  }

  private var pages: some View {
    Picker("Deals", selection: Binding(get: { page }, set: { page = $0; issue = nil; receipt = nil })) {
      ForEach(Page.allCases, id: \.self) { Text($0.rawValue).tag($0) }
    }
    .accessibilityIdentifier("deals.pages")
  }

  private func resetFilters() {
    topic = deals.topic
    studio = deals.studio
    feesOnly = deals.feesOnly
    editFilters = false
    moreFilters = false
  }

  @ViewBuilder private func matches(at date: Date) -> some View {
    let busy = deals.checking(at: date)
    if deals.enabled && !editFilters && !busy {
      Button { editFilters = true; receipt = nil } label: {
        HStack(spacing: 12) {
          VStack(alignment: .leading, spacing: 4) {
            Text(deals.topics.first { $0.key == deals.topic }?.title ?? "My choices")
              .font(MayaFont.headline).foregroundStyle(Palette.ink)
            let settings = [deals.weekly ? "Weekly" : "On request", deals.feesOnly ? "Paid only" : nil,
              deals.studio == "none" ? nil : deals.studio]
            secondary(settings.compactMap { $0 }.joined(separator: " · "))
          }
          Spacer()
          Text("Edit").font(MayaFont.callout.weight(.semibold)).fixedSize()
        }
        .multilineTextAlignment(.leading)
        .frame(minHeight: 44)
        .contentShape(Rectangle())
      }
      .accessibilityIdentifier("deals.filters")
      .accessibilityHint("Adjust choices, try a new check or turn weekly checks on or off.")
    } else {
      selection(at: date)
    }
    if !filtersChanged && !editFilters && !busy {
      let interrupted = deals.interrupted(at: date)
      if !deals.cards.isEmpty {
        if interrupted { secondary("The check didn’t finish. These are earlier matches.") }
        ForEach(deals.cards) { match in opportunity(match, at: date) }
      } else if deals.enabled {
        let retry = interrupted || deals.unavailable > 0
        empty(interrupted ? "Check interrupted" : retry ? "Couldn’t verify any pages" : "No new matches",
              symbol: retry ? "doc.text.magnifyingglass" : "magnifyingglass",
              note: retry ? "Try again in a little while." : "Try another topic or adjust your options.")
          .accessibilityIdentifier("deals.empty.matches")
        Button(retry ? "Check again" : "Edit choices") {
          if retry { change("check") } else { editFilters = true; receipt = nil }
        }
        .font(MayaFont.callout.weight(.semibold)).frame(maxWidth: .infinity, minHeight: 44)
        .disabled(deals.paused && retry).accessibilityIdentifier("deals.again")
      }
      if let note = deals.footer, deals.enabled { secondary(note) }
      if deals.unavailable > 0, !deals.cards.isEmpty {
        secondary("Pages that couldn’t be verified are hidden.")
      }
      sightings
    }
  }

  @ViewBuilder private func saved(at date: Date) -> some View {
    let cards = deals.cards.filter(\.saved)
    let older = deals.history.filter { $0.saved && !$0.restorable && !$0.reported }
    if deals.checking(at: date) {
      ProgressView("Checking official pages…")
    } else if cards.isEmpty && older.isEmpty {
      empty("No saved matches", symbol: "bookmark", note: "Tap the bookmark on a match to keep it here.")
        .accessibilityIdentifier("deals.empty.saved")
    } else {
      ForEach(cards) { card in opportunity(card, at: date) }
      if !older.isEmpty {
        secondary("Recheck the original topic for current details.")
        ForEach(older) { row in historyRow(row) }
      }
    }
  }

  // The bundled screenshot predates today's clock. Dynamic QA fixtures
  // intentionally follow the same freshness rules as production.
  private var staticPreview: Bool {
    #if DEBUG
    Fixtures.enabled && DealsFixture.selected == nil
    #else
    false
    #endif
  }

  private var filtersChanged: Bool {
    topic != deals.topic || studio != deals.studio || feesOnly != deals.feesOnly
  }

  private func secondary(_ text: String) -> some View {
    Text(text).font(MayaFont.callout).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true)
  }

  private func empty(_ title: String, symbol: String, note: String) -> some View {
    VStack(spacing: 8) {
      Image(systemName: symbol)
        .font(.title3.weight(.medium)).foregroundStyle(Palette.purple)
        .padding(15).background(Palette.wash, in: Circle()).padding(.bottom, 4)
        .accessibilityHidden(true)
      Text(title).font(MayaFont.headline).foregroundStyle(Palette.ink)
        .fixedSize(horizontal: false, vertical: true)
      secondary(note)
    }
    .multilineTextAlignment(.center)
    .frame(maxWidth: .infinity)
    .padding(.horizontal, 12).padding(.top, 24)
    .accessibilityElement(children: .combine)
  }

  private func selection(at now: Date) -> some View {
    let busy = deals.checking(at: now)
    return VStack(alignment: .leading, spacing: 16) {
      if !deals.enabled {
        VStack(alignment: .leading, spacing: 6) {
          Text("Find a brand that fits").font(MayaFont.title).foregroundStyle(Palette.ink)
            .accessibilityAddTraits(.isHeader)
          secondary("Some US programs accept samples without a following.")
        }
        .padding(.vertical, 8)
      }
      let selectedTopic = deals.topics.first { $0.key == topic }?.title ?? "Choose a topic"
      Menu {
        Picker("What you make", selection: $topic) {
          ForEach(deals.topics) { Text($0.title).tag($0.key) }
        }
      } label: {
        HStack(spacing: 12) {
          VStack(alignment: .leading, spacing: 5) {
            Text("What you make").font(MayaFont.kicker).foregroundStyle(Palette.muted)
            Text(selectedTopic).font(MayaFont.headline).foregroundStyle(Palette.ink)
              .fixedSize(horizontal: false, vertical: true)
          }
          Spacer(minLength: 0)
          Image(systemName: "chevron.up.chevron.down").font(MayaFont.callout.weight(.semibold))
        }
        .multilineTextAlignment(.leading)
        .frame(maxWidth: .infinity, minHeight: 52, alignment: .leading)
        .padding(.horizontal, 16).padding(.vertical, 10)
        .background(Palette.wash, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
      }
      .accessibilityLabel("What you make").accessibilityValue(selectedTopic)
      .accessibilityIdentifier("deals.topic")
      DisclosureGroup(isExpanded: $moreFilters) {
        Toggle("Projects with a fee", isOn: $feesOnly).disabled(deals.feesLocked)
          .accessibilityIdentifier("deals.paid").font(MayaFont.callout)
          .padding(.top, 12)
        LabeledContent("Studio styling") {
          Picker("Studio styling", selection: $studio) {
            Text("Skip").tag("none")
            ForEach(["Austin", "Denver", "Minneapolis"], id: \.self) { Text($0).tag($0) }
          }
          .pickerStyle(.menu).labelsHidden()
        }.font(MayaFont.callout).frame(minHeight: 44)
        if studio != "none" { secondary("Also check for in-person styling work in \(studio). Your location stays off.") }
      } label: {
        let filters = [feesOnly ? "Paid only" : nil, studio == "none" ? nil : studio].compactMap { $0 }
        Text(filters.isEmpty ? "More options" : filters.joined(separator: " · "))
          .font(MayaFont.callout.weight(.medium))
      }.frame(minHeight: 44)
      Button {
        change("check")
      } label: {
        HStack {
          if busy { ProgressView().tint(.white) }
          Text(busy ? "Checking pages…" : deals.weekly ? "Check now" : "Find matches")
            .font(MayaFont.headline)
            .fixedSize(horizontal: false, vertical: true)
        }.frame(maxWidth: .infinity, minHeight: 34)
      }
      .buttonStyle(.borderedProminent)
      .buttonBorderShape(.roundedRectangle(radius: 13))
      .disabled(busy || deals.paused)
      .accessibilityIdentifier("deals.check")
      if filtersChanged || editFilters {
        Button(filtersChanged ? "Cancel changes" : "Done") { resetFilters() }
          .font(MayaFont.callout).frame(minHeight: 44).accessibilityIdentifier("deals.reset")
      }
      Divider().padding(.vertical, 3)
      Toggle("Check weekly", isOn: Binding(get: { deals.weekly }, set: { change($0 ? "weekly" : "off") }))
        .font(MayaFont.callout.weight(.semibold))
        .disabled(!deals.weekly && (!deals.canSchedule || busy))
        .accessibilityIdentifier("deals.weekly")
      if !deals.canSchedule {
        secondary(deals.paused ? "Checks are paused. You can still review an offer privately." : "Weekly checks are paused.")
      } else if deals.weekly, let ms = deals.dueAt {
        secondary("Next check on \(Date(timeIntervalSince1970: ms / 1_000).formatted(date: .abbreviated, time: .omitted)).")
      } else {
        secondary("Results stay in Deals. No texts or emails.")
      }
      if deals.weekly { secondary("Turning this off clears matches. Saved and History stay.") }
      if busy && !deals.weekly {
        Button("Stop checking") { change("off") }.font(MayaFont.callout)
      }
    }
  }

  private func opportunity(_ card: PilotDeals.Match, at date: Date) -> some View {
    let live = card.live(at: date) || staticPreview
    let supported = Fixtures.enabled || card.hasReviewedPage
    let stacked = typeSize.isAccessibilitySize
    let heading = stacked ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4))
      : AnyLayout(HStackLayout(alignment: .top, spacing: 4))
    return Card {
      heading {
        VStack(alignment: .leading, spacing: 3) {
          Text(card.brand).font(MayaFont.title).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
            .fixedSize(horizontal: false, vertical: true)
            .accessibilityIdentifier("deals.match.\(card.key)")
          Text(card.kind).font(MayaFont.caption.weight(.semibold)).foregroundStyle(Palette.purple)
            .fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        HStack(spacing: 0) {
          if live || card.saved {
            Button { change(card.saved ? "unsave" : "save", key: card.key) } label: {
              Image(systemName: card.saved ? "bookmark.fill" : "bookmark")
                .frame(minWidth: 44, minHeight: 44).contentShape(Rectangle())
            }
            .accessibilityLabel(card.saved ? "Remove from saved" : "Save \(card.brand)")
            .accessibilityIdentifier("deals.save.\(card.key)")
          }
          Menu {
            Button("Pass on this opportunity") { change("pass", key: card.key) }
            Button("Hide \(card.brand)") { change("hide", key: card.key) }
          } label: {
            Image(systemName: "ellipsis").frame(minWidth: 44, minHeight: 44).contentShape(Rectangle())
          }
          .accessibilityLabel("More options for \(card.brand)")
          .accessibilityIdentifier("deals.more.\(card.key)")
        }
      }
      if live && supported {
        Text(card.fit).font(MayaFont.body).foregroundStyle(Palette.ink)
          .fixedSize(horizontal: false, vertical: true)
        secondary(card.missing)
        Button { source = card } label: {
          HStack(spacing: 8) {
            Text(card.inquiry ? "Review source" : "Review application")
              .font(MayaFont.callout.weight(.semibold))
              .multilineTextAlignment(.leading)
              .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 0)
            Image(systemName: "chevron.right").font(MayaFont.caption.weight(.semibold))
          }
          .frame(minHeight: 44).contentShape(Rectangle())
        }
        .accessibilityLabel("\(card.inquiry ? "Review source" : "Review application"), \(card.source)")
        .accessibilityIdentifier("deals.source.\(card.key)")
        if card.inquiry {
          Button { change("draft", key: card.key) } label: {
            Label("Review a pitch", systemImage: "square.and.pencil")
              .font(MayaFont.headline).frame(maxWidth: .infinity, minHeight: 34)
          }
          .buttonStyle(.borderedProminent).buttonBorderShape(.roundedRectangle(radius: 13))
          .accessibilityIdentifier("deals.draft.\(card.key)")
        }
      } else {
        secondary(supported ? "This page needs a fresh check." : "Can’t verify this link. Recheck or update Maya.")
          .accessibilityIdentifier("deals.unavailable.\(card.key)")
        Button("Recheck matches") { change("check") }.font(MayaFont.callout.weight(.semibold))
          .disabled(deals.paused).frame(minHeight: 44).accessibilityIdentifier("deals.recheck.\(card.key)")
      }
      if card.saved || ["draft", "handoff", "opened"].contains(card.state) {
        if card.state == "handoff" { secondary("Only you can confirm if you sent it.") }
        Button(card.reportLabel) {
          reporting = Report(key: card.key, brand: card.brand, route: card.route, revision: deals.revision)
        }
        .font(MayaFont.callout.weight(.semibold)).frame(minHeight: 44)
        .accessibilityIdentifier("deals.report.\(card.key)")
      }
    }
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
            .disabled(Fixtures.enabled)
            .font(MayaFont.callout)
        }
      }
    }
  }

  private var history: some View {
    let rows = deals.history.filter { $0.state != "saved" }
    return VStack(alignment: .leading, spacing: 12) {
      if rows.isEmpty {
        empty("No history yet", symbol: "clock", note: "Your updates, passes and hidden brands appear here.")
          .accessibilityIdentifier("deals.empty.history")
      } else {
        if rows.contains(where: \.reported) {
          secondary("You track replies here. Maya can’t read your inbox.")
        }
        ForEach(rows) { row in historyRow(row) }
      }
      if deals.revision > 0 {
        Button("Clear Deals data", role: .destructive) { confirmForget = true }
          .font(MayaFont.callout).frame(minHeight: 44)
          .accessibilityIdentifier("deals.clear")
          .confirmationDialog("Clear Deals?", isPresented: $confirmForget, titleVisibility: .visible) {
            Button("Clear and turn off checks", role: .destructive) { change("forget") }
          } message: {
            Text("This removes your matches, hidden brands, preferences and reported outcomes. Your media kit, Messages and emails stay as they are.")
          }
      }
    }
  }

  private func historyRow(_ row: PilotDeals.History) -> some View {
    let layout = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading))
      : AnyLayout(HStackLayout())
    return Card {
      layout {
        VStack(alignment: .leading, spacing: 4) {
          Text(row.brand).font(MayaFont.headline).foregroundStyle(Palette.ink)
          secondary(row.kind)
          Text(row.label).font(MayaFont.callout.weight(.semibold)).foregroundStyle(Palette.purple)
            .accessibilityIdentifier("deals.state.\(row.key)")
          if let time = row.sentAt {
            let date = Date(timeIntervalSince1970: time / 1_000)
            secondary("Reported \(date.formatted(date: .abbreviated, time: .omitted))")
          }
        }
        if !typeSize.isAccessibilitySize { Spacer() }
        if row.restorable {
          Button("Restore") { change("restore", key: row.key) }
            .font(MayaFont.callout).frame(minHeight: 44)
            .accessibilityLabel("Restore \(row.brand)")
            .accessibilityIdentifier("deals.restore.\(row.key)")
        } else {
          Menu("Update") {
            if row.reported {
              if row.repliedAt == nil {
                Button("They replied") { change("replied", key: row.key) }
                if row.state != "noReply" { Button("No reply") { change("noReply", key: row.key) } }
              }
              if row.state != "booked" { Button("Booked") { change("booked", key: row.key) } }
              if row.state != "declined" { Button("Declined") { change("declined", key: row.key) } }
              Button("Undo latest report") { change("undo", key: row.key) }
            } else {
              Button(row.route == "inquiry" ? "I sent it" : "I applied") {
                reporting = Report(key: row.key, brand: row.brand, route: row.route, revision: deals.revision)
              }
              if row.saved { Button("Remove from saved") { change("unsave", key: row.key) } }
              Button("Pass") { change("pass", key: row.key) }
            }
          }
          .font(MayaFont.callout).frame(minHeight: 44)
          .accessibilityLabel("Update \(row.brand)")
          .accessibilityIdentifier("deals.update.\(row.key)")
        }
      }
    }
  }

  private func change(_ op: String, key: String? = nil) {
    guard work == nil else { return }
    issue = nil
    receipt = nil
    let select = op == "check" || op == "weekly"
    let snapshot = deals
    work = Task { @MainActor in
      defer { work = nil }
      let result = await Actions.pilotDeal(op, owner: snapshot.owner, revision: snapshot.revision, key: key,
        topic: select ? topic : nil, studio: select ? studio : nil, feesOnly: select ? feesOnly : nil)
      guard !Task.isCancelled else { return }
      guard result.ok else { Haptics.warning(); issue = result.body; return }
      Haptics.tap()
      switch op {
      case "check", "weekly", "off": editFilters = false
      case "forget": page = .matches; resetFilters()
      case "save": receipt = "Saved."
      case "unsave": receipt = "Removed from Saved."
      case "pass": receipt = "Passed. Restore in History."
      case "hide": receipt = "Brand hidden. Restore in History."
      case "restore": receipt = "Restored for your next check."
      case "sent": page = .history
      case "draft":
        guard let match = snapshot.cards.first(where: { $0.key == key && $0.inquiry }),
          let pitch = result.draft, let rev = result.revision,
          (staticPreview && match.key == "coody" && pitch.email == "studio@example.com") ||
          (rev == snapshot.revision + 1 && (Fixtures.enabled || match.hasReviewedPage) && match.accepts(pitch, at: .now))
        else { issue = "Couldn’t confirm that contact. Recheck the match before pitching."; return }
        review = PitchReview(owner: snapshot.owner, revision: rev, match: match, pitch: pitch)
      default: break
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
  @State private var discard = false
  private enum Field { case subject, message }
  @FocusState private var focus: Field?
  @Environment(\.scenePhase) private var phase
  @Environment(\.dismiss) private var dismiss
  @Environment(\.openURL) private var openURL

  init(item: PitchReview) {
    self.item = item
    _subject = State(initialValue: item.pitch.subject)
    _bodyText = State(initialValue: item.pitch.body)
    _revision = State(initialValue: item.revision)
  }

  private var edited: Bool { subject != item.pitch.subject || bodyText != item.pitch.body }

  var body: some View {
    NavigationStack {
      Form {
        Section {
          Text(item.pitch.tip).font(MayaFont.callout)
          LabeledContent("To", value: item.pitch.email).font(MayaFont.callout)
          TextField("Subject", text: $subject, axis: .vertical)
            .privacySensitive()
            .lineLimit(1...4)
            .focused($focus, equals: .subject)
            .accessibilityIdentifier("deals.pitch.subject")
          TextEditor(text: $bodyText)
            .privacySensitive()
            .focused($focus, equals: .message)
            .frame(minHeight: 220)
            .accessibilityLabel("Message")
            .accessibilityIdentifier("deals.pitch.body")
        } footer: {
          Text("Edits stay here until you copy or open the draft. Closing discards them.")
        }
        .disabled(transfer != nil)
        Section {
          Button { handoff() } label: {
            Label("Open email draft", systemImage: "envelope")
              .foregroundStyle(Fixtures.enabled || transfer != nil ? Color.secondary : Palette.purple)
          }
          .accessibilityIdentifier("deals.pitch.compose")
          .disabled(transfer != nil || Fixtures.enabled)
          if let note { Text(note).font(MayaFont.callout).foregroundStyle(Palette.ink) }
        } footer: {
          Text("Opens your default mail app. Check both addresses before you send.")
        }
        Section {
          Button("Copy address") { copy(item.pitch.email, name: "Address") }
            .accessibilityIdentifier("deals.pitch.address")
          Button("Copy subject") { copy(subject, name: "Subject") }
            .accessibilityIdentifier("deals.pitch.copySubject")
          Button("Copy message") { copy(bodyText, name: "Message") }
            .accessibilityIdentifier("deals.pitch.copyBody")
          if let gmail = URL(string: "https://mail.google.com/mail/?view=cm&fs=1") {
            Link("Open blank Gmail draft", destination: gmail)
              .accessibilityIdentifier("deals.pitch.gmail")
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
      .opacity(phase == .active ? 1 : 0)
      .navigationBarTitleDisplayMode(.inline)
      .scrollDismissesKeyboard(.interactively)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button("Close") {
            transfer?.cancel()
            focus = nil
            if edited { discard = true } else { dismiss() }
          }
          .accessibilityIdentifier("deals.pitch.close")
        }
        ToolbarItem(placement: .confirmationAction) {
          if focus != nil { Button("Done") { focus = nil }.accessibilityIdentifier("deals.pitch.done") }
        }
      }
      .alert("Discard your edits?", isPresented: $discard) {
        Button("Keep editing", role: .cancel) {}
        Button("Discard edits", role: .destructive) { dismiss() }
      } message: {
        Text("Closing removes your changes from Maya. You can review the original pitch again.")
      }
    }
    .interactiveDismissDisabled(edited || transfer != nil)
    .tint(Palette.purple)
    .onChange(of: phase) { _, new in if new != .active { transfer?.cancel() } }
    .onDisappear { transfer?.cancel(); transfer = nil }
  }

  private func copy(_ text: String, name: String) {
    guard !Fixtures.enabled, !text.isEmpty else { return }
    guard item.match.accepts(item.pitch, at: .now) else {
      note = "The source check expired. Close and recheck the match before copying."
      return
    }
    UIPasteboard.general.setItems([["public.utf8-plain-text": text]], options: [
      .localOnly: true, .expirationDate: Date().addingTimeInterval(180)
    ])
    note = name + " copied on this device."
    Haptics.tap()
  }

  private func handoff() {
    guard transfer == nil, !Fixtures.enabled, phase == .active else { return }
    guard item.match.accepts(item.pitch, at: .now) else {
      note = "The source check expired. Close and recheck the match before sending."
      return
    }
    guard item.pitch.mailLink(subject: subject, body: bodyText) != nil else {
      note = "Use a short subject and a message. If your draft is long, copy it instead."
      return
    }
    note = nil
    transfer = Task { @MainActor in
      defer { transfer = nil }
      let answer = await Actions.pilotDeal("handoff", owner: item.owner, revision: revision, key: item.match.key)
      guard !Task.isCancelled, phase == .active else { return }
      guard let link = answer.handoffLink(match: item.match, original: item.pitch, revision: revision,
        subject: subject, body: bodyText, at: .now, preview: Fixtures.enabled),
        let next = answer.revision else {
        note = answer.ok ? "Couldn’t confirm this address. Close and recheck the match." : answer.body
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
  @Environment(\.scenePhase) private var phase
  @Environment(\.dismiss) private var dismiss

  var body: some View {
    NavigationStack {
      Form {
        if let analysis {
          Section(analysis.reply == nil ? "Before you reply" : "Questions to ask") {
            Text(analysis.takeaway).font(MayaFont.headline)
              .accessibilityIdentifier("deals.offer.takeaway")
            ForEach(analysis.questions, id: \.self) { item in
              Text(item).font(MayaFont.callout)
            }
          }
          if analysis.reply != nil {
            Section {
              TextEditor(text: $reply)
                .privacySensitive()
                .focused($typing)
                .accessibilityIdentifier("deals.offer.reply")
                .frame(minHeight: 175)
                .accessibilityLabel("Reply draft")
                .onChange(of: reply) { _, _ in copied = false }
              Button(copied ? "Copied for three minutes" : "Copy reply") {
                guard !Fixtures.enabled else { return }
                UIPasteboard.general.setItems([["public.utf8-plain-text": reply]], options: [
                  .localOnly: true, .expirationDate: Date().addingTimeInterval(180)
                ])
                copied = true
              }
              .disabled(reply.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || Fixtures.enabled)
              .accessibilityIdentifier("deals.offer.copy")
              if let gmail = URL(string: "https://mail.google.com/") {
                Link("Open Gmail", destination: gmail).disabled(Fixtures.enabled)
                  .accessibilityIdentifier("deals.offer.gmail")
              }
            } header: {
              Text("A reply you can edit")
            } footer: {
              Text("Verify the sender first. Paste your reply into the original Gmail thread. This link contains no offer text.")
            }
          }
          Button("Check another offer") { typing = false; self.analysis = nil; reply = ""; copied = false }
            .accessibilityIdentifier("deals.offer.again")
        } else {
          Section {
            Text("Paste just the terms. Leave out names, links, passwords, contact and payment details.").font(MayaFont.callout)
            TextEditor(text: $offer)
              .privacySensitive()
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
            Text("Checked on this iPhone. Nothing is saved. Review the details and verify the sender yourself.")
          }
        }
      }
      .scrollContentBackground(.hidden)
      .background(Palette.ground)
      .navigationTitle("Review an offer")
      .opacity(phase == .active ? 1 : 0)
      .navigationBarTitleDisplayMode(.inline)
      .scrollDismissesKeyboard(.interactively)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button("Close") { dismiss() }
            .accessibilityIdentifier("deals.offer.close")
        }
        ToolbarItem(placement: .confirmationAction) {
          if typing { Button("Done") { typing = false }.accessibilityIdentifier("deals.offer.done") }
        }
      }
    }
    .tint(Palette.purple)
  }
}
