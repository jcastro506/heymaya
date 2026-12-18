import ClerkKitUI
import SwiftUI

/// Signed out. Show where the work lives and where creators talk to Maya.
struct WelcomeView: View {
  @State private var showAuth = false
  @Environment(\.dynamicTypeSize) private var type

  var body: some View {
    GeometryReader { bounds in
      ScrollView {
        VStack(spacing: 0) {
          HStack(spacing: 7) {
            MayaMark(size: 38)
            Text("Maya").font(MayaFont.title.bold()).foregroundStyle(Palette.ink)
          }
          .frame(maxWidth: .infinity, alignment: .leading)
          Spacer(minLength: 40)
          FirstShootStrip()
            .scaleEffect(type.isAccessibilitySize || bounds.size.width < 360 ? 1 : 1.14)
            .padding(.bottom, 35)
          VStack(spacing: 14) {
            Text("Your TikTok assistant")
              .font(MayaFont.display).foregroundStyle(Palette.ink)
              .fixedSize(horizontal: false, vertical: true)
              .accessibilityAddTraits(.isHeader)
            Text("Plan your next video here. Text Maya in Messages for ideas, a second look at a rough cut or a brand that fits.")
              .font(MayaFont.body).foregroundStyle(Palette.muted)
              .lineSpacing(3)
              .fixedSize(horizontal: false, vertical: true)
              .frame(maxWidth: 340)
          }
          .multilineTextAlignment(.center)
          Spacer(minLength: 44)
          Button {
            guard !Fixtures.enabled else { return }
            Haptics.tap()
            showAuth = true
          } label: {
            Text("Continue").font(MayaFont.headline)
              .frame(maxWidth: .infinity, minHeight: 48)
          }
          .buttonStyle(.borderedProminent)
          .buttonBorderShape(.roundedRectangle(radius: 16))
          .accessibilityIdentifier("welcome.continue")
          Text("New here? You’ll need a pilot invitation.")
            .font(MayaFont.callout).foregroundStyle(Palette.muted)
            .multilineTextAlignment(.center)
            .padding(.top, 14)
        }
        .padding(.horizontal, 24)
        .padding(.vertical, 20)
        .frame(minHeight: bounds.size.height)
      }
      .scrollBounceBehavior(.basedOnSize)
    }
    .background(Palette.ground.ignoresSafeArea())
    .sheet(isPresented: $showAuth) { AuthView() }
  }
}
