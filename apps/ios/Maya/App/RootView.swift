import ClerkKit
import ConvexMobile
import SwiftUI

/// Signed out → the welcome screen. Signed in → onboarding until they're set up (M3), then the tabs.
struct RootView: View {
  private enum Phase { case loading, unauthenticated, authenticated }
  @State private var auth = Phase.loading
  @State private var router = Router()
  @Environment(\.scenePhase) private var scenePhase

  var body: some View {
    Group {
      if let step = OnboardingPreview.step {
        OnboardingGate(preview: step)
      } else if Fixtures.enabled {
        if ProcessInfo.processInfo.arguments.contains("-MayaWelcome") {
          WelcomeView()
        } else {
          MainTabs()
        }
      } else {
        authed
      }
    }
    .environment(router)
    .onOpenURL { router.open($0) }
    .onContinueUserActivity(NSUserActivityTypeBrowsingWeb) { activity in
      if let url = activity.webpageURL { router.open(url) }
    }
    // Their booked sessions onto the phone's calendar, and busy times back, every time the app opens.
    .onChange(of: scenePhase) { _, phase in
      guard phase == .active, !Fixtures.enabled, OnboardingPreview.step == nil else { return }
      MayaAuthProvider.reconcile()
      if auth == .authenticated, let session = MayaAuthProvider.confirmedSession {
        ShareSetup.ensureToken()
        Task {
          guard MayaAuthProvider.confirmedSession == session else { return }
          await CalendarSync.sync()
        }
        Task {
          guard MayaAuthProvider.confirmedSession == session else { return }
          await Nearby.shared.refresh()
        }
      }
    }
  }

  private var authed: some View {
    Group {
      switch auth {
      case .loading:
        LaunchView(retry: MayaAuthProvider.reconcile)
      case .unauthenticated:
        if Clerk.shared.isLoaded && Clerk.shared.session?.status != .active {
          WelcomeView()
        } else {
          LaunchView(retry: MayaAuthProvider.reconcile)
        }
      case .authenticated:
        if let session = MayaAuthProvider.confirmedSession {
          OnboardingGate().id(session.binding)
        } else {
          LaunchView(retry: MayaAuthProvider.reconcile)
        }
      }
    }
    .onChange(of: Clerk.shared.isLoaded, initial: true) { _, loaded in
      if loaded { MayaAuthProvider.reconcile() }
    }
    .onChange(of: MayaAuthProvider.confirmedSession, initial: true) { previous, session in
      if previous != nil { router = Router() }
      guard let session else { return }
      ShareSetup.ensureToken()
      Task {
        guard MayaAuthProvider.confirmedSession == session else { return }
        await Nearby.shared.refresh()
      }
    }
    .onReceive(convex.authState.receive(on: DispatchQueue.main)) { state in
      switch state {
      case .loading: auth = .loading
      case .unauthenticated:
        if auth == .authenticated { MayaAuthProvider.authorizationLost() }
        auth = .unauthenticated
      case .authenticated: auth = .authenticated
      }
    }
  }
}

struct MainTabs: View {
  @Environment(Router.self) private var router

  var body: some View {
    @Bindable var router = router
    TabView(selection: $router.tab) {
      TodayView()
        .tabItem { Label("Today", systemImage: "sun.max") }
        .tag(AppTab.today)
      IdeasView()
        .tabItem { Label("Ideas", systemImage: "lightbulb") }
        .tag(AppTab.ideas)
      OpportunitiesView()
        .tabItem { Label("Deals", systemImage: "dollarsign.circle") }
        .tag(AppTab.deals)
      YouView()
        .tabItem { Label("You", systemImage: "person.crop.circle") }
        .tag(AppTab.you)
    }
    // A new creator row may only exist once onboarding has finished.
    .onAppear { if OnboardingPreview.step == nil { ShareSetup.ensureToken() } }
  }
}

/// Give the connection time to recover in place. A delayed response can
/// still finish setup after the recovery controls appear.
struct LaunchView: View {
  let retry: () -> Void
  var signOut: (() -> Void)? = nil
  @State private var delayed = false
  @State private var cycle = 0

  var body: some View {
    ZStack {
      Palette.ground.ignoresSafeArea()
      VStack(spacing: 18) {
        FlowerMark(size: 64).accessibilityLabel("Opening Maya")
        if delayed {
          Text("Still connecting").font(MayaFont.title).foregroundStyle(Palette.ink)
          Text("Check your connection. Maya will keep trying while you wait.")
            .font(MayaFont.body).foregroundStyle(Palette.muted)
          Button("Try again") {
            delayed = false
            cycle += 1
            retry()
          }
          .buttonStyle(.borderedProminent)
          .accessibilityIdentifier("launch.retry")
          if let signOut { Button("Sign out", action: signOut) }
        }
      }
      .multilineTextAlignment(.center)
      .padding(24)
    }
    .task(id: cycle) {
      do { try await Task.sleep(for: .seconds(8)) } catch { return }
      delayed = true
    }
  }
}

/// Debug only: `-MayaOnboarding name|plan|connect|watch|calendar|nearby|meet|done` shows onboarding from that screen with
/// made-up data and no network, for design review. Release builds never read it.
enum OnboardingPreview {
  static var step: OnboardingStep? {
    #if DEBUG
      let args = ProcessInfo.processInfo.arguments
      guard let i = args.firstIndex(of: "-MayaOnboarding"), i + 1 < args.count else { return nil }
      return ["name": .name, "plan": .plan, "connect": .connect, "watch": .watch, "calendar": .calendar, "nearby": .nearby, "meet": .meet, "done": .done][args[i + 1]]
    #else
      nil
    #endif
  }
}
