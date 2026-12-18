import Foundation
import Observation

enum AppTab: Hashable { case today, ideas, deals, you }

/// Links select a screen. They never grant access, confirm billing or start a write.
enum Route: Equatable {
  case tab(AppTab)
  case idea(String)
  case post(String)
  case calendar
  case settings

  static func parse(_ url: URL) -> Route? {
    guard let components = URLComponents(url: url, resolvingAgainstBaseURL: false),
          let scheme = components.scheme?.lowercased(),
          let host = components.host?.lowercased(), components.user == nil,
          components.password == nil, components.port == nil else { return nil }

    var parts = components.percentEncodedPath.split(separator: "/", omittingEmptySubsequences: false).map(String.init)
    if parts.first == "" { parts.removeFirst() }
    if parts.last == "" { parts.removeLast() }
    if scheme == "maya" {
      // Keep authentication and billing callbacks in their browser sheets.
      guard host == "o" || host == "app" else { return nil }
      parts.insert(host, at: 0)
    } else {
      guard scheme == "https", ["hey-maya.ai", "www.hey-maya.ai", "staging.hey-maya.ai"].contains(host) else { return nil }
    }

    switch parts.first {
    case "o":
      if parts.dropFirst().first == "billing" { return nil }
      guard parts.count == 3, parts[2].range(of: #"^[A-Za-z0-9_-]{1,128}$"#, options: .regularExpression) != nil else {
        return .tab(.today)
      }
      switch parts[1] {
      case "idea": return .idea(parts[2])
      case "post": return .post(parts[2])
      default: return .tab(.today)
      }
    case "app":
      guard parts.count == 2 else { return .tab(.today) }
      switch parts[1] {
      case "calendar": return .calendar
      case "ideas": return .tab(.ideas)
      case "deals": return .tab(.deals)
      case "lane", "you": return .tab(.you)
      case "settings", "billing": return .settings
      case "today", "results", "plan": return .tab(.today)
      default: return .tab(.today)
      }
    default: return nil
    }
  }
}

@MainActor
@Observable
final class Router {
  var tab: AppTab = .today
  var pendingIdea: String?
  var pendingPost: String?
  var pendingCalendar = false
  var pendingSettings = false

  func open(_ url: URL) {
    guard let route = Route.parse(url) else { return }
    // A second link may arrive before the app has finished signing in.
    pendingIdea = nil
    pendingPost = nil
    pendingCalendar = false
    pendingSettings = false
    switch route {
    case .tab(let t): tab = t
    case .idea(let id): tab = .ideas; pendingIdea = id
    case .post(let id): tab = .today; pendingPost = id
    case .calendar: tab = .today; pendingCalendar = true
    case .settings: tab = .you; pendingSettings = true
    }
  }
}
