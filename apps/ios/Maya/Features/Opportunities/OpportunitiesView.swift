import SwiftUI

/// Pilot Deals is opt-in. The older paid pipeline stays separate.
struct OpportunitiesView: View {
  @State private var data = Live<Opportunities?>("ui:opportunities")
  @State private var retry = 0

  var body: some View {
    Screen(title: "Deals") {
      switch data.state {
      case .loading:
        SkeletonRows(count: 3)
      case .failed(let message):
        ErrorNote(message: message)
        Button("Try again") { retry += 1 }
      case .value(nil):
        NoAccountNote()
      case .value(let o?):
        if let pilot = o.pilot {
          PilotDealsView(deals: active(pilot)).id(pilot.owner)
        } else if o.unlockPriceUsd == 0 {
          EmptyNote(text: "Deals is unavailable on this account right now.")
        } else if o.unlocked {
          PipelineView(items: o.opportunities)
        } else {
          LockedDealsView(o: o)
        }
      }
    }
    .task(id: retry) { await data.run() }
  }

  private func active(_ pilot: PilotDeals) -> PilotDeals {
    #if DEBUG
    if let practice = DealsPractice.shared, practice.state.owner == pilot.owner { return practice.state.snapshot }
    #endif
    return pilot
  }
}

/// Where pitches send from (2026-10-21): their Gmail once connected, or one tap to connect (the same link Maya texts).
struct GmailCard: View {
  struct Status: Decodable, Equatable { let connected: Bool; let email: String?; let available: Bool }
  @State private var status = Live<Status?>("partnerships/mailbox:status")
  @State private var busy = false
  @Environment(\.openURL) private var openURL

  var body: some View {
    Group {
      if case .value(let s?) = status.state, s.available {
        Card {
          if s.connected, let email = s.email {
            Label("Pitches send from \(email)", systemImage: "envelope.badge.fill")
              .font(MayaFont.callout).foregroundStyle(Palette.ink)
          } else {
            Label("Send pitches from your Gmail", systemImage: "envelope").font(MayaFont.headline).foregroundStyle(Palette.ink)
            Text("Connect once and Maya sends the pitches you approve straight from your inbox.")
              .font(MayaFont.callout).foregroundStyle(Palette.muted)
            Button(busy ? "Opening…" : "Connect Gmail") {
              Task {
                busy = true
                if let url = await Actions.gmailConnectLink() { openURL(url) }
                busy = false
              }
            }
            .font(MayaFont.callout.weight(.semibold)).foregroundStyle(Palette.purple)
            .disabled(busy)
          }
        }
      }
    }
    .task { await status.run() }
  }
}

/// The locked screen: what she'd do, one real number from their lane, one button.
struct LockedDealsView: View {
  let o: Opportunities
  @State private var busy = false
  @State private var stripe: URL?
  @State private var failed = false

  var body: some View {
    VStack(alignment: .leading, spacing: 20) {
      HStack(spacing: 12) {
        FlowerMark(size: 44)
        VStack(alignment: .leading, spacing: 2) {
          Text("Maya finds you money").font(MayaFont.title).foregroundStyle(Palette.ink)
          Text("On the \(planName) plan").font(MayaFont.callout).foregroundStyle(Palette.muted)
        }
      }

      if o.teaser.paidPostsInLane > 0 {
        Card {
          Label {
            Text(teaserLine).font(MayaFont.headline).foregroundStyle(Palette.ink)
          } icon: {
            Image(systemName: "sparkles").foregroundStyle(Palette.coral)
          }
          Text("Brands are paying creators like the ones she watches for you. She can find the ones that fit you.")
            .font(MayaFont.callout).foregroundStyle(Palette.muted)
          if let brands = o.brandsInLane, !brands.isEmpty {
            Text("Paying your lane: " + brands.prefix(4).map { "@\($0.handle)" }.joined(separator: " · "))
              .font(MayaFont.callout.weight(.semibold)).foregroundStyle(Palette.purple)
              .accessibilityLabel("Brands paying creators in your lane: " + brands.prefix(4).map(\.handle).joined(separator: ", "))
          }
        }
      }

      VStack(alignment: .leading, spacing: 14) {
        ladderRow("bag", "Affiliate products that fit what you already make", affiliateDetail)
        ladderRow("camera.aperture", "UGC gigs", "Brands pay for content on their own channels. Your work matters more than your follower count.")
        ladderRow("gift", "Gifting and brand programs", "Official creator programs, with what they ask for and how to apply.")
        ladderRow("envelope", "Pitches, when you're ready", "She drafts it from your real posts. You send it.")
      }
      .padding(.vertical, 4)

      Button {
        Task { await unlock() }
      } label: {
        HStack {
          if busy { ProgressView().tint(.white) }
          Text("Unlock with \(planName) · \(price)/mo").font(MayaFont.headline)
        }
        .frame(maxWidth: .infinity, minHeight: 54)
      }
      .buttonStyle(.borderedProminent)
      .buttonBorderShape(.roundedRectangle(radius: 16))
      .disabled(busy)

      if failed {
        ErrorNote(message: Fixtures.enabled ? "Upgrading is off in preview mode." : "Couldn't open checkout. Try again in a moment.")
      }
    }
    .sheet(item: $stripe) { SafariSheet(url: $0).ignoresSafeArea() }
  }

  private var teaserLine: String {
    let posts = Int(o.teaser.paidPostsInLane)
    let accounts = Int(o.teaser.accountsPaid)
    let postWord = posts == 1 ? "paid partnership post" : "paid partnership posts"
    let accountWord = accounts == 1 ? "account" : "accounts"
    return "\(posts) \(postWord) from \(accounts) \(accountWord) she watches, in the last \(Int(o.teaser.days)) days"
  }

  /// The plan that opens Deals, by the name the server gives it (billing/tiers.ts tierCopy).
  private let planName = "Maya + Deals"

  private let affiliateDetail = "TikTok Shop and brands' own affiliate programs. Commission on things you'd post about anyway."

  private var price: String {
    o.unlockPriceUsd.formatted(.currency(code: "USD"))
  }

  private func unlock() async {
    failed = false
    guard !Fixtures.enabled else { failed = true; return }
    busy = true
    let url = await Billing.unlockURL(tier: o.unlockTier)
    busy = false
    if let url { stripe = url } else { failed = true }
  }

  private func ladderRow(_ icon: String, _ title: String, _ detail: String) -> some View {
    HStack(alignment: .top, spacing: 14) {
      Image(systemName: icon)
        .font(.title3)
        .foregroundStyle(Palette.purple)
        .frame(width: 28)
      VStack(alignment: .leading, spacing: 3) {
        Text(title).font(MayaFont.headline).foregroundStyle(Palette.ink)
        Text(detail).font(MayaFont.callout).foregroundStyle(Palette.muted)
      }
    }
  }
}

/// Unlocked: what she found, what's moving, what's done.
struct PipelineView: View {
  let items: [Opportunity]

  var body: some View {
    MediaKitCard()
    GmailCard()
    if items.isEmpty {
      EmptyNote(text: "Nothing yet. Text her \"find me brands\" and she'll start with the ones already paying creators in your lane.")
    } else {
      group("Ready for you", items.filter { ["discovered", "shortlisted"].contains($0.status) })
      group("In progress", items.filter { ["contacted", "replied", "negotiating"].contains($0.status) })
      group("Done", items.filter { ["agreed", "completed"].contains($0.status) })
    }
  }

  @ViewBuilder
  private func group(_ title: String, _ rows: [Opportunity]) -> some View {
    if !rows.isEmpty {
      VStack(alignment: .leading, spacing: 10) {
        SectionHeader(text: title)
        ForEach(rows) { o in
          if o.route == "application" {
            NavigationLink { ApplicationView(id: o.id) } label: { card(o, application: true) }.buttonStyle(.plain)
          } else {
            card(o, application: false)
          }
        }
      }
    }
  }

  private func card(_ o: Opportunity, application: Bool) -> some View {
          Card {
            HStack {
              Text(o.brand).font(MayaFont.headline).foregroundStyle(Palette.ink)
              Spacer()
              Chip(text: DealType.label(o.type))
            }
            if !o.campaign.isEmpty { Text(o.campaign).font(MayaFont.callout).foregroundStyle(Palette.muted) }
            Text(o.fit).font(MayaFont.callout).foregroundStyle(Palette.ink).lineLimit(3)
            if !o.compensation.isEmpty { Text(o.compensation).font(MayaFont.caption).foregroundStyle(Palette.muted) }
            if application { Label("Application: answers ready to copy", systemImage: "doc.on.clipboard").font(MayaFont.caption.weight(.semibold)).foregroundStyle(Palette.purple) }
          }
  }
}

enum DealType {
  static func label(_ t: String) -> String {
    switch t {
    case "ugc": "UGC"
    case "affiliate": "Affiliate"
    case "gifting": "Gifting"
    case "sponsorship": "Sponsorship"
    case "ambassador": "Ambassador"
    case "event": "Event"
    default: t.capitalized
    }
  }
}
