import ClerkKit
import ConvexMobile
import SwiftUI
import WidgetKit

/// The one Convex client. Clerk's session is synced into it by `MayaAuthProvider` (the `convex`
/// token the server accepts), so every query runs as the signed-in creator and `me()` resolves them.
@MainActor
let convex: ConvexClientWithAuth<String> = {
  let provider = MayaAuthProvider()
  let client = ConvexClientWithAuth(deploymentUrl: Env.convexURL, authProvider: provider as any AuthProvider<String>)
  provider.bind(client: client)
  return client
}()

@main
struct MayaApp: App {
  init() {
    if !Fixtures.enabled { Clerk.configure(publishableKey: Env.clerkPublishableKey, options: .init(telemetryEnabled: false)) }
    let sharing = ShareStore.shared
    if sharing.purgeLegacy() { WidgetCenter.shared.reloadAllTimelines() }
    #if DEBUG
    // A five-minute rehearsal accepts one practice share without a credential or network.
    let preview = Fixtures.enabled && ProcessInfo.processInfo.arguments.contains("-MayaShareFixture")
    if preview {
      sharing.clear()
      WidgetCenter.shared.reloadAllTimelines()
    }
    sharing.setPreview(preview)
    #endif
  }

  var body: some Scene {
    WindowGroup {
      Group {
        if Fixtures.enabled {
          RootView()
        } else {
          RootView().environment(Clerk.shared)
        }
      }
      .tint(Palette.purple)
    }
  }
}
