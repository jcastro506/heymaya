import SwiftUI
import UIKit

/// Shared with the widget. Use ink and purple for text, coral for accents.
enum Palette {
  static let ground = Color(hex: 0xFCFBF8)
  static let panel = Color(hex: 0xFFFDFB)
  static let wash = Color(hex: 0xF3EFF9)
  static let line = Color(hex: 0xE4DFEA)
  static let ink = Color(hex: 0x29233F)
  static let muted = Color(hex: 0x665F76)
  static let purple = Color(hex: 0x6849AB)
  static let coral = Color(hex: 0xFF795F)
  static let ok = Color(hex: 0x266D50)
  static let warn = Color(hex: 0x905709)
  static let err = Color(hex: 0xAB3B35)
  static let face = Color(hex: 0x29233F)
}

extension Color {
  init(hex: UInt32) { self.init(uiColor: UIColor(hex: hex)) }
}

extension UIColor {
  convenience init(hex: UInt32) {
    self.init(
      red: CGFloat((hex >> 16) & 0xFF) / 255,
      green: CGFloat((hex >> 8) & 0xFF) / 255,
      blue: CGFloat(hex & 0xFF) / 255,
      alpha: 1)
  }
}
